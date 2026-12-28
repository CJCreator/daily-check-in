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

// Typed as any until src/integrations/supabase/types.ts includes migrations 0131+ (notice_buyout_* columns).
type Db = any;

/** The settlement columns the withdrawal reads (select("*") rows). */
type SettlementListRow = {
  id: string;
  status: string | null;
  last_working_day: string | null;
  resignation_date: string | null;
  net_settlement: number | null;
  prepared_by_user_id: string | null;
};

/** The Notice Buyout columns of a settlement row (migration 0131). */
type SettlementRow =
  | {
      notice_recovery_amount?: unknown;
      notice_waived?: unknown;
      notice_buyout_approved_at?: unknown;
      notice_buyout_approved_by?: unknown;
      notice_buyout_approved_amount?: unknown;
    }
  | null
  | undefined;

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
): Promise<{ advanced: number; assetSyncFailed: number }> {
  const { data: due, error } = await db
    .from("employees")
    .select("id, name")
    .eq("offboarding_status", "notice_period")
    .lte("last_working_day", today);
  if (error) throw dbError(error, "Could not load employee details.");

  // HR is read before anyone is moved, so a failed read cannot leave people moved and unannounced.
  const hrUserIds = (due ?? []).length > 0 ? await hrUserIdsForNotice(db) : [];

  const moved: { id: string; name: string }[] = [];
  let failedMoves = 0;
  let firstMoveError: unknown = null;
  for (const employee of (due ?? []) as { id: string; name: string }[]) {
    // Conditional on the status still being notice_period, so a concurrent run (or HR moving the
    // person by hand) is never overwritten or counted twice.
    const { data: rows, error: updateError } = await db
      .from("employees")
      .update({ offboarding_status: "clearance_pending" })
      .eq("id", employee.id)
      .eq("offboarding_status", "notice_period")
      .select("id");
    if (updateError) {
      // One person who cannot be moved is counted and skipped; the rest still move.
      failedMoves += 1;
      firstMoveError ??= updateError;
      console.error(
        `[offboarding-advance] could not move employee ${employee.id}`,
      );
      continue;
    }
    if (rows && rows.length > 0) moved.push(employee);
  }

  // Re-sync asset clearances as the clearance window opens. Assets handed over during the notice
  // period normally get their "Return <asset>" checkpoint from the assignment trigger (0091); this
  // pass is the safety net for anything that slipped past it. sync_asset_clearances only adds
  // missing checkpoints, so running it again is harmless. A failure here never undoes the move.
  let assetSyncFailed = 0;
  for (const employee of moved) {
    let syncError: unknown = null;
    try {
      ({ error: syncError } = await db.rpc("sync_asset_clearances", {
        _employee: employee.id,
      }));
    } catch (err) {
      syncError = err;
    }
    if (syncError) {
      assetSyncFailed += 1;
      console.error(
        `[offboarding-advance] asset clearance sync failed for employee ${employee.id}`,
      );
    }
  }

  const noticesSaved =
    moved.length > 0 ? await notifyHr(db, moved, hrUserIds) : true;
  if (failedMoves > 0) {
    const cause = dbError(
      firstMoveError as { message: string },
      "Could not load employee details.",
    );
    throw new Error(
      `${cause.message} ${failedMoves} of ${(due ?? []).length} people were not moved to clearance.`,
    );
  }
  if (!noticesSaved) {
    throw new Error(
      `The HR notice for ${moved.length} people moved to clearance was not saved.`,
    );
  }
  return { advanced: moved.length, assetSyncFailed };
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

async function hrUserIdsForNotice(db: Db): Promise<string[]> {
  const { data: hr, error } = await db
    .from("user_roles")
    .select("user_id")
    .eq("role", "hr_admin");
  if (error) throw dbError(error, "Could not notify HR of the offboarding.");
  return ((hr ?? []) as { user_id: string }[]).map((r) => r.user_id);
}

/** Returns false when the notice could not be saved. The moves are already saved by then. */
async function notifyHr(
  db: Db,
  moved: { id: string; name: string }[],
  hrUserIds: string[],
): Promise<boolean> {
  const { notify } = await import("@/lib/notify.server");
  if (hrUserIds.length === 0) return true;

  return notify(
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

/* ------------------------------------------------------------ Notice Buyout */

/** CONTEXT.md term for the recovery of a notice-period shortfall in the settlement. */
export const NOTICE_BUYOUT_LABEL = "Notice Buyout";

export const NOTICE_BUYOUT_REASON_REQUIRED =
  "Give a reason for approving the Notice Buyout (at least 5 characters).";
export const NOTICE_BUYOUT_NEEDS_MIGRATION =
  "Notice Buyout approval can't be saved until the database update for it (migration 0131) is applied. Ask your administrator to apply it.";
export const NOTICE_BUYOUT_NOTHING_TO_APPROVE =
  "This settlement has no Notice Buyout to approve: there is no notice shortfall recovery, or it has been waived.";
export const NOTICE_BUYOUT_NOT_APPROVED =
  "This settlement recovers a Notice Buyout, which needs an approval (who approved, when and why) before it can be finalised.";
export const NOTICE_BUYOUT_APPROVAL_STALE =
  "The Notice Buyout amount changed after it was approved. Approve the new amount before finalising.";
const NOTICE_BUYOUT_SETTLED =
  "This settlement is already finalised, so its Notice Buyout can't be changed.";

function money(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** True when the settlement recovers a notice shortfall (a Notice Buyout) that has not been waived. */
function hasNoticeBuyout(settlement: SettlementRow): boolean {
  return (
    money(settlement?.notice_recovery_amount) > 0 && !settlement?.notice_waived
  );
}

/**
 * Why this settlement can't be finalised yet because of its Notice Buyout, or null when it can.
 * Before migration 0131 the approval columns don't exist and nothing is blocked (the row read with
 * select("*") simply has no `notice_buyout_approved_at` key).
 */
export function noticeBuyoutApprovalProblem(
  settlement: SettlementRow,
): string | null {
  if (!settlement || !hasNoticeBuyout(settlement)) return null;
  if (!("notice_buyout_approved_at" in settlement)) return null;
  if (
    !settlement.notice_buyout_approved_at ||
    !settlement.notice_buyout_approved_by
  )
    return NOTICE_BUYOUT_NOT_APPROVED;
  if (
    money(settlement.notice_buyout_approved_amount) !==
    money(settlement.notice_recovery_amount)
  )
    return NOTICE_BUYOUT_APPROVAL_STALE;
  return null;
}

/** Throws the plain-English reason when the Notice Buyout still needs approval. */
export function assertNoticeBuyoutApproved(settlement: SettlementRow): void {
  const problem = noticeBuyoutApprovalProblem(settlement);
  if (problem) throw new Error(problem);
}

/**
 * Records the approval line for a settlement's Notice Buyout: who approved (from the session), when,
 * why, and the amount approved. A later change to the amount makes the approval stale, so the new
 * figure has to be approved again. Writes a critical audit row and undoes the approval without one.
 */
export async function recordNoticeBuyoutApproval(
  db: Db,
  input: { settlementId: string; reason: string; actorUserId: string },
  audit: CriticalAuditFn = defaultCriticalAudit,
  now: () => Date = () => new Date(),
): Promise<{ ok: true; approvedAmount: number; approvedAt: string }> {
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 5) throw new Error(NOTICE_BUYOUT_REASON_REQUIRED);
  if (reason.length > 1000)
    throw new Error("Keep the reason under 1,000 characters.");
  if (!input.actorUserId)
    throw new Error("Sign in to approve a Notice Buyout.");

  const { data: settlement, error } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", input.settlementId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load F&F settlements.");
  if (!settlement) throw new Error("Settlement not found.");
  if (settlement.status === "settled") throw new Error(NOTICE_BUYOUT_SETTLED);
  if (!("notice_buyout_approved_at" in settlement))
    throw new Error(NOTICE_BUYOUT_NEEDS_MIGRATION);
  if (!hasNoticeBuyout(settlement))
    throw new Error(NOTICE_BUYOUT_NOTHING_TO_APPROVE);

  const amount = money(settlement.notice_recovery_amount);
  const approvedAt = now().toISOString();
  const previous = {
    notice_buyout_approved_by: settlement.notice_buyout_approved_by ?? null,
    notice_buyout_approved_at: settlement.notice_buyout_approved_at ?? null,
    notice_buyout_reason: settlement.notice_buyout_reason ?? null,
    notice_buyout_approved_amount:
      settlement.notice_buyout_approved_amount ?? null,
  };

  // Conditional on the amount we read and the row still being a draft, so a recalculation or a
  // finalisation in between makes this call fail instead of approving the wrong figure.
  const { data: rows, error: updErr } = await db
    .from("fnf_settlements")
    .update({
      notice_buyout_approved_by: input.actorUserId,
      notice_buyout_approved_at: approvedAt,
      notice_buyout_reason: reason,
      notice_buyout_approved_amount: amount,
    })
    .eq("id", input.settlementId)
    .neq("status", "settled")
    .eq("notice_recovery_amount", settlement.notice_recovery_amount)
    .select("id");
  if (updErr)
    throw dbError(updErr, "Could not save the Notice Buyout approval.");
  if (!rows || rows.length === 0)
    throw new Error(
      "This settlement changed while you were approving it. Refresh the page and try again.",
    );

  try {
    await audit(db, {
      actorUserId: input.actorUserId,
      action: "notice_buyout_approved",
      entityType: "fnf_settlements",
      entityId: input.settlementId,
      metadata: {
        settlementId: input.settlementId,
        employeeId: settlement.employee_id ?? null,
        shortfallDays: settlement.notice_shortfall_days ?? null,
        amount,
        reason,
        previous,
      },
    });
  } catch (err) {
    await db
      .from("fnf_settlements")
      .update(previous)
      .eq("id", input.settlementId)
      .neq("status", "settled");
    throw err;
  }

  return { ok: true, approvedAmount: amount, approvedAt };
}

/* ------------------------------------------------------ Resignation Withdrawal */

/** Offboarding statuses of an exit that has started but whose settlement is not yet finalised. */
const PENDING_EXIT_STATUSES = [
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
  const all = (settlements ?? []) as SettlementListRow[];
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

  let cancelledClearances: {
    id: string;
    checkpoint_name: string;
    department: string;
    status: string;
    recovery_amount: number;
  }[] = [];
  if (draftIds.length > 0) {
    const { data: clearances, error: clrErr } = await db
      .from("fnf_clearances")
      .select("id, checkpoint_name, department, status, recovery_amount")
      .in("settlement_id", draftIds);
    if (clrErr) throw dbError(clrErr, "Could not load fnf clearances.");
    cancelledClearances = clearances ?? [];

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
