/**
 * Leave approval owner. Decisions and withdrawals run through `transition_request`
 * (migration 0077), which enforces authority and writes status, events, attendance,
 * and balance in one transaction. Skip-level override still writes directly.
 */

import {
  SKIP_OVERRIDE_APPROVE,
  SKIP_OVERRIDE_REJECT,
  type ChainStage,
} from "@/lib/approval";
import { primaryRole, type Role } from "@/lib/roles";
import { holdsAtLeast } from "@/lib/permissions";
import { dbError } from "@/lib/server-utils.server";

type Db = any;
type FlowFns = any;

type LeaveDecisionCommand = {
  requestId: string;
  action: "approve" | "reject";
  comment: string | null;
  convertToLwp?: boolean | undefined;
  /**
   * Resolve on Behalf: HR decides the whole request in place of a stuck
   * approver. Org-wide approval authority and a written reason are required
   * for both outcomes; an approval completes every remaining step, and the
   * decision is audited.
   */
  onBehalf?: boolean | undefined;
};

type LeaveDecisionActor = {
  employeeId: string;
  /** The session's auth user id, written as the actor of audit entries. */
  userId?: string | null;
  name?: string | null;
  roles: Role[];
  /**
   * A signed-in client for the caller. transition_request reads auth.uid(), so
   * decisions must run through the caller's own session, not the service role.
   * Falls back to `db` when absent.
   */
  client?: Db;
};

type LeaveDecisionResult = {
  ok: true;
  visible_status: string;
};

type LeaveDecisionBatch = {
  total: number;
  succeeded: string[];
  failed: { id: string; reason: string }[];
};

function assertRejectionReason(
  action: "approve" | "reject",
  comment: string | null,
): void {
  if (action === "reject" && (!comment || !comment.trim())) {
    throw new Error("A reason is required to reject a request.");
  }
}

export function resolveActorRole(roles: Role[], fallbackRole: Role): Role {
  return primaryRole(roles) ?? fallbackRole;
}

/** A decision on last year's leave changes what this year's balance carries. */
async function refreshNextYear(
  db: Db,
  request: { employee_id: string; date: string; code_id: string },
): Promise<void> {
  const { refreshCarryForward } = await import("@/lib/leave-balance.server");
  await refreshCarryForward(
    db,
    request.employee_id,
    request.code_id,
    parseInt(request.date.slice(0, 4), 10),
  );
}

/** Matches `leave_code_weight(code, slot)` (0.5 for half-day slots). */
async function resolveCodeWeight(
  db: Db,
  codeId: string,
  slot?: string | null,
): Promise<number> {
  const { data: codeRow, error: codeError } = await db
    .from("attendance_codes")
    .select("short_code")
    .eq("id", codeId)
    .maybeSingle();
  if (codeError) throw dbError(codeError, "Could not load the leave code.");
  const { weightOf } = await import("@/lib/attendance");
  const { leaveSlotWeight } = await import("@/lib/leave-balance.server");
  return leaveSlotWeight(weightOf(codeRow?.short_code ?? ""), slot);
}

/**
 * Marks a draft payroll run covering this date as needing recalculation, after
 * a leave decision changed attendance on it. Never breaks the decision: before
 * migration 0134 (or on any error) it does nothing.
 */
async function flagDraftRunsForRecalc(db: Db, date: string): Promise<void> {
  try {
    const { markDraftRunsNeedRecalc } =
      await import("@/lib/attendance-correction.server");
    await markDraftRunsNeedRecalc(db, [date]);
  } catch {
    // The flag is a hint for HR; the decision has already landed.
  }
}

export async function restoreApprovedLeaveBalance(
  db: Db,
  request: {
    id?: string | null;
    employee_id: string;
    date: string;
    code_id: string;
    slot?: string | null;
  },
): Promise<void> {
  const { data: codeRow, error: codeError } = await db
    .from("attendance_codes")
    .select("short_code")
    .eq("id", request.code_id)
    .maybeSingle();
  if (codeError) throw dbError(codeError, "Could not load the leave code.");
  if (codeRow?.short_code === "LWP") {
    return;
  }
  // A half-day leave gives back 0.5. Callers that don't carry the slot pass the
  // request id, so read it here rather than assume a full day.
  let slot = request.slot;
  if (slot === undefined && request.id) {
    const { data: slotRow, error: slotError } = await db
      .from("leave_requests")
      .select("slot")
      .eq("id", request.id)
      .maybeSingle();
    if (slotError)
      throw dbError(slotError, "Could not load the leave request.");
    slot = slotRow?.slot ?? null;
  }
  const year = parseInt(request.date.slice(0, 4), 10);
  const weight = await resolveCodeWeight(db, request.code_id, slot);
  const { restoreLeaveConsumption } =
    await import("@/lib/leave-balance.server");
  await restoreLeaveConsumption(
    db,
    request.employee_id,
    year,
    weight,
    request.code_id,
  );
}

/**
 * Short codes whose overdraw converts to loss of pay. No leave_rules flag exists
 * for this yet; only CL is confirmed (SL/PL stay under balance refusal).
 */
export const LOP_CONVERTED_SHORT_CODES: ReadonlySet<string> = new Set(["CL"]);

const BALANCE_DEBIT_ATTEMPTS = 10;

/**
 * Check and debit a leave balance for an approved request, in one loop. The debit is a
 * compare-and-swap on `used_days` (the same guard recordLeaveConsumption uses): if another
 * decision changed the row after this read, the loop reads it again and re-runs the check. So two
 * approvals that both read the last day cannot both spend it. The check runs only when `enforce`
 * is set. The debit always runs, so a CL overdraw still counts toward loss of pay.
 */
async function debitBalanceChecked(
  db: Db,
  request: { employee_id: string; date: string; code_id: string },
  weight: number,
  enforce: boolean,
): Promise<void> {
  const year = parseInt(request.date.slice(0, 4), 10);
  const { getOrInitializeLeaveBalance } =
    await import("@/lib/leave-balance.server");
  for (let attempt = 0; attempt < BALANCE_DEBIT_ATTEMPTS; attempt++) {
    const balance = await getOrInitializeLeaveBalance(
      db,
      request.employee_id,
      year,
      request.code_id,
    );
    if (enforce && balance.closing_balance - weight < 0) {
      throw new Error(
        `Insufficient leave balance. This leave needs ${weight} day(s), but only ${Math.max(0, balance.closing_balance)} day(s) are available.`,
      );
    }
    const { data, error } = await db
      .from("leave_balances")
      .update({
        used_days: balance.used_days + weight,
        updated_at: new Date().toISOString(),
      })
      .eq("id", balance.id)
      .eq("used_days", balance.used_days)
      .select("id");
    if (error) throw dbError(error, "Could not load leave balances.");
    if (data && data.length > 0) return;
  }
  throw new Error(
    "Concurrent modification: failed to record leave consumption after retries",
  );
}

const NEEDS_0167 =
  "An Admin can decide this leave only after update 0167 is applied. Ask your admin to apply update 0167.";

const NEEDS_0171 =
  "Ask your admin to apply update 0171 so an Admin can decide the HR person's attendance corrections.";

export type StandIn = "yes" | "no" | "needs_update";

/** Whether `employeeId` holds the only HR role. For wording only: it never grants anything. */
async function isOnlyHrHolder(db: Db, employeeId: string): Promise<boolean> {
  const { usersWithRole, employeeUserId } = await import("@/lib/notify.server");
  const hr = await usersWithRole(db, "hr_admin");
  return hr.length === 1 && hr[0] === (await employeeUserId(db, employeeId));
}

/**
 * Whether this Admin stands in for this person, the only HR person (migration 0171 owns the rule).
 */
export async function standsInForSoleHr(
  db: Db,
  employeeId: string,
  actorUserId: string,
): Promise<StandIn> {
  const { data, error } = await db.rpc("admin_stands_in_for_sole_hr", {
    _employee_id: employeeId,
    _actor_user_id: actorUserId,
  });
  if (error) {
    if (error.code !== "PGRST202") {
      throw dbError(error, "Could not check who can decide this request.");
    }
    return (await isOnlyHrHolder(db, employeeId)) ? "needs_update" : "no";
  }
  return data === true ? "yes" : "no";
}

/** The Admins to tell about something of this person's that only a stand-in can now decide. */
export async function standInAdminUserIds(
  db: Db,
  employee: { id: string; userId: string | null },
): Promise<string[]> {
  const { usersWithRole } = await import("@/lib/notify.server");
  const hr = await usersWithRole(db, "hr_admin");
  if (!employee.userId || !hr.includes(employee.userId)) return [];
  const ids: string[] = [];
  for (const admin of await usersWithRole(db, "admin")) {
    if (admin === employee.userId) continue;
    if ((await standsInForSoleHr(db, employee.id, admin)) === "yes") {
      ids.push(admin);
    }
  }
  return ids;
}

/**
 * True when an Admin is standing in because the requester is the only HR person (migrations 0167
 * and 0171, which own the rule). False for anyone else.
 */
async function adminStandsIn(
  db: Db,
  request: {
    id: string;
    employee_id: string;
    request_kind?: string | null;
  },
  actor: LeaveDecisionActor,
): Promise<boolean> {
  if (!actor.userId || !holdsAtLeast(actor.roles, "roles.assign", "org")) {
    return false;
  }
  const { data, error } = await db.rpc("admin_may_decide_request", {
    _request_id: request.id,
    _actor_user_id: actor.userId,
  });
  if (error) {
    if (error.code === "PGRST202") throw new Error(NEEDS_0167);
    throw dbError(error, "Could not check who can decide this request.");
  }
  if (data === true) return true;
  // Before 0171 the database says no to every correction; say which update is missing.
  if (
    request.request_kind === "regularization" &&
    (await standsInForSoleHr(db, request.employee_id, actor.userId)) ===
      "needs_update"
  ) {
    throw new Error(NEEDS_0171);
  }
  return false;
}

export type StandInRequest = {
  id: string;
  kind: "leave" | "cancellation" | "correction";
  employeeName: string;
  codeLabel: string;
  date: string;
  slot: string;
  note: string | null;
};

/**
 * The HR person's own requests an Admin may decide, and nothing else. `needsUpdate` names the
 * migration to apply when something is waiting but the decision is not yet allowed. Missed
 * check-outs are listed with the other unconfirmed days, not here.
 */
export async function listStandInRequests(
  db: Db,
  actor: LeaveDecisionActor,
): Promise<{
  needsUpdate: "0167" | "0171" | null;
  requests: StandInRequest[];
}> {
  const none = {
    needsUpdate: null as "0167" | "0171" | null,
    requests: [] as StandInRequest[],
  };
  if (
    holdsAtLeast(actor.roles, "request.approve", "org") ||
    !holdsAtLeast(actor.roles, "roles.assign", "org")
  ) {
    return none;
  }
  const { usersWithRole } = await import("@/lib/notify.server");
  const hrUserIds = await usersWithRole(db, "hr_admin");
  if (hrUserIds.length === 0) return none;
  const { data: people, error: peopleError } = await db
    .from("employees")
    .select("id, name, user_id")
    .in("user_id", hrUserIds);
  if (peopleError) throw dbError(peopleError, "Could not load the employees.");
  const nameById = new Map<string, string>(
    (people ?? [])
      .filter((p: { id: string }) => p.id !== actor.employeeId)
      .map((p: { id: string; name: string }) => [p.id, p.name]),
  );
  if (nameById.size === 0) return none;

  let needsUpdate: "0171" | null = null;

  const { data: rows, error } = await db
    .from("leave_requests")
    .select(
      "id, employee_id, code_id, date, slot, note, status, cancellation_requested_at, request_kind",
    )
    .in("employee_id", [...nameById.keys()])
    .in("status", ["pending", "approved"])
    .order("date");
  if (error) throw dbError(error, "Could not load leave requests.");
  const waiting = (rows ?? []).filter(
    (r: { status: string; cancellation_requested_at: string | null }) =>
      r.status === "pending" || !!r.cancellation_requested_at,
  );
  // A missed check-out is not a request, but says here which update it is waiting for.
  if (actor.userId) {
    const { data: open, error: openError } = await db
      .from("work_sessions")
      .select("employee_id")
      .in("employee_id", [...nameById.keys()])
      .eq("is_missing_punch", true);
    if (openError) throw dbError(openError, "Could not load unconfirmed days.");
    for (const day of open ?? []) {
      if (
        (await standsInForSoleHr(db, day.employee_id, actor.userId)) ===
        "needs_update"
      ) {
        needsUpdate = "0171";
      }
    }
  }
  if (waiting.length === 0) return { ...none, needsUpdate };

  const { data: codes, error: codesError } = await db
    .from("attendance_codes")
    .select("id, label");
  if (codesError) throw dbError(codesError, "Could not load attendance codes.");
  const labelById = new Map<string, string>(
    (codes ?? []).map((c: { id: string; label: string }) => [c.id, c.label]),
  );

  const requests: StandInRequest[] = [];
  for (const row of waiting) {
    try {
      if (!(await adminStandsIn(db, row, actor))) continue;
    } catch (err) {
      if (err instanceof Error && err.message === NEEDS_0167) {
        return { needsUpdate: "0167", requests: [] };
      }
      if (err instanceof Error && err.message === NEEDS_0171) {
        needsUpdate = "0171";
        continue;
      }
      throw err;
    }
    requests.push({
      id: row.id,
      kind:
        row.status !== "pending"
          ? "cancellation"
          : row.request_kind === "regularization"
            ? "correction"
            : "leave",
      employeeName: nameById.get(row.employee_id) ?? "Employee",
      codeLabel: labelById.get(row.code_id) ?? "Leave",
      date: row.date,
      slot: row.slot ?? "full_day",
      note: row.note ?? null,
    });
  }
  return { needsUpdate, requests };
}

/**
 * Refuse a decision the caller may not make, before anything is written. Same rules as
 * transition_request: the request must be pending; with no current stage only an org-wide approver
 * (HR) may resolve it, and the resolution is forced; otherwise the caller must be able to act on the
 * current stage (canEmployeeActOnStage, the same scope the SQL function applies). The function
 * re-checks all of this. This check exists so the service-role writes in decide() (balance row
 * initialisation, the LWP conversion) never run for a caller who is not an approver of the request.
 */
async function assertCanDecide(
  db: Db,
  request: {
    id: string;
    employee_id: string;
    status?: string | null;
    chain_id: string | null;
    request_kind?: string | null;
  },
  stage: ChainStage | null,
  actor: LeaveDecisionActor,
): Promise<void> {
  if (request.status && request.status !== "pending") {
    throw new Error("This request is already resolved.");
  }
  if (!stage) {
    if (
      !holdsAtLeast(actor.roles, "request.approve", "org") &&
      !(await adminStandsIn(db, request, actor))
    ) {
      throw new Error(
        request.chain_id
          ? "This request's approval step no longer exists."
          : "This request has no approval chain.",
      );
    }
    return;
  }
  const { canEmployeeActOnStage } =
    await import("@/lib/approval-authority.server");
  const allowed = await canEmployeeActOnStage(
    db,
    stage,
    { employeeId: actor.employeeId, roles: actor.roles },
    request.employee_id,
  );
  if (!allowed && !(await adminStandsIn(db, request, actor))) {
    throw new Error("You can't act on this step.");
  }
}

export async function decide(
  db: Db,
  flowFns: FlowFns,
  command: LeaveDecisionCommand,
  actor: LeaveDecisionActor,
): Promise<LeaveDecisionResult> {
  const { requestId, action, comment } = command;
  const onBehalf = command.onBehalf === true;
  assertRejectionReason(action, comment);
  if (onBehalf) {
    if (!comment || !comment.trim()) {
      throw new Error("A reason is required to resolve a request on behalf.");
    }
    if (!holdsAtLeast(actor.roles, "request.approve", "org")) {
      throw new Error("Only HR Admins can resolve requests on behalf.");
    }
  }

  const { loadStages, callTransition, notifyAfterTransition } = flowFns;

  const { data: request, error: requestError } = await db
    .from("leave_requests")
    .select(
      "id, employee_id, date, slot, status, chain_id, current_stage, request_kind, code_id, note",
    )
    .eq("id", requestId)
    .maybeSingle();
  if (requestError) throw dbError(requestError, "Could not load the request.");
  if (!request) throw new Error("Request not found.");
  // Fast fail before the call; transition_request checks this too.
  if (actor.employeeId === request.employee_id) {
    throw new Error("You cannot approve or reject your own request.");
  }

  let stages: ChainStage[] = [];
  let currentStage: ChainStage | null = null;
  if (request.chain_id) {
    stages = await loadStages(db, request.chain_id);
    currentStage =
      stages.find((s) => s.stage_order === request.current_stage) ?? null;
  }
  const hasStage = currentStage !== null;

  // Authority first: nothing below (balance reads that may create a row, the LWP conversion) runs
  // for a caller who could not make this decision.
  await assertCanDecide(db, request, currentStage, actor);

  // Undo for the LWP conversion, run if the transition then fails (payroll lock, a concurrent
  // decision, or the function's own authority check), so no half-converted request is left behind.
  let undoConversion: (() => Promise<void>) | null = null;
  let conversionAudit: (() => Promise<void>) | null = null;

  if (action === "approve" && request.request_kind !== "regularization") {
    const yr = parseInt(request.date.slice(0, 4), 10);
    const weight = await resolveCodeWeight(db, request.code_id, request.slot);
    const { getOrInitializeLeaveBalance } =
      await import("@/lib/leave-balance.server");
    const bal = await getOrInitializeLeaveBalance(
      db,
      request.employee_id,
      yr,
      request.code_id,
    );

    if (bal.closing_balance < weight) {
      if (command.convertToLwp) {
        const { data: lwpCode, error: lwpError } = await db
          .from("attendance_codes")
          .select("id, short_code")
          .eq("short_code", "LWP")
          .maybeSingle();
        if (lwpError) throw dbError(lwpError, "Could not load the LWP code.");
        if (lwpCode) {
          // The transition refuses a locked payroll month anyway, so refuse before converting.
          await assertPayrollOpenForApproval(db, request);

          const original = {
            code_id: request.code_id as string,
            note: (request.note ?? null) as string | null,
          };
          const lwpNote =
            (request.note ? `${request.note} ` : "") +
            "[Converted to LWP due to balance shortfall]";
          const { data: converted, error: convertErr } = await db
            .from("leave_requests")
            .update({
              code_id: lwpCode.id,
              note: lwpNote,
            })
            .eq("id", requestId)
            .eq("status", "pending")
            .select("id");
          if (convertErr)
            throw dbError(convertErr, "Could not convert leave to LWP.");
          if (!converted || converted.length === 0) {
            throw new Error(
              "Concurrent modification: this request was already decided or advanced by another user.",
            );
          }

          const restore = async () => {
            const { error: undoRequestErr } = await db
              .from("leave_requests")
              .update(original)
              .eq("id", requestId)
              .eq("status", "pending")
              .eq("code_id", lwpCode.id);
            if (undoRequestErr) {
              console.error(
                "Could not undo the LWP conversion:",
                undoRequestErr,
              );
            }
            const { error: undoEntryErr } = await db
              .from("attendance_entries")
              .update(original)
              .eq("leave_request_id", requestId)
              .eq("code_id", lwpCode.id);
            if (undoEntryErr) {
              console.error("Could not undo the LWP conversion:", undoEntryErr);
            }
          };
          undoConversion = restore;

          const { error: entryErr } = await db
            .from("attendance_entries")
            .update({
              code_id: lwpCode.id,
              note: lwpNote,
            })
            .eq("leave_request_id", requestId);
          if (entryErr) {
            await restore();
            throw dbError(entryErr, "Could not convert leave to LWP.");
          }

          request.code_id = lwpCode.id;

          conversionAudit = async () => {
            const { recordAuditLog } = await import("@/lib/security");
            await recordAuditLog(db, {
              actorUserId: actor.userId ?? actor.employeeId,
              action: "convert_leave_shortfall_to_lwp",
              entityType: "leave_requests",
              entityId: requestId,
              metadata: {
                requestId,
                employeeId: request.employee_id,
                date: request.date,
                convertedTo: "LWP",
              },
            });
          };
        }
      } else {
        const { data: emp, error: empError } = await db
          .from("employees")
          .select("team_id")
          .eq("id", request.employee_id)
          .maybeSingle();
        if (empError) throw dbError(empError, "Could not load the employee.");
        const { data: leaveRules, error: rulesError } = await db
          .from("leave_rules")
          .select("*")
          .eq("code_id", request.code_id);
        if (rulesError)
          throw dbError(rulesError, "Could not load leave rules.");
        const { resolveLeaveRule } = await import("@/lib/leave-balance.server");
        const rule = resolveLeaveRule(
          leaveRules ?? [],
          request.code_id,
          emp?.team_id,
        );
        if (rule?.requires_balance_check) {
          throw new Error(
            `Insufficient leave balance. This leave needs ${weight} day(s), but only ${Math.max(0, bal.closing_balance)} day(s) are available. Enable 'Convert balance shortfall to Loss of Pay' to approve.`,
          );
        }
      }
    }
  }

  // With no current stage, only HR / Admin can resolve the request (checked above), and the
  // resolution is forced. The function rechecks both rules.
  // Resolve on Behalf on a request that still has a step: an approval completes every remaining
  // step (approve_complete, HR only in the function); a rejection rejects the current step.
  let rpcAction: string = action;
  let forced = false;
  if (!hasStage) {
    forced = true;
    rpcAction = action === "approve" ? "force_approve" : "force_reject";
  } else if (onBehalf) {
    forced = true;
    if (action === "approve") rpcAction = "approve_complete";
  }

  let result;
  try {
    result = await callTransition(
      actor.client ?? db,
      requestId,
      rpcAction,
      comment,
    );
  } catch (err) {
    if (undoConversion) {
      try {
        await undoConversion();
      } catch {
        // Keep the transition's error: it is the one the caller needs to see.
      }
    }
    throw err;
  }
  if (conversionAudit) await conversionAudit();
  if (result?.status === "approved") {
    await flagDraftRunsForRecalc(db, request.date);
    if (request.request_kind !== "regularization") {
      await refreshNextYear(db, request);
    }
  }
  if (onBehalf) {
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: actor.userId ?? actor.employeeId,
      action:
        action === "approve"
          ? "resolve_on_behalf_approve"
          : "resolve_on_behalf_reject",
      entityType: "leave_requests",
      entityId: requestId,
      metadata: {
        requestId,
        employeeId: request.employee_id,
        date: request.date,
        actorEmployeeId: actor.employeeId,
        stuckStage: request.current_stage ?? null,
        transition: rpcAction,
        reason: comment,
        outcome: result.status,
      },
    });
  }
  // The decision is saved: a failed notification is logged, never reported as a failed decision.
  try {
    await notifyAfterTransition(db, request, stages, rpcAction, result, {
      forced,
      comment,
    });
  } catch (err) {
    console.error("Could not send the decision notifications:", err);
  }
  return { ok: true, visible_status: result.visible_status };
}

export async function decideBatch(
  db: Db,
  flowFns: FlowFns,
  requestIds: string[],
  action: "approve" | "reject",
  comment: string | null,
  actor: LeaveDecisionActor,
  convertToLwp?: boolean,
): Promise<LeaveDecisionBatch> {
  // Sort requestIds chronologically by request date so funded days get paid leave first
  const { data: reqRows, error: reqRowsError } = await db
    .from("leave_requests")
    .select("id, date")
    .in("id", requestIds)
    .order("date", { ascending: true });
  if (reqRowsError) throw dbError(reqRowsError, "Could not load the requests.");

  const sortedIds =
    reqRows && reqRows.length > 0
      ? reqRows.map((r: { id: string }) => r.id)
      : requestIds;

  const results: PromiseSettledResult<LeaveDecisionResult>[] = [];
  for (const requestId of sortedIds) {
    try {
      const res = await decide(
        db,
        flowFns,
        { requestId, action, comment, convertToLwp },
        actor,
      );
      results.push({ status: "fulfilled", value: res });
    } catch (err: unknown) {
      results.push({ status: "rejected", reason: err });
    }
  }

  const succeeded: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  results.forEach((result, index) => {
    const id = sortedIds[index]!;
    if (result.status === "fulfilled") {
      succeeded.push(id);
    } else {
      failed.push({
        id,
        reason:
          (result.reason as { message?: string })?.message ??
          String(result.reason),
      });
    }
  });

  return { total: sortedIds.length, succeeded, failed };
}

type WithdrawOutcome = "withdrawn" | "cancellation_requested";

/** Who may decide a cancellation: anyone who could act on a stage of the request's chain. */
async function cancellationApproverUserIds(
  db: Db,
  stages: ChainStage[],
  employeeId: string,
): Promise<string[]> {
  const {
    stageApproverUserIds,
    usersWithRole,
    employeeUserId,
    hrEscalationUserIds,
  } = await import("@/lib/notify.server");
  const ids = new Set<string>();
  if (stages.length === 0) {
    for (const id of await usersWithRole(db, "hr_admin")) ids.add(id);
  }
  for (const stage of stages) {
    for (const id of await stageApproverUserIds(db, stage, employeeId)) {
      ids.add(id);
    }
  }
  ids.delete((await employeeUserId(db, employeeId)) ?? "");
  // Someone who has left may still hold a role.
  if (ids.size > 0) {
    const { data: gone, error } = await db
      .from("employees")
      .select("user_id")
      .in("user_id", [...ids])
      .eq("active", false);
    if (error) throw dbError(error, "Could not load the approvers.");
    for (const row of gone ?? []) ids.delete(row.user_id ?? "");
  }
  // Nobody left to tell: HR and the Admin users hear it instead.
  return ids.size > 0 ? [...ids] : hrEscalationUserIds(db, employeeId);
}

/**
 * The Admins who may decide this cancellation because its requester is the only HR person. They
 * hear it even when a manager or team lead could decide it too. A failed check is logged, so it
 * never costs the other approvers their notice.
 */
async function standInCancellationUserIds(
  db: Db,
  requestId: string,
  employeeId: string,
): Promise<string[]> {
  const { usersWithRole, employeeUserId } = await import("@/lib/notify.server");
  const owner = await employeeUserId(db, employeeId);
  if (!owner || !(await usersWithRole(db, "hr_admin")).includes(owner)) {
    return [];
  }
  const ids: string[] = [];
  for (const admin of await usersWithRole(db, "admin")) {
    if (admin === owner) continue;
    const { data, error } = await db.rpc("admin_may_decide_request", {
      _request_id: requestId,
      _actor_user_id: admin,
    });
    if (error) {
      if (error.code !== "PGRST202") {
        console.error("Could not check the Admin stand-in:", error);
      }
    } else if (data === true) {
      ids.push(admin);
    }
  }
  return ids;
}

/** Refuse cancellation when payroll covering the date is finalized (matches SQL check). */
async function assertPayrollOpen(
  db: Db,
  request: { employee_id: string; date: string },
): Promise<void> {
  const { payrollLockState } =
    await import("@/lib/attendance-correction.server");
  const lock = await payrollLockState(
    db,
    [request.employee_id],
    [request.date],
  );
  if (lock.locked) {
    throw new Error(
      `Payroll for ${request.date} is finalized, so this leave can't be cancelled.`,
    );
  }
}

/** The employee asks to cancel an approved leave. The leave stays until an approver decides. */
async function requestCancellation(
  db: Db,
  flowFns: FlowFns,
  request: {
    id: string;
    employee_id: string;
    date: string;
    chain_id: string | null;
  },
  actor: { client?: Db },
): Promise<void> {
  const { callTransition, loadStages } = flowFns;
  await assertPayrollOpen(db, request);
  await callTransition(
    actor.client ?? db,
    request.id,
    "request_cancellation",
    null,
  );

  // The cancellation is saved: a failed notice is logged, never reported as a failed request.
  try {
    const stages: ChainStage[] = request.chain_id
      ? await loadStages(db, request.chain_id)
      : [];
    const approverIds = new Set([
      ...(await cancellationApproverUserIds(db, stages, request.employee_id)),
      ...(await standInCancellationUserIds(
        db,
        request.id,
        request.employee_id,
      )),
    ]);
    const { notify } = await import("@/lib/notify.server");
    await notify(
      db,
      [...approverIds].map((userId) => ({
        userId,
        type: "cancellation_requested",
        entityType: "leave_request",
        entityId: request.id,
        message: `A cancellation has been requested for the approved leave on ${request.date}. Review it in Approvals.`,
      })),
    );
  } catch (err) {
    console.error("Could not send the cancellation notice:", err);
  }
}

/**
 * Withdraw a pending request. Approved leave cannot be withdrawn directly:
 * the employee files a cancellation request for an approver to decide.
 */
export async function withdraw(
  db: Db,
  flowFns: FlowFns,
  command: { requestId: string },
  actor: { employeeId: string; client?: Db },
): Promise<{ ok: true; outcome: WithdrawOutcome }> {
  const { callTransition } = flowFns;

  const { data: request, error: requestError } = await db
    .from("leave_requests")
    .select("id, employee_id, date, status, chain_id")
    .eq("id", command.requestId)
    .maybeSingle();
  if (requestError) throw dbError(requestError, "Could not load the request.");
  if (!request) throw new Error("Request not found.");

  if (request.status === "approved") {
    await requestCancellation(db, flowFns, request, actor);
    return { ok: true, outcome: "cancellation_requested" };
  }

  // The function checks ownership and that the request is still pending.
  await callTransition(actor.client ?? db, request.id, "withdraw", null);

  const { notifyRunsReady } = await import("@/lib/notify.server");
  await notifyRunsReady(db, request as { employee_id: string; date: string });
  return { ok: true, outcome: "withdrawn" };
}

/**
 * An approver decides a cancellation request. Approving cancels the leave: the attendance entry is
 * removed and the balance restored, in transition_request. Rejecting keeps the leave.
 */
export async function decideCancellation(
  db: Db,
  flowFns: FlowFns,
  command: {
    requestId: string;
    action: "approve" | "reject";
    comment: string | null;
  },
  actor: { employeeId: string; client?: Db },
): Promise<{ ok: true; outcome: "cancelled" | "kept" }> {
  const { requestId, action, comment } = command;
  if (action === "reject" && (!comment || !comment.trim())) {
    throw new Error("A reason is required to reject a request.");
  }

  const { callTransition } = flowFns;
  const { data: request, error: requestError } = await db
    .from("leave_requests")
    .select("id, employee_id, date, code_id")
    .eq("id", requestId)
    .maybeSingle();
  if (requestError) throw dbError(requestError, "Could not load the request.");
  if (!request) throw new Error("Request not found.");
  // Fast fail before the call; transition_request checks this too.
  if (actor.employeeId === request.employee_id) {
    throw new Error("You cannot approve or reject your own request.");
  }

  if (action === "approve") await assertPayrollOpen(db, request);

  const result = await callTransition(
    actor.client ?? db,
    requestId,
    action === "approve" ? "approve_cancellation" : "reject_cancellation",
    comment,
  );

  // The decision is saved: a failed notification is logged, never reported as a failed decision.
  const cancelled = result.status === "cancelled";
  if (cancelled) await refreshNextYear(db, request);
  try {
    const { notify, employeeUserId, notifyRunsReady } =
      await import("@/lib/notify.server");
    const ownerUserId = await employeeUserId(db, request.employee_id);
    await notify(db, [
      {
        userId: ownerUserId,
        type: cancelled ? "cancellation_approved" : "cancellation_rejected",
        entityType: "leave_request",
        entityId: requestId,
        message: cancelled
          ? `Your leave on ${request.date} has been cancelled.`
          : `Your cancellation request for ${request.date} was rejected: ${comment}. The leave still applies.`,
      },
    ]);
    if (cancelled) {
      await flagDraftRunsForRecalc(db, request.date);
      await notifyRunsReady(
        db,
        request as { employee_id: string; date: string },
      );
    }
  } catch (err) {
    console.error("Could not send the cancellation notifications:", err);
  }
  return { ok: true, outcome: cancelled ? "cancelled" : "kept" };
}

/** Refuse approvals inside a finalized/published payroll month; record as next-period adjustment. */
async function assertPayrollOpenForApproval(
  db: Db,
  request: { employee_id: string; date: string },
): Promise<void> {
  const { payrollLockState } =
    await import("@/lib/attendance-correction.server");
  const lock = await payrollLockState(
    db,
    [request.employee_id],
    [request.date],
  );
  if (lock.locked) {
    throw new Error(
      `Payroll for ${request.date} is finalized, so this leave can't be approved here. Record it as a payroll adjustment in the next payroll period (ADR-0013).`,
    );
  }
}

/**
 * Determines balance debit weight and enforcement before any write. Leave deductions
 * without a leave_rules row fail closed; LOP-converted codes skip balance refusal.
 * Pending requests are not deducted.
 */
async function balanceGateForApproval(
  db: Db,
  request: {
    employee_id: string;
    date: string;
    code_id: string;
    slot?: string | null;
  },
  teamId: string | null,
): Promise<{ weight: number; enforce: boolean }> {
  const { data: leaveRules, error: rulesError } = await db
    .from("leave_rules")
    .select("*")
    .eq("code_id", request.code_id);
  if (rulesError) throw dbError(rulesError, "Could not load leave rules.");
  const { resolveLeaveRule } = await import("@/lib/leave-balance.server");
  const rule = resolveLeaveRule(leaveRules ?? [], request.code_id, teamId);
  const { data: codeRow, error: codeError } = await db
    .from("attendance_codes")
    .select("short_code, payroll_treatment")
    .eq("id", request.code_id)
    .maybeSingle();
  if (codeError) throw dbError(codeError, "Could not load the leave code.");
  const weight = await resolveCodeWeight(db, request.code_id, request.slot);
  const shortCode = String(codeRow?.short_code ?? "");

  if (!rule) {
    if (codeRow?.payroll_treatment === "leave_deduction") {
      throw new Error(
        `No leave rule is set for ${shortCode}, so this leave can't be approved by skip-level override. HR must configure a leave rule for this code first.`,
      );
    }
    return { weight, enforce: false };
  }
  return {
    weight,
    enforce:
      rule.requires_balance_check &&
      codeRow?.payroll_treatment !== "unpaid_loss_of_pay" &&
      !LOP_CONVERTED_SHORT_CODES.has(shortCode),
  };
}

/**
 * A skip-level manager who has left (inactive, or past their exit or last working day in IST) can
 * no longer override. The actor comes from the session, so the row normally exists; when it is
 * found and shows the person has left, the override is refused before anything is written.
 */
async function assertSkipLevelManagerActive(
  db: Db,
  employeeId: string,
): Promise<void> {
  const { data: me, error: meError } = await db
    .from("employees")
    .select("id, status, active, exit_date, last_working_day")
    .eq("id", employeeId)
    .maybeSingle();
  if (meError) throw dbError(meError, "Could not load the employee.");
  if (!me) return;
  const todayIst = new Date(Date.now() + 330 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const leftOn = (me.last_working_day ?? me.exit_date ?? null) as string | null;
  const hasLeft =
    me.active === false ||
    (typeof me.status === "string" && me.status !== "active") ||
    (leftOn !== null && String(leftOn).slice(0, 10) < todayIst);
  if (hasLeft) {
    throw new Error(
      "Your employee record is no longer active, so you can't act as skip-level manager.",
    );
  }
}

export async function override(
  db: Db,
  flowFns: FlowFns,
  command: LeaveDecisionCommand,
  actor: LeaveDecisionActor,
): Promise<void> {
  const { requestId, action, comment } = command;
  assertRejectionReason(action, comment);

  const { syncRequest } = flowFns;

  const { data: request, error: requestError } = await db
    .from("leave_requests")
    .select("id, employee_id, date, slot, code_id, status, request_kind")
    .eq("id", requestId)
    .maybeSingle();
  if (requestError) throw dbError(requestError, "Could not load the request.");
  if (!request) throw new Error("Request not found.");
  if (request.status !== "pending")
    throw new Error("This request is already resolved.");
  // The skip-level override writes the balance itself. A correction moves no balance, so it goes
  // through the normal approval steps.
  if (request.request_kind === "regularization") {
    throw new Error(
      "Attendance corrections are decided by the approval steps, not by skip-level override.",
    );
  }

  if (actor.employeeId === request.employee_id) {
    throw new Error("You cannot override your own request.");
  }

  const { data: target, error: targetError } = await db
    .from("employees")
    .select("id, name, team_id, reporting_manager_id, skip_level_manager_id")
    .eq("id", request.employee_id)
    .maybeSingle();
  if (targetError) throw dbError(targetError, "Could not load the employee.");
  if (!target || target.skip_level_manager_id !== actor.employeeId) {
    throw new Error("You are not the skip-level manager for this person.");
  }
  await assertSkipLevelManagerActive(db, actor.employeeId);

  let leadEmployeeId: string | null = null;
  if (target.team_id) {
    const { data: team, error: teamError } = await db
      .from("teams")
      .select("lead_employee_id")
      .eq("id", target.team_id)
      .maybeSingle();
    if (teamError) throw dbError(teamError, "Could not load the team.");
    leadEmployeeId = team?.lead_employee_id ?? null;
  }

  const approving = action === "approve";
  const recordedRole = resolveActorRole(actor.roles, "team_lead");
  const targetStatus = approving ? "approved" : "rejected";

  // Override writes directly, so mirror transition_request's payroll-lock and balance guards.
  // Debit runs before status update; rolled back if the status update loses a race.
  let debit: { weight: number; enforce: boolean } | null = null;
  if (approving) {
    await assertPayrollOpenForApproval(db, request);
    debit = await balanceGateForApproval(db, request, target.team_id ?? null);
    await debitBalanceChecked(db, request, debit.weight, debit.enforce);
  }

  const { data: casUpdate, error: casErr } = await db
    .from("leave_requests")
    .update({ status: targetStatus })
    .eq("id", request.id)
    .eq("status", "pending")
    .select("id");
  if (casErr || !casUpdate || casUpdate.length === 0) {
    if (debit) {
      const { restoreLeaveConsumption } =
        await import("@/lib/leave-balance.server");
      await restoreLeaveConsumption(
        db,
        request.employee_id,
        parseInt(request.date.slice(0, 4), 10),
        debit.weight,
        request.code_id,
      );
    }
    if (casErr) throw dbError(casErr, "Could not load leave requests.");
    throw new Error(
      "Concurrent modification: this request was already decided or advanced by another user.",
    );
  }

  const { error: eventErr } = await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: null,
    action: approving ? SKIP_OVERRIDE_APPROVE : SKIP_OVERRIDE_REJECT,
    actor_employee_id: actor.employeeId,
    actor_role: recordedRole,
    comment: comment ?? null,
  });
  // The status is already saved, so a failed event is logged and the attendance still follows it.
  if (eventErr)
    console.error("Could not record the skip-level decision:", eventErr);

  await syncRequest(db, request.id, targetStatus);
  if (approving) await refreshNextYear(db, request);

  // The decision is saved: a failed notification is logged, never reported as a failed decision.
  try {
    const { notify, notifyRunsReady, employeeUserId } =
      await import("@/lib/notify.server");
    const ownerUserId = await employeeUserId(db, request.employee_id);
    const notifications = [
      {
        userId: ownerUserId,
        type: approving ? "request_approved" : "request_rejected",
        entityType: "leave_request",
        entityId: request.id as string,
        message: approving
          ? `Your leave request for ${request.date} was approved by your skip-level manager.`
          : `Your leave request for ${request.date} was rejected by your skip-level manager: ${comment}`,
      },
    ];

    const bypassedEmployeeIds = new Set<string>();
    if (leadEmployeeId && leadEmployeeId !== actor.employeeId) {
      bypassedEmployeeIds.add(leadEmployeeId);
    }
    if (
      target.reporting_manager_id &&
      target.reporting_manager_id !== actor.employeeId
    ) {
      bypassedEmployeeIds.add(target.reporting_manager_id);
    }

    for (const bypassedId of bypassedEmployeeIds) {
      const bypassedUserId = await employeeUserId(db, bypassedId);
      if (bypassedUserId) {
        notifications.push({
          userId: bypassedUserId,
          type: "leave_override_executed",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `${actor.name ?? "A skip-level manager"} has ${approving ? "approved" : "rejected"} a leave request for ${target.name ?? "a team member"} (${request.date}) via skip-level override.`,
        });
      }
    }

    await notify(db, notifications);
    if (approving) await flagDraftRunsForRecalc(db, request.date);
    await notifyRunsReady(db, request as { employee_id: string; date: string });
  } catch (err) {
    console.error("Could not send the override notifications:", err);
  }
}
