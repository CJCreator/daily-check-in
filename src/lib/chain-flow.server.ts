/**
 * Server-side movement of a leave request through its approval chain.
 * One place decides which stage is actionable, which stages get skipped for
 * lack of an active approver, and how timed-out stages auto-advance.
 */

import { resolveVisibleStatus, type ChainStage, type RequestStatus } from "@/lib/approval";
import type { Role } from "@/lib/roles";

type Db = any;

export async function loadStages(db: Db, chainId: string): Promise<ChainStage[]> {
  const { data } = await db
    .from("approval_chain_stages")
    .select("id, stage_order, approver_role, timeout_days")
    .eq("chain_id", chainId)
    .order("stage_order");
  return ((data ?? []) as ChainStage[]).slice().sort((a, b) => a.stage_order - b.stage_order);
}

/** Recompute status + visible_status from the full event log and sync the entry. */
export async function syncRequest(db: Db, requestId: string, status: RequestStatus) {
  const { data: events } = await db
    .from("leave_request_events")
    .select("action, actor_role")
    .eq("request_id", requestId);
  const visible = resolveVisibleStatus(
    status,
    (events ?? []) as { action: string; actor_role: Role | null }[],
  );
  await db.from("leave_requests").update({ visible_status: visible, status }).eq("id", requestId);
  await db
    .from("attendance_entries")
    .update({ approval_state: visible })
    .eq("leave_request_id", requestId);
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
 * the request. HR / Admin stages are never skipped — they are the safety net.
 */
export async function findActionableStage(
  db: Db,
  stages: ChainStage[],
  fromOrder: number,
  targetEmployeeId: string,
): Promise<{ stage: ChainStage | null; skipped: ChainStage[] }> {
  const skipped: ChainStage[] = [];
  for (const stage of stages) {
    if (stage.stage_order < fromOrder) continue;
    if (stage.approver_role === "hr_admin") return { stage, skipped };
    const approvers = await activeApproverUserIds(db, stage, targetEmployeeId);
    if (approvers.length > 0) return { stage, skipped };
    skipped.push(stage);
  }
  return { stage: null, skipped };
}

/** Log skipped stages as approvals so the audit trail and status stay coherent. */
export async function recordSkips(db: Db, requestId: string, skipped: ChainStage[]) {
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
 * Auto-advance stages past their timeout. An auto-approval only makes the
 * entry "approved" when the timed-out stage was a manager / HR stage.
 */
export async function sweepApprovalTimeouts(db: Db): Promise<number> {
  const { notify, notifyRunsReady, employeeUserId } = await import("@/lib/notify.server");

  const { data: pending } = await db
    .from("leave_requests")
    .select("id, employee_id, date, chain_id, current_stage, stage_entered_at")
    .eq("status", "pending");

  let advanced = 0;
  for (const request of pending ?? []) {
    if (!request.chain_id) continue;
    const stages = await loadStages(db, request.chain_id);
    let stage: ChainStage | undefined = stages.find(
      (s) => s.stage_order === request.current_stage,
    );
    let enteredAt = new Date(request.stage_entered_at).getTime();
    let guard = 0;

    while (stage && stage.timeout_days !== null && guard++ < 20) {
      const due = enteredAt + stage.timeout_days * 86_400_000;
      if (due > Date.now()) break;

      // Claim the stage first so two concurrent sweeps can't both record it.
      const claim = await db
        .from("leave_requests")
        .update({ stage_entered_at: new Date().toISOString() })
        .eq("id", request.id)
        .eq("status", "pending")
        .eq("current_stage", stage.stage_order)
        .lte("stage_entered_at", new Date(due).toISOString())
        .select("id");
      if (!claim.data || claim.data.length === 0) break;

      const current: ChainStage = stage;
      await db.from("leave_request_events").insert({
        request_id: request.id,
        stage_order: current.stage_order,
        action: "auto_approved",
        actor_role: current.approver_role,
        comment: `No decision within ${current.timeout_days} day(s).`,
      });
      advanced += 1;

      const skippedApprovers = await activeApproverUserIds(db, current, request.employee_id);
      await notify(
        db,
        skippedApprovers.map((uid) => ({
          userId: uid,
          type: "approval_escalated",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `A leave request for ${request.date} was auto-approved past your stage after ${current.timeout_days} day(s).`,
        })),
      );
      const ownerUserId = await employeeUserId(db, request.employee_id);

      const { stage: next, skipped } = await findActionableStage(
        db,
        stages,
        current.stage_order + 1,
        request.employee_id,
      );
      await recordSkips(db, request.id, skipped);

      if (!next) {
        await syncRequest(db, request.id, "approved");
        await notify(db, [
          {
            userId: ownerUserId,
            type: "request_approved",
            entityType: "leave_request",
            entityId: request.id as string,
            message: `Your leave request for ${request.date} was auto-approved.`,
          },
        ]);
        await notifyRunsReady(db, request as { employee_id: string; date: string });
        stage = undefined;
        break;
      }

      const now = new Date().toISOString();
      await db
        .from("leave_requests")
        .update({ current_stage: next.stage_order, stage_entered_at: now })
        .eq("id", request.id);
      await syncRequest(db, request.id, "pending");
      await notify(db, [
        {
          userId: ownerUserId,
          type: "request_stage",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `Your leave request for ${request.date} moved on to the next approver.`,
        },
      ]);
      const nextApprovers = await activeApproverUserIds(db, next, request.employee_id);
      await notify(
        db,
        nextApprovers.map((uid) => ({
          userId: uid,
          type: "approval_waiting",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `A leave request for ${request.date} is waiting for your decision.`,
        })),
      );
      stage = next;
      enteredAt = Date.now();
    }
  }

  return advanced;
}
