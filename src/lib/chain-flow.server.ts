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
import { dbError } from "@/lib/server-utils.server";

type Db = any;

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
  const { data } = await db
    .from("approval_chain_stages")
    .select("id, stage_order, approver_role, timeout_days")
    .eq("chain_id", chainId)
    .order("stage_order");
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
  const { data: events } = await db
    .from("leave_request_events")
    .select("action, actor_role")
    .eq("request_id", requestId);
  const visible = resolveVisibleStatus(
    status,
    (events ?? []) as { action: string; actor_role: Role | null }[],
  );
  await db
    .from("leave_requests")
    .update({ visible_status: visible, status })
    .eq("id", requestId);

  if (status === "rejected" || status === "withdrawn") {
    // F88: Clean up pending/applied attendance entry on reject or withdraw
    await db
      .from("attendance_entries")
      .delete()
      .eq("leave_request_id", requestId);
  } else if (status === "approved" || visible === "approved") {
    // F88: When approved, upsert attendance entry with approval_state = 'approved'
    const { data: req } = await db
      .from("leave_requests")
      .select("employee_id, date, slot, code_id, note")
      .eq("id", requestId)
      .maybeSingle();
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
    await db
      .from("attendance_entries")
      .update({ approval_state: visible })
      .eq("leave_request_id", requestId);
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
      // No active HR admin other than requester exists (F92)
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
  await db.from("leave_request_events").insert(
    skipped.map((stage) => ({
      request_id: requestId,
      stage_order: stage.stage_order,
      action: "skipped",
      actor_role: stage.approver_role,
      comment: "No active approver for this stage — skipped.",
    })),
  );
}

/**
 * Send the notifications that follow a transition. Runs after the RPC has
 * committed, so a notification never announces a change that did not happen.
 * `action` is the name passed to transition_request.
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
): Promise<void> {
  const { notify, notifyRunsReady, employeeUserId, hrEscalationUserIds } =
    await import("@/lib/notify.server");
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
    await notify(db, [
      toOwner(
        "request_rejected",
        options.forced
          ? `Your ${noun} for ${request.date} was rejected by HR Admin: ${options.comment}`
          : `Your ${noun} for ${request.date} was rejected: ${options.comment}`,
      ),
    ]);
    await notifyRunsReady(db, request);
    return;
  }

  if (result.status === "approved") {
    const message = options.forced
      ? `Your ${noun} for ${request.date} was approved by HR Admin.`
      : action === "timeout"
        ? `Your ${noun} for ${request.date} was auto-approved.`
        : `Your ${noun} for ${request.date} was approved.`;
    await notify(db, [toOwner("request_approved", message)]);
    await notifyRunsReady(db, request);
    return;
  }

  if (result.status === "withdrawn") {
    await notifyRunsReady(db, request);
    return;
  }

  // Still pending. Only a stage decision or a timeout moves it on.
  if (result.stage_order_completed === null) return;

  const completed = stages.find(
    (s) => s.stage_order === result.stage_order_completed,
  );
  if (action === "timeout" && completed) {
    // A timed-out HR stage goes to every HR and Admin user except the requester
    // (spec §5.1, ISS-15). Other stages tell the people who could have acted.
    const skippedApprovers =
      completed.approver_role === "hr_admin"
        ? await hrEscalationUserIds(db, request.employee_id)
        : await activeApproverUserIds(db, completed, request.employee_id);
    await notify(
      db,
      skippedApprovers.map((uid) => ({
        userId: uid,
        type: "approval_escalated",
        ...entity,
        message: `A ${noun} for ${request.date} was auto-approved past your stage after ${completed.timeout_days} day(s).`,
      })),
    );
  }

  await notify(db, [
    toOwner(
      "request_stage",
      action === "timeout"
        ? `Your ${noun} for ${request.date} moved on to the next approver.`
        : `Your ${noun} for ${request.date} passed step ${result.stage_order_completed} and is now with the next approver.`,
    ),
  ]);

  if (result.needs_review) {
    // The HR stage has nobody to act on it. HR / Admin must look at it (L5),
    // never the requester; Admin users receive it even when the requester is
    // the only HR user (spec §5.1, ISS-15).
    const reviewerIds = await hrEscalationUserIds(db, request.employee_id);
    await notify(
      db,
      reviewerIds.map((uid) => ({
        userId: uid,
        type: "approval_waiting",
        ...entity,
        message: `A ${noun} for ${request.date} needs HR / Admin review: no eligible approver is available for its HR step.`,
      })),
    );
    return;
  }

  const next = stages.find((s) => s.stage_order === result.next_stage_order);
  if (next) {
    const nextApprovers = await activeApproverUserIds(
      db,
      next,
      request.employee_id,
    );
    await notify(
      db,
      nextApprovers.map((uid) => ({
        userId: uid,
        type: "approval_waiting",
        ...entity,
        message: `A ${noun} for ${request.date} is waiting for your decision.`,
      })),
    );
  }
}

/**
 * A pending request sitting on an HR stage that nobody but the requester could
 * act on cannot move: transition_request leaves it where it is (0077, F92), even
 * after the stage times out. Record a needs_review event and tell every HR and
 * Admin user except the requester, once per stage (spec §5.1, ISS-15). Returns
 * true when it escalated.
 */
export async function escalateStuckHrStage(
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

  const { data: existing } = await db
    .from("leave_request_events")
    .select("id")
    .eq("request_id", request.id)
    .eq("action", "needs_review")
    .eq("stage_order", stage.stage_order)
    .limit(1);
  if (existing && existing.length > 0) return false;

  await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: stage.stage_order,
    action: "needs_review",
    actor_role: "hr_admin",
    comment: "No eligible HR / Admin approver is available for this step.",
  });

  const { notify, hrEscalationUserIds } = await import("@/lib/notify.server");
  const noun =
    request.request_kind === "regularization"
      ? "attendance correction"
      : "leave request";
  const reviewerIds = await hrEscalationUserIds(db, request.employee_id);
  await notify(
    db,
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
 * Auto-advance stages past their timeout. Each step is one call to
 * transition_request, which only moves a stage that is overdue, has a timeout
 * and is not the final stage (L6). A request stuck on an HR stage with no
 * eligible approver is escalated once instead of being passed over silently.
 * Returns how many steps and escalations were taken.
 */
export async function sweepApprovalTimeouts(db: Db): Promise<number> {
  const { notify, hrEscalationUserIds } = await import("@/lib/notify.server");

  const { data: pending } = await db
    .from("leave_requests")
    .select(
      "id, employee_id, date, code_id, chain_id, current_stage, stage_entered_at",
    )
    .eq("status", "pending");

  let advanced = 0;
  for (const request of pending ?? []) {
    if (!request.chain_id) {
      const { data: existingEvents } = await db
        .from("leave_request_events")
        .select("id")
        .eq("request_id", request.id)
        .eq("action", "escalated_to_admin")
        .limit(1);

      if (!existingEvents || existingEvents.length === 0) {
        await db.from("leave_request_events").insert({
          request_id: request.id,
          stage_order: null,
          action: "escalated_to_admin",
          actor_role: "hr_admin",
          comment:
            "Request has no approval route configured; escalated to HR / Admin for decision.",
        });

        // HR and Admin users, never the requester (spec §5.1, ISS-15).
        const hrUserIds = await hrEscalationUserIds(
          db,
          request.employee_id as string,
        );
        if (hrUserIds.length > 0) {
          await notify(
            db,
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
    try {
      const stages = await loadStages(db, request.chain_id);
      for (let guard = 0; guard < 20; guard++) {
        const result = await callTransition(db, request.id, "timeout", null);
        if (result.stage_order_completed === null) {
          // Nothing moved. An HR stage only the requester could act on would
          // otherwise sit here unseen (spec §5.1, ISS-15).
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
        await notifyAfterTransition(
          db,
          request as { id: string; employee_id: string; date: string },
          stages,
          "timeout",
          result,
          { forced: false, comment: null },
        );
        if (result.status !== "pending") break;
      }
    } catch (err) {
      console.error(
        `Failed to process timed-out request ${request.id} in sweep:`,
        err,
      );
    }
  }

  return advanced;
}
