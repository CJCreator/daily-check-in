/**
 * Scheduled offboarding transitions.
 *
 * `initiateOffboarding` puts someone straight into `clearance_pending` when their last working day
 * is today or earlier, and into `notice_period` when it is still ahead. Nothing moved a person on
 * once that date arrived, so the pipeline stalled until someone remembered. The daily job applies
 * the same rule to people whose date has since come round.
 */

import { isArchivedStatus } from "@/lib/fnf";
import { dbError } from "@/lib/server-utils.server";

type Db = any;

/**
 * The offboarding status to store when someone is (re-)initiated. Before a settlement is drafted
 * HR may correct the last working day either way, so the date decides between `notice_period` and
 * `clearance_pending`. From `settlement_drafted` onwards the person never moves back: re-running
 * initiation must not undo a drafted settlement's place in the pipeline.
 */
export function nextOffboardingStatus(
  current: string | null | undefined,
  lastWorkingDay: string,
  today: string,
): string {
  if (current === "settlement_drafted") return current;
  if (isArchivedStatus(current)) return current as string;
  return lastWorkingDay > today ? "notice_period" : "clearance_pending";
}

export async function advanceNoticePeriodEmployees(
  db: Db,
  today: string,
): Promise<{ advanced: number }> {
  const { data: due, error } = await db
    .from("employees")
    .select("id, name")
    .eq("offboarding_status", "notice_period")
    .lte("last_working_day", today);
  if (error) throw dbError(error, "Could not load employee details.");

  const moved: { id: string; name: string }[] = [];
  for (const employee of (due ?? []) as { id: string; name: string }[]) {
    // Conditional on the status still being notice_period, so a concurrent run (or HR moving the
    // person by hand) is never overwritten or counted twice.
    const { data: rows, error: updateError } = await db
      .from("employees")
      .update({ offboarding_status: "clearance_pending" })
      .eq("id", employee.id)
      .eq("offboarding_status", "notice_period")
      .select("id");
    if (updateError)
      throw dbError(updateError, "Could not load employee details.");
    if (rows && rows.length > 0) moved.push(employee);
  }

  if (moved.length > 0) await notifyHr(db, moved);
  return { advanced: moved.length };
}

/**
 * D6: ends the alumni window. Bans the login first, so a failed ban leaves the
 * row as `alumni` and the next run retries it. Then archives the row.
 */
export async function expireAlumniAccess(
  db: Db,
  nowIso: string,
): Promise<{ expired: number }> {
  const { data: due, error } = await db
    .from("employees")
    .select("id, user_id")
    .eq("offboarding_status", "alumni")
    .lt("alumni_access_until", nowIso);
  if (error) throw dbError(error, "Could not load employee details.");

  let expired = 0;
  for (const employee of (due ?? []) as {
    id: string;
    user_id: string | null;
  }[]) {
    if (employee.user_id) {
      const { error: banError } = await db.auth.admin.updateUserById(
        employee.user_id,
        { ban_duration: "876000h" },
      );
      if (banError) throw dbError(banError, "Could not load employee details.");
    }
    const { data: rows, error: updateError } = await db
      .from("employees")
      .update({ offboarding_status: "settled_and_archived" })
      .eq("id", employee.id)
      .eq("offboarding_status", "alumni")
      .select("id");
    if (updateError)
      throw dbError(updateError, "Could not load employee details.");
    if (rows && rows.length > 0) expired += 1;
  }
  return { expired };
}

async function notifyHr(db: Db, moved: { id: string; name: string }[]) {
  const { notify } = await import("@/lib/notify.server");
  const { data: hr } = await db
    .from("user_roles")
    .select("user_id")
    .eq("role", "hr_admin");
  const hrUserIds = ((hr ?? []) as { user_id: string }[]).map((r) => r.user_id);
  if (hrUserIds.length === 0) return;

  await notify(
    db,
    moved.flatMap((employee) =>
      hrUserIds.map((userId) => ({
        userId,
        type: "offboarding_clearance",
        entityType: "employee",
        entityId: employee.id,
        message: `${employee.name}'s last working day has arrived. Clearance checkpoints are now open.`,
      })),
    ),
  );
}

/* ------------------------------------------------------ Resignation Withdrawal */

/** Offboarding statuses of an exit that has started but whose settlement is not yet finalised. */
export const PENDING_EXIT_STATUSES = [
  "notice_period",
  "clearance_pending",
  "settlement_drafted",
] as const;

export function isPendingExitStatus(
  status: string | null | undefined,
): boolean {
  return (PENDING_EXIT_STATUSES as readonly string[]).includes(String(status));
}

export const WITHDRAW_REASON_REQUIRED =
  "Give a reason for withdrawing the exit (at least 5 characters).";
export const WITHDRAW_ALREADY_FINALISED =
  "This exit's Full & Final Settlement is already finalised, so it can no longer be withdrawn. Use Rehire to bring the person back.";
export const WITHDRAW_NOTHING_PENDING =
  "This person has no pending exit to withdraw.";

export type CriticalAuditEntry = {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
};
export type CriticalAuditFn = (
  db: Db,
  entry: CriticalAuditEntry,
) => Promise<void>;

export async function defaultCriticalAudit(
  db: Db,
  entry: CriticalAuditEntry,
): Promise<void> {
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, entry);
}

/**
 * Resignation Withdrawal (CONTEXT.md): cancels a pending exit before its Full & Final Settlement
 * is finalised and returns the person to active service. No settlement is produced.
 *
 * Order matters. The draft settlement and its clearance checkpoints are removed first, and only
 * drafts (never a `settled` row, which the database also locks). The employee row is then moved
 * back to `active` only if it is still in the pending status we read, so a finalisation that lands
 * in between wins and this call is refused. The critical audit row keeps a copy of what was
 * cancelled, with the reason. Needs no new column, so it works before and after migration 0130.
 */
export async function withdrawPendingExit(
  db: Db,
  input: { employeeId: string; reason: string; actorUserId: string },
  audit: CriticalAuditFn = defaultCriticalAudit,
): Promise<{ ok: true; cancelledSettlementIds: string[] }> {
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 5) throw new Error(WITHDRAW_REASON_REQUIRED);
  if (!input.actorUserId) throw new Error("Sign in to withdraw an exit.");

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select(
      "id, name, offboarding_status, resignation_date, last_working_day, exit_date, exit_reason",
    )
    .eq("id", input.employeeId)
    .maybeSingle();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  if (!employee) throw new Error("Employee not found.");
  if (isArchivedStatus(employee.offboarding_status))
    throw new Error(WITHDRAW_ALREADY_FINALISED);
  if (!isPendingExitStatus(employee.offboarding_status))
    throw new Error(WITHDRAW_NOTHING_PENDING);

  const { data: settlements, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("employee_id", input.employeeId);
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");
  const all = (settlements ?? []) as any[];
  // A settled row for this same exit means finalisation has already happened.
  if (
    all.some(
      (s) =>
        s.status === "settled" &&
        (!employee.last_working_day ||
          s.last_working_day === employee.last_working_day),
    )
  )
    throw new Error(WITHDRAW_ALREADY_FINALISED);
  const drafts = all.filter((s) => s.status !== "settled");
  const draftIds = drafts.map((s) => String(s.id));

  let cancelledClearances: any[] = [];
  if (draftIds.length > 0) {
    const { data: clearances, error: clrErr } = await db
      .from("fnf_clearances")
      .select("id, checkpoint_name, department, status, recovery_amount")
      .in("settlement_id", draftIds);
    if (clrErr) throw dbError(clrErr, "Could not load fnf clearances.");
    cancelledClearances = (clearances ?? []) as any[];

    // The settlement goes first: if the lock refuses it (finalised meanwhile), the clearance
    // sign-offs are still intact. Its checkpoints cascade with it (0019); the explicit delete
    // after it covers any left behind.
    const { error: delSetErr } = await db
      .from("fnf_settlements")
      .delete()
      .in("id", draftIds)
      .neq("status", "settled");
    if (delSetErr)
      throw dbError(delSetErr, "Could not cancel the draft settlement.");

    const { error: delClrErr } = await db
      .from("fnf_clearances")
      .delete()
      .in("settlement_id", draftIds);
    if (delClrErr)
      throw dbError(delClrErr, "Could not cancel the clearance checkpoints.");
  }

  const { data: moved, error: updErr } = await db
    .from("employees")
    .update({
      offboarding_status: "active",
      resignation_date: null,
      last_working_day: null,
      exit_date: null,
      exit_reason: null,
    })
    .eq("id", input.employeeId)
    .eq("offboarding_status", employee.offboarding_status)
    .select("id");
  if (updErr) throw dbError(updErr, "Could not update employee details.");
  if (!moved || moved.length === 0)
    throw new Error(
      "This exit changed while you were withdrawing it. Refresh the page and try again.",
    );

  await audit(db, {
    actorUserId: input.actorUserId,
    action: "resignation_withdrawn",
    entityType: "employees",
    entityId: input.employeeId,
    metadata: {
      employeeId: input.employeeId,
      employeeName: employee.name ?? null,
      reason,
      previous: {
        offboardingStatus: employee.offboarding_status,
        resignationDate: employee.resignation_date ?? null,
        lastWorkingDay: employee.last_working_day ?? null,
        exitDate: employee.exit_date ?? null,
        exitReason: employee.exit_reason ?? null,
      },
      cancelledSettlements: drafts.map((s) => ({
        id: s.id,
        status: s.status,
        resignationDate: s.resignation_date ?? null,
        lastWorkingDay: s.last_working_day ?? null,
        netSettlement: s.net_settlement ?? null,
        preparedByUserId: s.prepared_by_user_id ?? null,
      })),
      cancelledClearances: cancelledClearances.map((c) => ({
        id: c.id,
        checkpoint: c.checkpoint_name,
        department: c.department,
        status: c.status,
        recoveryAmount: c.recovery_amount ?? 0,
      })),
    },
  });

  return { ok: true, cancelledSettlementIds: draftIds };
}
