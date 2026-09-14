import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  resolveVisibleStatus,
  validateChain,
  type ChainStage,
  type RequestStatus,
} from "@/lib/approval";
import type { Role } from "@/lib/roles";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function loadStages(db: AdminClient, chainId: string): Promise<ChainStage[]> {
  const { data } = await db
    .from("approval_chain_stages")
    .select("id, stage_order, approver_role, timeout_days")
    .eq("chain_id", chainId)
    .order("stage_order");
  return ((data ?? []) as ChainStage[]).slice().sort((a, b) => a.stage_order - b.stage_order);
}

/** Recompute status + visible_status from the full event log and sync the entry. */
async function syncRequest(db: AdminClient, requestId: string, status: RequestStatus) {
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

async function myContext(supabase: any, userId: string) {
  const [{ data: roleRows }, { data: employee }] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase.from("employees").select("id, team_id").eq("user_id", userId).maybeSingle(),
  ]);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  return { roles, employee: employee as { id: string; team_id: string | null } | null };
}

/* ---------------------------------------------------------------- submit */

export const submitLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { date: string; codeId: string; note?: string | null }) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? ""))) throw new Error("Invalid date.");
    if (!input?.codeId) throw new Error("Pick a status code.");
    return {
      date: input.date,
      codeId: String(input.codeId),
      note: input.note ? String(input.note).slice(0, 200) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();

    const { data: code } = await db
      .from("attendance_codes")
      .select("id, requires_approval, archived")
      .eq("id", data.codeId)
      .maybeSingle();
    if (!code || code.archived) throw new Error("That status code isn't available.");
    if (!code.requires_approval) throw new Error("That status code doesn't need approval.");

    const { data: chain } = await db
      .from("approval_chains")
      .select("id")
      .eq("code_id", code.id)
      .maybeSingle();
    if (!chain) throw new Error("No approval route is configured for this status yet.");

    const stages = await loadStages(db, chain.id);
    const check = validateChain(stages);
    if (!check.ok) throw new Error(check.message ?? "The approval route is invalid.");

    const { data: active } = await db
      .from("leave_requests")
      .select("id")
      .eq("employee_id", employee.id)
      .eq("date", data.date)
      .in("status", ["pending", "approved"])
      .maybeSingle();
    if (active) throw new Error("There is already a request for that day.");

    const { data: request, error } = await db
      .from("leave_requests")
      .insert({
        employee_id: employee.id,
        code_id: code.id,
        date: data.date,
        note: data.note,
        chain_id: chain.id,
        current_stage: stages[0]!.stage_order,
        status: "pending",
        visible_status: "applied",
        stage_entered_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    await db.from("leave_request_events").insert({
      request_id: request.id,
      stage_order: null,
      action: "submitted",
      actor_employee_id: employee.id,
      comment: data.note,
    });

    await db.from("attendance_entries").upsert(
      {
        employee_id: employee.id,
        date: data.date,
        code_id: code.id,
        note: data.note,
        approval_state: "applied",
        leave_request_id: request.id,
      },
      { onConflict: "employee_id,date" },
    );

    const { notify, stageApproverUserIds } = await import("@/lib/notify.server");
    const { data: self } = await db
      .from("employees")
      .select("name")
      .eq("id", employee.id)
      .maybeSingle();
    const approvers = await stageApproverUserIds(db, stages[0]!, employee.id);
    await notify(
      db,
      approvers.map((userId) => ({
        userId,
        type: "approval_waiting",
        entityType: "leave_request",
        entityId: request.id as string,
        message: `${self?.name ?? "An employee"} applied for leave on ${data.date} — waiting for your decision.`,
      })),
    );

    return { ok: true as const, requestId: request.id };
  });


/* ---------------------------------------------------------------- decide */

async function canActOnStage(
  db: AdminClient,
  stage: ChainStage,
  approver: { id: string; roles: Role[] },
  targetEmployeeId: string,
): Promise<boolean> {
  if (!approver.roles.includes(stage.approver_role)) return false;
  if (stage.approver_role === "hr_admin") return true;

  const { data: target } = await db
    .from("employees")
    .select("team_id")
    .eq("id", targetEmployeeId)
    .maybeSingle();
  if (!target?.team_id) return false;

  if (stage.approver_role === "team_lead") {
    const { data: team } = await db
      .from("teams")
      .select("id")
      .eq("id", target.team_id)
      .eq("lead_employee_id", approver.id)
      .maybeSingle();
    return !!team;
  }

  const { data: link } = await db
    .from("manager_teams")
    .select("id")
    .eq("team_id", target.team_id)
    .eq("manager_employee_id", approver.id)
    .maybeSingle();
  return !!link;
}

export const decideLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string; action: "approve" | "reject"; comment?: string | null }) => {
    if (!input?.requestId) throw new Error("Missing request.");
    if (input.action !== "approve" && input.action !== "reject") throw new Error("Invalid action.");
    return {
      requestId: String(input.requestId),
      action: input.action,
      comment: input.comment ? String(input.comment).slice(0, 300) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { roles, employee } = await myContext(supabase, userId);
    if (!employee) throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const { data: request } = await db
      .from("leave_requests")
      .select("id, employee_id, date, chain_id, current_stage, status")
      .eq("id", data.requestId)
      .maybeSingle();
    if (!request) throw new Error("Request not found.");
    if (request.status !== "pending") throw new Error("This request is already resolved.");
    if (!request.chain_id) throw new Error("This request has no approval route.");

    const stages = await loadStages(db, request.chain_id);
    const stage = stages.find((s) => s.stage_order === request.current_stage);
    if (!stage) throw new Error("This request's approval stage no longer exists.");

    const allowed = await canActOnStage(db, stage, { id: employee.id, roles }, request.employee_id);
    if (!allowed) throw new Error("You can't act on this stage.");

    await db.from("leave_request_events").insert({
      request_id: request.id,
      stage_order: stage.stage_order,
      action: data.action === "approve" ? "approved" : "rejected",
      actor_employee_id: employee.id,
      actor_role: stage.approver_role,
      comment: data.comment,
    });

    const { notify, notifyRunsReady, stageApproverUserIds, employeeUserId } = await import(
      "@/lib/notify.server"
    );
    const ownerUserId = await employeeUserId(db, request.employee_id);

    if (data.action === "reject") {
      const visible = await syncRequest(db, request.id, "rejected");
      await notify(db, [
        {
          userId: ownerUserId,
          type: "request_rejected",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `Your leave request for ${request.date} was rejected.`,
        },
      ]);
      await notifyRunsReady(db, request as { employee_id: string; date: string });
      return { ok: true as const, visible_status: visible };
    }

    const next = stages.find((s) => s.stage_order > stage.stage_order);
    if (next) {
      await db
        .from("leave_requests")
        .update({ current_stage: next.stage_order, stage_entered_at: new Date().toISOString() })
        .eq("id", request.id);
      const visible = await syncRequest(db, request.id, "pending");
      await notify(db, [
        {
          userId: ownerUserId,
          type: "request_stage",
          entityType: "leave_request",
          entityId: request.id as string,
          message: `Your leave request for ${request.date} passed stage ${stage.stage_order} and is now with the next approver.`,
        },
      ]);
      const nextApprovers = await stageApproverUserIds(db, next, request.employee_id);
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
      return { ok: true as const, visible_status: visible };
    }

    const visible = await syncRequest(db, request.id, "approved");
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
    return { ok: true as const, visible_status: visible };

  });

/* -------------------------------------------------------------- withdraw */

export const withdrawLeaveRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { requestId: string }) => {
    if (!input?.requestId) throw new Error("Missing request.");
    return { requestId: String(input.requestId) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) throw new Error("Your account isn't linked to an employee record.");

    const db = await admin();
    const { data: request } = await db
      .from("leave_requests")
      .select("id, employee_id, date, status")
      .eq("id", data.requestId)
      .maybeSingle();
    if (!request || request.employee_id !== employee.id) throw new Error("Request not found.");
    if (request.status !== "pending") throw new Error("Only a request in progress can be withdrawn.");

    await db.from("leave_request_events").insert({
      request_id: request.id,
      action: "withdrawn",
      actor_employee_id: employee.id,
    });
    await syncRequest(db, request.id, "withdrawn");
    const { notifyRunsReady } = await import("@/lib/notify.server");
    await notifyRunsReady(db, request as { employee_id: string; date: string });
    return { ok: true as const };

  });

/* --------------------------------------------------------------- timeout */

/**
 * Auto-advance stages past their timeout. An auto-approval only makes the
 * entry "approved" when the timed-out stage was a manager / HR stage.
 */
export const runApprovalTimeouts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const db = await admin();
    const { data: pending } = await db
      .from("leave_requests")
      .select("id, employee_id, date, chain_id, current_stage, stage_entered_at")
      .eq("status", "pending");

    let advanced = 0;
    for (const request of pending ?? []) {
      if (!request.chain_id) continue;
      const stages = await loadStages(db, request.chain_id);
      let stage = stages.find((s) => s.stage_order === request.current_stage);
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

        await db.from("leave_request_events").insert({
          request_id: request.id,
          stage_order: stage.stage_order,
          action: "auto_approved",
          actor_role: stage.approver_role,
          comment: `No decision within ${stage.timeout_days} day(s).`,
        });
        advanced += 1;

        const { notify, notifyRunsReady, stageApproverUserIds, employeeUserId } = await import(
          "@/lib/notify.server"
        );
        const skipped = await stageApproverUserIds(db, stage, request.employee_id);
        await notify(
          db,
          skipped.map((uid) => ({
            userId: uid,
            type: "approval_escalated",
            entityType: "leave_request",
            entityId: request.id as string,
            message: `A leave request for ${request.date} was auto-approved past your stage after ${stage!.timeout_days} day(s).`,
          })),
        );
        const ownerUserId = await employeeUserId(db, request.employee_id);

        const next: ChainStage | undefined = stages.find((s) => s.stage_order > stage!.stage_order);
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
        const nextApprovers = await stageApproverUserIds(db, next, request.employee_id);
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



    return { ok: true as const, advanced };
  });
