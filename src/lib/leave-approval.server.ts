/**
 * Leave Approval — the one module that owns what happens when someone decides
 * a leave request. Callers hand it a command and an actor; it loads the chain,
 * checks authority, moves the step or resolves the request, consumes balance
 * and notifies the people affected.
 */

import {
  SKIP_OVERRIDE_APPROVE,
  SKIP_OVERRIDE_REJECT,
  type ChainStage,
} from "@/lib/approval";
import { canEmployeeActOnStage } from "@/lib/approval-authority.server";
import type { Role } from "@/lib/roles";
import { holdsAtLeast } from "@/lib/permissions";

type Db = any;
type FlowFns = any;

export type LeaveDecisionCommand = {
  requestId: string;
  action: "approve" | "reject";
  comment: string | null;
};

export type LeaveDecisionActor = {
  employeeId: string;
  name?: string | null;
  roles: Role[];
};

export type LeaveDecisionResult = {
  ok: true;
  visible_status: string;
};

export type LeaveDecisionBatch = {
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
  if (roles.includes("hr_admin")) return "hr_admin";
  if (roles.includes("manager")) return "manager";
  if (roles.includes("team_lead")) return "team_lead";
  return fallbackRole;
}

async function resolveCodeWeight(db: Db, codeId: string): Promise<number> {
  const { data: codeRow } = await db
    .from("attendance_codes")
    .select("short_code")
    .eq("id", codeId)
    .maybeSingle();
  const { weightOf } = await import("@/lib/attendance");
  return weightOf(codeRow?.short_code ?? "");
}

export async function restoreApprovedLeaveBalance(
  db: Db,
  request: { employee_id: string; date: string; code_id: string },
): Promise<void> {
  const year = parseInt(request.date.slice(0, 4), 10);
  const weight = await resolveCodeWeight(db, request.code_id);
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

async function consumeBalance(
  db: Db,
  request: { employee_id: string; date: string; code_id: string },
): Promise<void> {
  const year = parseInt(request.date.slice(0, 4), 10);
  const weight = await resolveCodeWeight(db, request.code_id);
  const { recordLeaveConsumption } = await import("@/lib/leave-balance.server");
  await recordLeaveConsumption(
    db,
    request.employee_id,
    year,
    weight,
    request.code_id,
  );
}

export async function decide(
  db: Db,
  flowFns: FlowFns,
  command: LeaveDecisionCommand,
  actor: LeaveDecisionActor,
): Promise<LeaveDecisionResult> {
  const { requestId, action, comment } = command;
  assertRejectionReason(action, comment);

  const {
    loadStages,
    findActionableStage,
    recordSkips,
    syncRequest,
    activeApproverUserIds,
  } = flowFns;

  const { data: request } = await db
    .from("leave_requests")
    .select("id, employee_id, date, code_id, chain_id, current_stage, status")
    .eq("id", requestId)
    .maybeSingle();
  if (!request) throw new Error("Request not found.");
  if (request.status !== "pending")
    throw new Error("This request is already resolved.");

  // A person can never approve or reject their own request.
  if (actor.employeeId === request.employee_id) {
    throw new Error("You cannot approve or reject your own request.");
  }

  let stages: ChainStage[] = [];
  let stage: ChainStage | undefined;
  if (request.chain_id) {
    stages = await loadStages(db, request.chain_id);
    stage = stages.find((s) => s.stage_order === request.current_stage);
  }

  if (!stage) {
    if (holdsAtLeast(actor.roles, "request.approve", "org")) {
      const targetStatus = action === "approve" ? "approved" : "rejected";
      const { data: casUpdate, error: casErr } = await db
        .from("leave_requests")
        .update({ status: targetStatus })
        .eq("id", request.id)
        .eq("status", "pending")
        .select("id");
      if (casErr) throw casErr;
      if (!casUpdate || casUpdate.length === 0) {
        throw new Error(
          "Concurrent modification: this request was already decided by another user.",
        );
      }

      await db.from("leave_request_events").insert({
        request_id: request.id,
        stage_order: null,
        action: action === "approve" ? "approved" : "rejected",
        actor_employee_id: actor.employeeId,
        actor_role: "hr_admin",
        comment: comment || "Force-resolved by HR Admin",
      });

      const { notify, notifyRunsReady, employeeUserId } =
        await import("@/lib/notify.server");
      const ownerUserId = await employeeUserId(db, request.employee_id);

      if (action === "reject") {
        const visible = await syncRequest(db, request.id, "rejected");
        await notify(db, [
          {
            userId: ownerUserId,
            type: "request_rejected",
            entityType: "leave_request",
            entityId: request.id as string,
            message: `Your leave request for ${request.date} was rejected by HR Admin: ${comment}`,
          },
        ]);
        await notifyRunsReady(
          db,
          request as { employee_id: string; date: string },
        );
        return { ok: true, visible_status: visible };
      }

      const visible = await syncRequest(db, request.id, "approved");
      await consumeBalance(db, request);
      await notify(db, [
        {
          userId: ownerUserId,
          type: "request_approved",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `Your leave request for ${request.date} was approved by HR Admin.`,
        },
      ]);
      await notifyRunsReady(
        db,
        request as { employee_id: string; date: string },
      );
      return { ok: true, visible_status: visible };
    }
    if (!request.chain_id)
      throw new Error("This request has no approval chain.");
    throw new Error("This request's approval step no longer exists.");
  }

  const allowed = await canEmployeeActOnStage(
    db,
    stage,
    { employeeId: actor.employeeId, roles: actor.roles },
    request.employee_id,
  );
  if (!allowed) throw new Error("You can't act on this step.");

  const actualActorRole = resolveActorRole(actor.roles, stage.approver_role);

  const { notify, notifyRunsReady, employeeUserId } =
    await import("@/lib/notify.server");
  const ownerUserId = await employeeUserId(db, request.employee_id);

  if (action === "reject") {
    const { data: casUpdate, error: casErr } = await db
      .from("leave_requests")
      .update({ status: "rejected" })
      .eq("id", request.id)
      .eq("status", "pending")
      .eq("current_stage", request.current_stage)
      .select("id");
    if (casErr) throw casErr;
    if (!casUpdate || casUpdate.length === 0) {
      throw new Error(
        "Concurrent modification: this request was already decided or advanced by another user.",
      );
    }

    await db.from("leave_request_events").insert({
      request_id: request.id,
      stage_order: stage.stage_order,
      action: "rejected",
      actor_employee_id: actor.employeeId,
      actor_role: actualActorRole,
      comment,
    });

    const visible = await syncRequest(db, request.id, "rejected");
    await notify(db, [
      {
        userId: ownerUserId,
        type: "request_rejected",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `Your leave request for ${request.date} was rejected: ${comment}`,
      },
    ]);
    await notifyRunsReady(db, request as { employee_id: string; date: string });
    return { ok: true, visible_status: visible };
  }

  const { stage: next, skipped } = await findActionableStage(
    db,
    stages,
    stage.stage_order + 1,
    request.employee_id,
  );
  await recordSkips(db, request.id, skipped);

  if (next) {
    const { data: casUpdate, error: casErr } = await db
      .from("leave_requests")
      .update({
        current_stage: next.stage_order,
        stage_entered_at: new Date().toISOString(),
      })
      .eq("id", request.id)
      .eq("status", "pending")
      .eq("current_stage", request.current_stage)
      .select("id");
    if (casErr) throw casErr;
    if (!casUpdate || casUpdate.length === 0) {
      throw new Error(
        "Concurrent modification: this request was already decided or advanced by another user.",
      );
    }

    await db.from("leave_request_events").insert({
      request_id: request.id,
      stage_order: stage.stage_order,
      action: "approved",
      actor_employee_id: actor.employeeId,
      actor_role: actualActorRole,
      comment,
    });

    const visible = await syncRequest(db, request.id, "pending");
    await notify(db, [
      {
        userId: ownerUserId,
        type: "request_stage",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `Your leave request for ${request.date} passed step ${stage.stage_order} and is now with the next approver.`,
      },
    ]);
    const nextApprovers = await activeApproverUserIds(
      db,
      next,
      request.employee_id,
    );
    await notify(
      db,
      nextApprovers.map((uid: string) => ({
        userId: uid,
        type: "approval_waiting",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `A leave request for ${request.date} is waiting for your decision.`,
      })),
    );
    return { ok: true, visible_status: visible };
  }

  const { data: casUpdate, error: casErr } = await db
    .from("leave_requests")
    .update({ status: "approved" })
    .eq("id", request.id)
    .eq("status", "pending")
    .eq("current_stage", request.current_stage)
    .select("id");
  if (casErr) throw casErr;
  if (!casUpdate || casUpdate.length === 0) {
    throw new Error(
      "Concurrent modification: this request was already decided or advanced by another user.",
    );
  }

  await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: stage.stage_order,
    action: "approved",
    actor_employee_id: actor.employeeId,
    actor_role: actualActorRole,
    comment,
  });

  const visible = await syncRequest(db, request.id, "approved");
  await consumeBalance(db, request);
  await notify(db, [
    {
      userId: ownerUserId,
      type: "request_approved",
      entityType: "leave_request",
      entityId: request.id as string,
      message: `Your leave request for ${request.date} was approved.`,
    },
  ]);
  await notifyRunsReady(db, request as { employee_id: string; date: string });
  return { ok: true, visible_status: visible };
}

export async function decideBatch(
  db: Db,
  flowFns: FlowFns,
  requestIds: string[],
  action: "approve" | "reject",
  comment: string | null,
  actor: LeaveDecisionActor,
): Promise<LeaveDecisionBatch> {
  const results = await Promise.allSettled(
    requestIds.map((requestId) =>
      decide(db, flowFns, { requestId, action, comment }, actor),
    ),
  );

  const succeeded: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  results.forEach((result, index) => {
    const id = requestIds[index]!;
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

  return { total: requestIds.length, succeeded, failed };
}

export async function withdraw(
  db: Db,
  flowFns: FlowFns,
  command: { requestId: string },
  actor: { employeeId: string },
): Promise<{ ok: true }> {
  const { syncRequest } = flowFns;

  const { data: request } = await db
    .from("leave_requests")
    .select("id, employee_id, date, status, code_id")
    .eq("id", command.requestId)
    .maybeSingle();
  if (!request || request.employee_id !== actor.employeeId)
    throw new Error("Request not found.");
  if (request.status !== "pending" && request.status !== "approved")
    throw new Error("Only a request in progress or approved can be withdrawn.");

  const wasApproved = request.status === "approved";

  const { data: casUpdate, error: casErr } = await db
    .from("leave_requests")
    .update({ status: "withdrawn" })
    .eq("id", request.id)
    .in("status", ["pending", "approved"])
    .select("id");
  if (casErr) throw casErr;
  if (!casUpdate || casUpdate.length === 0) {
    throw new Error(
      "Could not withdraw request: it may have already been updated.",
    );
  }

  await db.from("leave_request_events").insert({
    request_id: request.id,
    action: "withdrawn",
    actor_employee_id: actor.employeeId,
  });
  await syncRequest(db, request.id, "withdrawn");

  if (wasApproved) {
    await restoreApprovedLeaveBalance(db, request);
  }

  const { notifyRunsReady } = await import("@/lib/notify.server");
  await notifyRunsReady(db, request as { employee_id: string; date: string });
  return { ok: true };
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

  const { data: request } = await db
    .from("leave_requests")
    .select("id, employee_id, date, code_id, status")
    .eq("id", requestId)
    .maybeSingle();
  if (!request) throw new Error("Request not found.");
  if (request.status !== "pending")
    throw new Error("This request is already resolved.");

  if (actor.employeeId === request.employee_id) {
    throw new Error("You cannot override your own request.");
  }

  const { data: target } = await db
    .from("employees")
    .select("id, name, team_id, reporting_manager_id, skip_level_manager_id")
    .eq("id", request.employee_id)
    .maybeSingle();
  if (!target || target.skip_level_manager_id !== actor.employeeId) {
    throw new Error("You are not the skip-level manager for this person.");
  }

  let leadEmployeeId: string | null = null;
  if (target.team_id) {
    const { data: team } = await db
      .from("teams")
      .select("lead_employee_id")
      .eq("id", target.team_id)
      .maybeSingle();
    leadEmployeeId = team?.lead_employee_id ?? null;
  }

  const approving = action === "approve";
  const recordedRole = resolveActorRole(actor.roles, "team_lead");
  const targetStatus = approving ? "approved" : "rejected";

  const { data: casUpdate, error: casErr } = await db
    .from("leave_requests")
    .update({ status: targetStatus })
    .eq("id", request.id)
    .eq("status", "pending")
    .select("id");
  if (casErr) throw casErr;
  if (!casUpdate || casUpdate.length === 0) {
    throw new Error(
      "Concurrent modification: this request was already decided or advanced by another user.",
    );
  }

  await db.from("leave_request_events").insert({
    request_id: request.id,
    stage_order: null,
    action: approving ? SKIP_OVERRIDE_APPROVE : SKIP_OVERRIDE_REJECT,
    actor_employee_id: actor.employeeId,
    actor_role: recordedRole,
    comment: comment ?? null,
  });

  await syncRequest(db, request.id, targetStatus);
  if (approving) {
    await consumeBalance(db, request);
  }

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
  await notifyRunsReady(db, request as { employee_id: string; date: string });
}
