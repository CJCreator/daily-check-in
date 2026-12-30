/**
 * Server-side movement of a leave request through its approval chain.
 * Status changes go through the transition_request SQL function (migration
 * 0077), which decides authority, the next stage and the balance in one
 * transaction. This module reads the chain, calls that function and sends the
 * notifications that follow from its result.
 */

import {
  resolveVisibleStatus,
  type ChainStage,
  type RequestStatus,
  type VisibleStatus,
} from "@/lib/approval";
import type { Role } from "@/lib/roles";
import { fetchAll } from "@/lib/fetch-all";
import { dbError } from "@/lib/server-utils.server";

type Db = any;
type NotifyRows = Parameters<
  (typeof import("@/lib/notify.server"))["notify"]
>[1];

/** What transition_request returns (see 0077). */
export type TransitionResult = {
  status: RequestStatus;
  visible_status: VisibleStatus;
  stage_order_completed: number | null;
  next_stage_order: number | null;
  skipped_stage_orders: number[];
  needs_review: boolean;
  owner_employee_id: string;
  approver_role_of_next_stage: Role | null;
  notify_admin: boolean;
};

export async function loadStages(
  db: Db,
  chainId: string,
): Promise<ChainStage[]> {
  const { data, error } = await db
    .from("approval_chain_stages")
    .select("id, stage_order, approver_role, timeout_days")
    .eq("chain_id", chainId)
    .order("stage_order");
  if (error) throw dbError(error, "Could not load the approval stages.");
  return ((data ?? []) as ChainStage[])
    .slice()
    .sort((a, b) => a.stage_order - b.stage_order);
}

/**
 * Call the single transition function. `client` must be a signed-in client for
 * decisions and withdrawals (the function reads auth.uid()); the scheduler
 * calls it with the service role for "timeout".
 */
export async function callTransition(
  client: Db,
  requestId: string,
  action: string,
  comment: string | null,
): Promise<TransitionResult> {
  const { data, error } = await client.rpc("transition_request", {
    _request_id: requestId,
    _action: action,
    _comment: comment,
  });
  if (error) throw dbError(error, "Could not process approval chain stages.");
  return data as TransitionResult;
}

/** Recompute status + visible_status from the full event log and sync the entry. */
export async function syncRequest(
  db: Db,
  requestId: string,
  status: RequestStatus,
) {
  const { data: events, error: eventsError } = await db
    .from("leave_request_events")
    .select("action, actor_role")
    .eq("request_id", requestId);
  if (eventsError)
    throw dbError(eventsError, "Could not load the request history.");
  const visible = resolveVisibleStatus(
    status,
    (events ?? []) as { action: string; actor_role: Role | null }[],
  );
  const { error: updateError } = await db
    .from("leave_requests")
    .update({ visible_status: visible, status })
    .eq("id", requestId);
  if (updateError) throw dbError(updateError, "Could not update the request.");

  if (status === "rejected" || status === "withdrawn") {
    const { error: deleteError } = await db
      .from("attendance_entries")
      .delete()
      .eq("leave_request_id", requestId);
    if (deleteError) throw dbError(deleteError, "Could not update attendance.");
  } else if (status === "approved" || visible === "approved") {
    const { data: req, error: reqError } = await db
      .from("leave_requests")
      .select("employee_id, date, slot, code_id, note")
      .eq("id", requestId)
      .maybeSingle();
    if (reqError) throw dbError(reqError, "Could not load the request.");
    if (req) {
      // attendance_entries is unique per (employee_id, date, slot) since 0110;
      // a full-day leave uses the "full_day" slot.
      const { error } = await db.from("attendance_entries").upsert(
        {
          employee_id: req.employee_id,
          date: req.date,
          slot: req.slot ?? "full_day",
          code_id: req.code_id,
          note: req.note,
          approval_state: "approved",
          leave_request_id: requestId,
        },
        { onConflict: "employee_id,date,slot" },
      );
      if (error) throw dbError(error, "Could not save attendance entry.");
    }
  } else {
    const { error: stateError } = await db
      .from("attendance_entries")
      .update({ approval_state: visible })
      .eq("leave_request_id", requestId);
    if (stateError) throw dbError(stateError, "Could not update attendance.");
  }
  return visible;
}

/** Approvers who could actually act on this stage today (signed-in accounts only). */
export async function activeApproverUserIds(
  db: Db,
  stage: ChainStage,
  targetEmployeeId: string,
): Promise<string[]> {
  const { stageApproverUserIds } = await import("@/lib/notify.server");
  return stageApproverUserIds(db, stage, targetEmployeeId);
}

/**
 * The first stage at or after `fromOrder` that has an active approver.
 * Stages with nobody able to act are reported as skipped instead of stalling
 * the request. If an HR/Admin stage has no eligible approver (e.g. requester is
 * the sole HR Admin), it returns needsOwnerReview = true rather than falsely skipping.
 */
export async function findActionableStage(
  db: Db,
  stages: ChainStage[],
  fromOrder: number,
  targetEmployeeId: string,
): Promise<{
  stage: ChainStage | null;
  skipped: ChainStage[];
  needsOwnerReview?: boolean;
}> {
  const skipped: ChainStage[] = [];
  for (const stage of stages) {
    if (stage.stage_order < fromOrder) continue;
    const approvers = await activeApproverUserIds(db, stage, targetEmployeeId);
    if (approvers.length > 0) return { stage, skipped };
    if (stage.approver_role === "hr_admin") {
      // No active HR admin other than requester exists.
      return { stage: null, skipped, needsOwnerReview: true };
    }
    skipped.push(stage);
  }
  return { stage: null, skipped };
}

/** Log skipped stages as approvals so the audit trail and status stay coherent. */
export async function recordSkips(
  db: Db,
  requestId: string,
  skipped: ChainStage[],
) {
  if (skipped.length === 0) return;
  const { error } = await db.from("leave_request_events").insert(
    skipped.map((stage) => ({
      request_id: requestId,
      stage_order: stage.stage_order,
      action: "skipped",
      actor_role: stage.approver_role,
      comment: "No active approver for this stage — skipped.",
    })),
  );
  if (error) throw dbError(error, "Could not record the skipped steps.");
}

/**
 * Send the notifications that follow a transition. Runs after the RPC has committed, so a
 * notification never announces a change that did not happen. `action` is the name passed to
 * transition_request. Returns false when a notice could not be read or saved. It never throws:
 * the change is already saved, so callers log or count the failure rather than report the change as failed.
 */
export async function notifyAfterTransition(
  db: Db,
  request: {
    id: string;
    employee_id: string;
    date: string;
    request_kind?: string | null;
  },
  stages: ChainStage[],
  action: string,
  result: TransitionResult,
  options: { forced: boolean; comment: string | null },
): Promise<boolean> {
  let saved = true;
  try {
    const { notify, notifyRunsReady, employeeUserId, hrEscalationUserIds } =
      await import("@/lib/notify.server");
    const send = async (rows: NotifyRows) => {
      if (!(await notify(db, rows))) saved = false;
    };
    const ownerUserId = await employeeUserId(db, request.employee_id);
    const entity = { entityType: "leave_request", entityId: request.id };
    const toOwner = (type: string, message: string) => ({
      userId: ownerUserId,
      type,
      ...entity,
      message,
    });
    // Attendance corrections share this flow. Only the wording differs.
    const noun =
      request.request_kind === "regularization"
        ? "attendance correction"
        : "leave request";

    if (result.status === "rejected") {
      await send([
        toOwner(
          "request_rejected",
          options.forced
            ? `Your ${noun} for ${request.date} was rejected by HR Admin: ${options.comment}`
            : `Your ${noun} for ${request.date} was rejected: ${options.comment}`,
        ),
      ]);
      await notifyRunsReady(db, request);
      return saved;
    }

    if (result.status === "approved") {
      const message = options.forced
        ? `Your ${noun} for ${request.date} was approved by HR Admin.`
        : action === "timeout"
          ? `Your ${noun} for ${request.date} was auto-approved.`
          : `Your ${noun} for ${request.date} was approved.`;
      await send([toOwner("request_approved", message)]);
      await notifyRunsReady(db, request);
      return saved;
    }

    if (result.status === "withdrawn") {
      await notifyRunsReady(db, request);
      return saved;
    }

    // Still pending. Only a stage decision or a timeout moves it on.
    if (result.stage_order_completed === null) return saved;

    const completed = stages.find(
      (s) => s.stage_order === result.stage_order_completed,
    );
    if (action === "timeout" && completed) {
      // Timed-out HR stages notify every HR and Admin user except the requester.
      const skippedApprovers =
        completed.approver_role === "hr_admin"
          ? await hrEscalationUserIds(db, request.employee_id)
          : await activeApproverUserIds(db, completed, request.employee_id);
      await send(
        skippedApprovers.map((uid) => ({
          userId: uid,
          type: "approval_escalated",
          ...entity,
          message: `A ${noun} for ${request.date} was auto-approved past your stage after ${completed.timeout_days} day(s).`,
        })),
      );
    }

    await send([
      toOwner(
        "request_stage",
        action === "timeout"
          ? `Your ${noun} for ${request.date} moved on to the next approver.`
          : `Your ${noun} for ${request.date} passed step ${result.stage_order_completed} and is now with the next approver.`,
      ),
    ]);

    if (result.needs_review) {
      // Unstaffed HR stage: notify HR and Admin (including Admins when requester is sole HR), never requester.
      const reviewerIds = await hrEscalationUserIds(db, request.employee_id);
      await send(
        reviewerIds.map((uid) => ({
          userId: uid,
          type: "approval_waiting",
          ...entity,
          message: `A ${noun} for ${request.date} needs HR / Admin review: no eligible approver is available for its HR step.`,
        })),
      );
      return saved;
    }

    const next = stages.find((s) => s.stage_order === result.next_stage_order);
    if (next) {
      const nextApprovers = await activeApproverUserIds(
        db,
        next,
        request.employee_id,
      );
      await send(
        nextApprovers.map((uid) => ({
          userId: uid,
          type: "approval_waiting",
          ...entity,
          message: `A ${noun} for ${request.date} is waiting for your decision.`,
        })),
      );
    }
    return saved;
  } catch (err) {
    console.error("Could not send the notices for a request transition:", err);
    return false;
  }
}

/**
 * Send the notice that goes with a claim event (an escalation or review). When the notice is not
 * saved, the claim is removed and the error thrown, so the next sweep claims the step again and
 * sends the notice once.
 */
async function notifyClaimed(
  db: Db,
  claim: {
    requestId: string;
    stageOrder: number | null;
    action: string;
  },
  rows: NotifyRows,
): Promise<void> {
  const { notify } = await import("@/lib/notify.server");
  if (await notify(db, rows)) return;
  let release = db
    .from("leave_request_events")
    .delete()
    .eq("request_id", claim.requestId)
    .eq("action", claim.action);
  release =
    claim.stageOrder === null
      ? release.is("stage_order", null)
      : release.eq("stage_order", claim.stageOrder);
  const { error } = await release;
  if (error) {
    console.error("Could not release the claim for an unsaved notice:", error);
  }
  throw new Error(
    "Could not save the notice for this request. The next sweep will retry it.",
  );
}

/**
 * A pending request sitting on an HR stage that nobody but the requester could
 * act on cannot move: transition_request leaves it where it is (migration 0077), even
 * after the stage times out. Record a needs_review event and notify every HR and
 * Admin user except the requester, once per stage. Returns true when it escalated.
 */
async function escalateStuckHrStage(
  db: Db,
  request: {
    id: string;
    employee_id: string;
    date: string;
    current_stage: number | null;
    request_kind?: string | null;
  },
  stages: ChainStage[],
): Promise<boolean> {
  const stage = stages.find((s) => s.stage_order === request.current_stage);
  if (!stage || stage.approver_role !== "hr_admin") return false;
  const approvers = await activeApproverUserIds(db, stage, request.employee_id);
  if (approvers.length > 0) return false;

  const { data: existing, error: existingError } = await db
    .from("leave_request_events")
    .select("id")
    .eq("request_id", request.id)
    .eq("action", "needs_review")
    .eq("stage_order", stage.stage_order)
    .limit(1);
  if (existingError)
    throw dbError(existingError, "Could not load the request history.");
  if (existing && existing.length > 0) return false;

  // Recipients are read before the claim is written, so a failed read leaves nothing to block the retry.
  const { hrEscalationUserIds } = await import("@/lib/notify.server");
  const noun =
    request.request_kind === "regularization"
      ? "attendance correction"
      : "leave request";
  const reviewerIds = await hrEscalationUserIds(db, request.employee_id);

  const { error: insertError } = await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: stage.stage_order,
    action: "needs_review",
    actor_role: "hr_admin",
    comment: "No eligible HR / Admin approver is available for this step.",
  });
  if (insertError) throw dbError(insertError, "Could not record the review.");

  await notifyClaimed(
    db,
    {
      requestId: request.id,
      stageOrder: stage.stage_order,
      action: "needs_review",
    },
    reviewerIds.map((uid) => ({
      userId: uid,
      type: "approval_waiting",
      entityType: "leave_request",
      entityId: request.id,
      message: `A ${noun} for ${request.date} needs HR / Admin review: no eligible approver is available for its HR step.`,
    })),
  );
  return true;
}

/**
 * How long a request may wait on its final stage before the Approval Sweep
 * escalates it to HR Admin. The final stage cannot carry its own timeout (the
 * 0077 trigger refuses one, because a final-stage timeout used to mean
 * auto-approval), so the window is fixed here. A final stage is never
 * auto-approved: after this window HR is asked to Resolve on Behalf.
 */
export const FINAL_STAGE_ESCALATION_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

type SweepRequest = {
  id: string;
  employee_id: string;
  date: string;
  chain_id: string | null;
  current_stage: number | null;
  stage_entered_at: string | null;
  request_kind?: string | null;
};

type StallReason = "approver_left" | "final_stage_timeout" | "nobody_ahead";

function isFinalStage(stages: ChainStage[], stage: ChainStage): boolean {
  return !stages.some((s) => s.stage_order > stage.stage_order);
}

/** True when `days` full days have passed since the request entered its stage. */
export function stageOverdue(
  enteredAt: string | null | undefined,
  days: number,
  now: number = Date.now(),
): boolean {
  if (!enteredAt) return false;
  const entered = new Date(enteredAt).getTime();
  if (Number.isNaN(entered)) return false;
  return entered + days * DAY_MS <= now;
}

/**
 * Whether a timeout on `stage` would run off the end of the chain. The advance
 * step in transition_request skips later stages with nobody to act and, before
 * 0133, approves the request when none is left. That is an auto-approval of the
 * final stage, which the Approval Sweep must never do. Mirrors the SQL loop: a
 * later stage with an active approver, or a final HR stage (parked for review),
 * stops the run.
 */
async function timeoutWouldRunOffEnd(
  db: Db,
  stages: ChainStage[],
  stage: ChainStage,
  targetEmployeeId: string,
): Promise<boolean> {
  const later = stages.filter((s) => s.stage_order > stage.stage_order);
  if (later.length === 0) return true;
  for (const next of later) {
    const approvers = await activeApproverUserIds(db, next, targetEmployeeId);
    if (approvers.length > 0) return false;
    if (next.approver_role === "hr_admin" && isFinalStage(stages, next)) {
      return false;
    }
  }
  return true;
}

const STALL_COMMENT: Record<StallReason, string> = {
  approver_left:
    "The approver for this step has left and no later step has an active approver; escalated to HR / Admin for decision.",
  final_stage_timeout: `No decision on the final step within ${FINAL_STAGE_ESCALATION_DAYS} day(s); escalated to HR / Admin for decision.`,
  nobody_ahead:
    "This step timed out and no later step has an active approver; escalated to HR / Admin instead of being auto-approved.",
};

/**
 * Escalate a stalled stage to HR Admin: record an `escalated_to_admin` event
 * (the label and stage view already describe it) and tell every HR and Admin
 * user except the requester. Once per stage. The request stays pending; HR
 * resolves it on behalf of the stuck approver. Returns true when it escalated.
 */
async function escalateStalledStage(
  db: Db,
  request: SweepRequest,
  stage: ChainStage,
  reason: StallReason,
): Promise<boolean> {
  const { data: existing, error: existingError } = await db
    .from("leave_request_events")
    .select("id")
    .eq("request_id", request.id)
    .eq("action", "escalated_to_admin")
    .eq("stage_order", stage.stage_order)
    .limit(1);
  if (existingError)
    throw dbError(existingError, "Could not load the request history.");
  if (existing && existing.length > 0) return false;

  // Recipients are read before the claim is written (see notifyClaimed).
  const { hrEscalationUserIds } = await import("@/lib/notify.server");
  const noun =
    request.request_kind === "regularization"
      ? "attendance correction"
      : "leave request";
  const why =
    reason === "final_stage_timeout"
      ? `has had no decision on its final step for ${FINAL_STAGE_ESCALATION_DAYS} day(s)`
      : reason === "approver_left"
        ? "is waiting on an approver who has left"
        : "timed out with no active approver after it";
  const reviewerIds = await hrEscalationUserIds(db, request.employee_id);

  const { error } = await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: stage.stage_order,
    action: "escalated_to_admin",
    actor_role: "hr_admin",
    comment: STALL_COMMENT[reason],
  });
  if (error) throw dbError(error, "Could not record the escalation.");

  await notifyClaimed(
    db,
    {
      requestId: request.id,
      stageOrder: stage.stage_order,
      action: "escalated_to_admin",
    },
    reviewerIds.map((uid) => ({
      userId: uid,
      type: "approval_escalated",
      entityType: "leave_request",
      entityId: request.id,
      message: `A ${noun} for ${request.date} ${why}. Please resolve it on behalf of the approver in Approvals.`,
    })),
  );
  return true;
}

/**
 * The approver of the current (non-HR) step has left. Move the request straight
 * to the next step that has an active approver, recording the skipped steps,
 * without waiting for the timeout. Returns false when no such step exists.
 */
async function skipDepartedStage(
  db: Db,
  request: SweepRequest,
  stages: ChainStage[],
  current: ChainStage,
): Promise<boolean> {
  const found = await findActionableStage(
    db,
    stages,
    current.stage_order + 1,
    request.employee_id,
  );
  if (!found.stage) return false;

  // Recipients are read before the move is saved, so a failed read cannot lose the notices.
  const { notify, employeeUserId } = await import("@/lib/notify.server");
  const noun =
    request.request_kind === "regularization"
      ? "attendance correction"
      : "leave request";
  const nextApprovers = await activeApproverUserIds(
    db,
    found.stage,
    request.employee_id,
  );
  const ownerUserId = await employeeUserId(db, request.employee_id);

  const { data: moved, error } = await db
    .from("leave_requests")
    .update({
      current_stage: found.stage.stage_order,
      stage_entered_at: new Date().toISOString(),
    })
    .eq("id", request.id)
    .eq("status", "pending")
    .eq("current_stage", current.stage_order)
    .select("id");
  if (error) throw dbError(error, "Could not move the request on.");
  // Someone decided or moved it meanwhile; the next sweep looks again.
  if (!moved || moved.length === 0) return true;

  await recordSkips(db, request.id, [current, ...found.skipped]);

  const sent = await notify(db, [
    ...nextApprovers.map((uid) => ({
      userId: uid,
      type: "approval_waiting",
      entityType: "leave_request",
      entityId: request.id,
      message: `A ${noun} for ${request.date} is waiting for your decision.`,
    })),
    {
      userId: ownerUserId,
      type: "request_stage",
      entityType: "leave_request",
      entityId: request.id,
      message: `Your ${noun} for ${request.date} moved on to the next approver, because the previous approver has left.`,
    },
  ]);
  // The move is saved and stays; the sweep counts the unsaved notices as a failure, as notifyClaimed does.
  if (!sent) {
    throw new Error(
      "The request moved on, but its notices could not be saved.",
    );
  }
  return true;
}

/**
 * Handle a request whose current step cannot be left to transition_request's
 * timeout. Returns the number of steps or escalations taken, or null when the
 * normal timeout call should run.
 * - Non-HR step whose approvers have all left: skip it now, or escalate to HR
 *   when no later step can act.
 * - Final step (any role): escalate to HR and Admin after
 *   FINAL_STAGE_ESCALATION_DAYS. Never auto-approved.
 * - Overdue step whose timeout would approve the request by running off the
 *   end of the chain: do not call the timeout. A non-HR step escalates to HR;
 *   an HR step stays with HR, who can still act on it.
 * HR steps with nobody to act keep their own path (escalateStuckHrStage).
 */
async function handleStalledStage(
  db: Db,
  request: SweepRequest,
  stages: ChainStage[],
  current: ChainStage,
): Promise<number | null> {
  const isHr = current.approver_role === "hr_admin";
  const approvers = await activeApproverUserIds(
    db,
    current,
    request.employee_id,
  );
  if (isHr && approvers.length === 0) return null;

  if (!isHr && approvers.length === 0) {
    if (await skipDepartedStage(db, request, stages, current)) return 1;
    return (await escalateStalledStage(db, request, current, "approver_left"))
      ? 1
      : 0;
  }

  if (isFinalStage(stages, current)) {
    // An HR final step that nobody decides also goes to every HR and Admin user (Admins included).
    const days = current.timeout_days ?? FINAL_STAGE_ESCALATION_DAYS;
    if (!stageOverdue(request.stage_entered_at, days)) return 0;
    return (await escalateStalledStage(
      db,
      request,
      current,
      "final_stage_timeout",
    ))
      ? 1
      : 0;
  }

  if (
    current.timeout_days !== null &&
    current.timeout_days !== undefined &&
    stageOverdue(request.stage_entered_at, current.timeout_days) &&
    (await timeoutWouldRunOffEnd(db, stages, current, request.employee_id))
  ) {
    if (isHr) return 0;
    return (await escalateStalledStage(db, request, current, "nobody_ahead"))
      ? 1
      : 0;
  }

  return null;
}

type WaitingRequest = {
  id: string;
  employee_id: string;
  date: string;
  chain_id: string | null;
};

/**
 * Anyone still here who could act on a stage of the request's chain may decide the cancellation.
 * When there is nobody (no manager, or the only one has left), HR and Admin are told instead.
 */
async function cancellationReminderUserIds(
  db: Db,
  request: WaitingRequest,
): Promise<string[]> {
  const { hrEscalationUserIds, usersWithRole } =
    await import("@/lib/notify.server");
  const stages = request.chain_id ? await loadStages(db, request.chain_id) : [];
  const userIds = new Set<string>();
  if (stages.length === 0) {
    const { data: requester, error } = await db
      .from("employees")
      .select("user_id")
      .eq("id", request.employee_id)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load the requester.");
    for (const id of await usersWithRole(db, "hr_admin")) {
      if (id !== requester?.user_id) userIds.add(id);
    }
  }
  for (const stage of stages) {
    for (const id of await activeApproverUserIds(
      db,
      stage,
      request.employee_id,
    )) {
      userIds.add(id);
    }
  }
  if (userIds.size > 0) {
    const { data: gone, error } = await db
      .from("employees")
      .select("user_id")
      .in("user_id", [...userIds])
      .eq("active", false);
    if (error) throw dbError(error, "Could not load the approvers.");
    for (const row of gone ?? []) userIds.delete(row.user_id);
  }
  return userIds.size > 0
    ? [...userIds]
    : hrEscalationUserIds(db, request.employee_id);
}

/** True when the payroll covering this person's date is already finalized or published. */
async function payrollAlreadyClosed(
  db: Db,
  request: WaitingRequest,
): Promise<boolean> {
  const { data: runs, error } = await db
    .from("payroll_runs")
    .select("team_id")
    .in("status", ["finalized", "published"])
    .lte("period_start", request.date)
    .gte("period_end", request.date);
  if (error) throw dbError(error, "Could not load payroll runs.");
  if (!runs?.length) return false;
  if (runs.some((r: { team_id: string | null }) => !r.team_id)) return true;
  const { data: employee, error: employeeError } = await db
    .from("employees")
    .select("team_id")
    .eq("id", request.employee_id)
    .maybeSingle();
  if (employeeError)
    throw dbError(employeeError, "Could not load the employee.");
  return runs.some(
    (r: { team_id: string | null }) => r.team_id === employee?.team_id,
  );
}

/**
 * A cancellation of approved leave that nobody has decided holds payroll for that month, so its
 * approvers are told again every FINAL_STAGE_ESCALATION_DAYS days until it is decided. The notice
 * is the one sent when the cancellation was asked for, which also serves as the record of the last
 * time they were told. Throws after trying every one of them when any could not be handled.
 */
export async function remindWaitingCancellations(db: Db): Promise<void> {
  let failed = 0;
  let firstError: unknown = null;
  try {
    const waiting = await fetchAll<any>((from, to) =>
      db
        .from("leave_requests")
        .select("id, employee_id, date, chain_id")
        .eq("status", "approved")
        .not("cancellation_requested_at", "is", null)
        .order("id")
        .range(from, to),
    );
    const since = new Date(
      Date.now() - FINAL_STAGE_ESCALATION_DAYS * DAY_MS,
    ).toISOString();
    const { notify } = await import("@/lib/notify.server");

    for (const request of waiting) {
      try {
        const { data: told, error } = await db
          .from("notifications")
          .select("id")
          .eq("type", "cancellation_requested")
          .eq("related_entity_id", request.id)
          .gte("created_at", since)
          .limit(1);
        if (error) throw dbError(error, "Could not load notifications.");
        if (told && told.length > 0) continue;

        const userIds = await cancellationReminderUserIds(db, request);
        const held = (await payrollAlreadyClosed(db, request))
          ? ""
          : " Payroll for that month can't be finalized until it is decided.";
        const sent = await notify(
          db,
          userIds.map((userId) => ({
            userId,
            type: "cancellation_requested",
            entityType: "leave_request",
            entityId: request.id,
            message: `A cancellation of the approved leave on ${request.date} is still waiting. Review it in Approvals.${held}`,
          })),
        );
        if (!sent) throw new Error("A cancellation reminder was not saved.");
      } catch (err) {
        failed += 1;
        firstError ??= err;
        console.error(
          `Failed to remind about cancellation ${request.id}:`,
          err,
        );
      }
    }
  } catch (err) {
    failed += 1;
    firstError ??= err;
    console.error("Failed to load waiting leave cancellations:", err);
  }
  if (failed > 0) {
    const detail =
      firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(`Cancellation reminders: ${failed} failed. ${detail}`);
  }
}

/**
 * The Approval Sweep. Each timeout step is one call to transition_request,
 * which only moves a stage that is overdue, has a timeout and is not the final
 * stage. Before calling it, the sweep escalates to HR Admin anything that
 * would otherwise be auto-approved or left stuck: a final step past
 * FINAL_STAGE_ESCALATION_DAYS, a step whose approvers have left (skipped at
 * once when a later step can act), and a timeout that would run off the end of
 * the chain. A request stuck on an HR stage with no eligible approver is
 * escalated once instead of being passed over silently. Returns how many
 * steps and escalations were taken.
 */
export async function sweepApprovalTimeouts(db: Db): Promise<number> {
  const { hrEscalationUserIds } = await import("@/lib/notify.server");

  const pending = await fetchAll<any>((from, to) =>
    db
      .from("leave_requests")
      .select(
        "id, employee_id, date, code_id, chain_id, current_stage, stage_entered_at, request_kind",
      )
      .eq("status", "pending")
      .order("id")
      .range(from, to),
  );

  let advanced = 0;
  let failed = 0;
  let firstError: unknown = null;
  for (const request of pending) {
    try {
      if (!request.chain_id) {
        const { data: existingEvents, error: eventsError } = await db
          .from("leave_request_events")
          .select("id")
          .eq("request_id", request.id)
          .eq("action", "escalated_to_admin")
          .limit(1);
        if (eventsError) {
          throw dbError(eventsError, "Could not load the request history.");
        }

        if (!existingEvents || existingEvents.length === 0) {
          // HR and Admin users, never the requester. Read before the claim is written.
          const hrUserIds = await hrEscalationUserIds(
            db,
            request.employee_id as string,
          );
          const { error: insertError } = await db
            .from("leave_request_events")
            .insert({
              request_id: request.id,
              stage_order: null,
              action: "escalated_to_admin",
              actor_role: "hr_admin",
              comment:
                "Request has no approval route configured; escalated to HR / Admin for decision.",
            });
          if (insertError) {
            throw dbError(insertError, "Could not record the escalation.");
          }

          if (hrUserIds.length > 0) {
            await notifyClaimed(
              db,
              {
                requestId: request.id as string,
                stageOrder: null,
                action: "escalated_to_admin",
              },
              hrUserIds.map((uid: string) => ({
                userId: uid,
                type: "approval_waiting",
                entityType: "leave_request",
                entityId: request.id as string,
                message: `A leave request for ${request.date} has no approval chain assigned and was escalated to HR / Admin.`,
              })),
            );
          }
          advanced += 1;
        }
        continue;
      }

      const stages = await loadStages(db, request.chain_id);
      const current = stages.find(
        (s) => s.stage_order === request.current_stage,
      );
      if (current) {
        const handled = await handleStalledStage(
          db,
          request as SweepRequest,
          stages,
          current,
        );
        if (handled !== null) {
          advanced += handled;
          continue;
        }
      }
      for (let guard = 0; guard < 20; guard++) {
        const result = await callTransition(db, request.id, "timeout", null);
        if (result.stage_order_completed === null) {
          // Nothing moved; surface an HR stage only the requester could act on.
          if (
            guard === 0 &&
            result.status === "pending" &&
            (await escalateStuckHrStage(
              db,
              request as {
                id: string;
                employee_id: string;
                date: string;
                current_stage: number | null;
              },
              stages,
            ))
          ) {
            advanced += 1;
          }
          break;
        }
        advanced += 1;
        // The timeout is saved; a notice that could not be sent is counted so the run reports it.
        const noticesSaved = await notifyAfterTransition(
          db,
          request as { id: string; employee_id: string; date: string },
          stages,
          "timeout",
          result,
          { forced: false, comment: null },
        );
        if (!noticesSaved) {
          failed += 1;
          firstError ??= new Error(
            "A notice for a timed-out request was not saved.",
          );
        }
        if (result.status !== "pending") break;
      }
    } catch (err) {
      // Keep going: one bad request must not stop the others. The failure is raised below.
      failed += 1;
      firstError ??= err;
      console.error(
        `Failed to process timed-out request ${request.id} in sweep:`,
        err,
      );
    }
  }

  if (failed > 0) {
    const detail =
      firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(
      `Approval sweep: ${failed} of ${pending.length} requests failed (${advanced} moved on). First error: ${detail}`,
    );
  }
  return advanced;
}

/** Both halves of the approval job always run: a failure in one does not stop the other. */
export async function sweepAndRemind(
  db: Db,
  sweep: (db: Db) => Promise<number> = sweepApprovalTimeouts,
  remind: (db: Db) => Promise<unknown> = remindWaitingCancellations,
): Promise<number> {
  const results = await Promise.allSettled([sweep(db), remind(db)]);
  const failures = results.flatMap((r) =>
    r.status === "rejected" ? [r.reason as Error] : [],
  );
  if (failures.length > 1)
    throw new Error(failures.map((f) => f.message).join(" "));
  if (failures[0]) throw failures[0];
  return (results[0] as PromiseFulfilledResult<number>).value;
}
