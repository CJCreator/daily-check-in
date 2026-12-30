/**
 * F49: Server-side validation and audit trail for approval chains configuration.
 *
 * Prevents:
 * 1. Wipe-and-replace of chain stages that could leave chains empty on failure or orphan in-flight requests.
 * 2. Unaudited writes to approval chains from client browsers.
 * 3. Editing chains in ways that invalidate active requests without impact preview.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Role } from "@/lib/roles";
import { validateChain } from "@/lib/approval";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";
import { fields, parseInput } from "@/lib/validation";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

export const previewChainImpact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { codeId: string; teamId?: string | null }) => {
    if (!input?.codeId) throw new Error("Missing attendance code.");
    return {
      codeId: String(input.codeId),
      teamId: input.teamId ? String(input.teamId) : null,
    };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage approval chains.",
    );
    const db = await admin();

    let query = db
      .from("leave_requests")
      .select(
        "id, employee_id, date, current_stage, status, employees!inner(team_id)",
      )
      .eq("code_id", data.codeId)
      .eq("status", "pending");

    if (data.teamId) {
      query = query.eq("employees.team_id", data.teamId);
    }

    const { data: pendingRequests, error } = await query;
    if (error) throw dbError(error, "Could not load leave requests.");

    const requests = (pendingRequests ?? []).map(
      (r: {
        id: string;
        employee_id: string;
        date: string;
        current_stage: number | null;
      }) => ({
        id: r.id,
        employeeId: r.employee_id,
        date: r.date,
        currentStage: r.current_stage ?? 1,
      }),
    );

    return {
      pendingCount: requests.length,
      requests,
    };
  });

export type ApprovalChainInput = {
  codeId: string;
  teamId?: string | null;
  chainId?: string | null;
  stages: { approver_role: Role; timeout_days: number | null }[];
};

const timeoutDays = z
  .number({ invalid_type_error: "Timeout must be a whole number of days." })
  .int("Timeout must be a whole number of days.")
  .min(0, "Timeout must be a whole number of days.")
  .nullable();

export function parseApprovalChainInput(input: ApprovalChainInput) {
  if (!input?.codeId) throw new Error("Missing attendance code.");
  if (!Array.isArray(input.stages) || input.stages.length === 0) {
    throw new Error("At least one approval stage is required.");
  }
  return {
    codeId: String(input.codeId),
    teamId: input.teamId ? String(input.teamId) : null,
    chainId: input.chainId ? String(input.chainId) : null,
    stages: input.stages.map((s) => ({
      approver_role: parseInput(fields.role())(s.approver_role),
      timeout_days: parseInput(timeoutDays)(s.timeout_days),
    })),
  };
}

export const saveApprovalChain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: ApprovalChainInput) => parseApprovalChainInput(input))
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage approval chains.",
    );
    const db = await admin();
    const userId = context.userId;

    const stagesWithOrder = data.stages.map((s, idx) => ({
      stage_order: idx + 1,
      approver_role: s.approver_role,
      timeout_days: s.timeout_days,
    }));
    const validation = validateChain(stagesWithOrder);
    if (!validation.ok) {
      throw new Error(validation.message ?? "Invalid approval chain stages.");
    }

    // Determine or create chain
    let chainId = data.chainId;
    if (!chainId) {
      // Check if chain already exists for this (code_id, team_id)
      let query = db
        .from("approval_chains")
        .select("id")
        .eq("code_id", data.codeId);
      if (data.teamId) {
        query = query.eq("team_id", data.teamId);
      } else {
        query = query.is("team_id", null);
      }

      const { data: existingChain, error: existingChainErr } =
        await query.maybeSingle();
      if (existingChainErr)
        throw dbError(existingChainErr, "Could not load approval chains.");
      if (existingChain) {
        chainId = existingChain.id;
      } else {
        const { data: createdChain, error: createErr } = await db
          .from("approval_chains")
          .insert({
            code_id: data.codeId,
            team_id: data.teamId,
          })
          .select("id")
          .single();
        if (createErr || !createdChain) {
          throw new Error(
            createErr?.message || "Failed to create approval chain.",
          );
        }
        chainId = createdChain.id;
      }
    }

    // F49: Check pending requests linked to this chain to avoid orphaning requests
    const { data: pendingRequests, error: reqErr } = await db
      .from("leave_requests")
      .select("id, current_stage")
      .eq("chain_id", chainId)
      .eq("status", "pending");

    if (reqErr) throw dbError(reqErr, "Could not load leave requests.");

    const maxStageInUse = Math.max(
      0,
      ...(pendingRequests ?? []).map((r) => r.current_stage ?? 1),
    );

    if (maxStageInUse > data.stages.length) {
      throw new Error(
        `Cannot reduce route to ${data.stages.length} stage(s): there are active pending requests currently at stage ${maxStageInUse}. Resolve or approve them first.`,
      );
    }

    // F49: Keep stage IDs stable across saves instead of delete-all-then-insert
    const { data: existingStages, error: fetchErr } = await db
      .from("approval_chain_stages")
      .select("id, stage_order")
      .eq("chain_id", chainId)
      .order("stage_order", { ascending: true });

    if (fetchErr)
      throw dbError(fetchErr, "Could not load approval chain stages.");

    const existingList = existingStages ?? [];

    // Insert new stages first. The last stage must stay timeout-free at every
    // step (migration 0077), and a longer chain is only valid once its new
    // last stage is in place.
    if (data.stages.length > existingList.length) {
      const newRows = data.stages.slice(existingList.length).map((s, idx) => ({
        chain_id: chainId!,
        stage_order: existingList.length + idx + 1,
        approver_role: s.approver_role,
        timeout_days: s.timeout_days,
      }));
      const { error: insErr } = await db
        .from("approval_chain_stages")
        .insert(newRows);
      if (insErr)
        throw dbError(insErr, "Could not save approval chain stages.");
    }

    // Update matching existing stages
    for (
      let i = 0;
      i < Math.min(existingList.length, data.stages.length);
      i++
    ) {
      const stage = data.stages[i];
      const existing = existingList[i];
      if (!stage || !existing) continue;
      const { error: updErr } = await db
        .from("approval_chain_stages")
        .update({
          stage_order: i + 1,
          approver_role: stage.approver_role,
          timeout_days: stage.timeout_days,
        })
        .eq("id", existing.id);
      if (updErr)
        throw dbError(updErr, "Could not update approval chain stages.");
    }

    // Delete excess stages if the new chain is shorter
    if (existingList.length > data.stages.length) {
      const excessIds = existingList.slice(data.stages.length).map((s) => s.id);
      const { error: delErr } = await db
        .from("approval_chain_stages")
        .delete()
        .in("id", excessIds);
      if (delErr)
        throw dbError(delErr, "Could not delete approval chain stages.");
    }

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "save_approval_chain",
      entityType: "approval_chains",
      entityId: chainId,
      metadata: {
        chainId,
        codeId: data.codeId,
        teamId: data.teamId,
        stageCount: data.stages.length,
        stages: data.stages,
      },
    });

    return { ok: true as const, chainId };
  });

export const deleteApprovalChain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { chainId: string }) => {
    if (!input?.chainId) throw new Error("Missing chain ID.");
    return { chainId: String(input.chainId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage approval chains.",
    );
    const db = await admin();
    const userId = context.userId;

    // Check for pending requests on this chain
    const { count: pendingCount, error: pendingError } = await db
      .from("leave_requests")
      .select("id", { count: "exact", head: true })
      .eq("chain_id", data.chainId)
      .eq("status", "pending");

    if (pendingError)
      throw dbError(pendingError, "Could not check the pending requests.");

    if ((pendingCount ?? 0) > 0) {
      throw new Error(
        `Cannot delete this approval chain because ${pendingCount} pending request(s) are actively progressing through it.`,
      );
    }

    // Delete stages then chain
    const { error: stagesError } = await db
      .from("approval_chain_stages")
      .delete()
      .eq("chain_id", data.chainId);

    if (stagesError)
      throw dbError(stagesError, "Could not delete approval chains.");

    const { error: delError } = await db
      .from("approval_chains")
      .delete()
      .eq("id", data.chainId);

    if (delError) throw dbError(delError, "Could not delete approval chains.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "delete_approval_chain",
      entityType: "approval_chains",
      entityId: data.chainId,
      metadata: { chainId: data.chainId },
    });

    return { ok: true as const };
  });
