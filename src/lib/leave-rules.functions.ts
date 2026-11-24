import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { fields, parseInput } from "@/lib/validation";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

export type LeaveRule = {
  id: string;
  code_id: string;
  team_id: string | null;
  monthly_allowance: number;
  annual_quota: number | null;
  max_carry_forward: number;
  requires_balance_check: boolean;
  policy_warning_threshold: number | null;
  sandwich_rule_enabled: boolean;
  created_at: string;
  updated_at: string;
};

export const listLeaveRules = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // F66: only Settings (HR-only) reads this today; require the same HR
    // check as the neighbouring writes rather than any signed-in user.
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage leave rules.",
    );
    const db = await admin();
    const { data, error } = await db.from("leave_rules").select("*");
    if (error) throw dbError(error, "Could not load leave rules.");
    return (data ?? []).map((r) => ({
      id: r.id,
      code_id: r.code_id,
      team_id: r.team_id,
      monthly_allowance: Number(r.monthly_allowance),
      annual_quota: r.annual_quota !== null ? Number(r.annual_quota) : null,
      max_carry_forward: Number(r.max_carry_forward),
      requires_balance_check: Boolean(r.requires_balance_check),
      policy_warning_threshold:
        r.policy_warning_threshold !== null
          ? Number(r.policy_warning_threshold)
          : null,
      sandwich_rule_enabled: Boolean(r.sandwich_rule_enabled),
      created_at: r.created_at,
      updated_at: r.updated_at,
    })) as LeaveRule[];
  });

export const saveLeaveRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      id?: string;
      code_id: string;
      team_id?: string | null;
      monthly_allowance: number;
      annual_quota?: number | null;
      max_carry_forward: number;
      requires_balance_check?: boolean;
      policy_warning_threshold?: number | null;
      sandwich_rule_enabled?: boolean;
    }) => {
      if (!input?.code_id) throw new Error("Attendance code is required.");
      return {
        id: input.id ? String(input.id) : undefined,
        code_id: String(input.code_id),
        team_id: input.team_id ? String(input.team_id) : null,
        monthly_allowance: Math.max(0, Number(input.monthly_allowance || 0)),
        annual_quota:
          input.annual_quota !== undefined && input.annual_quota !== null
            ? Math.max(0, Number(input.annual_quota))
            : null,
        max_carry_forward: Math.max(0, Number(input.max_carry_forward || 0)),
        requires_balance_check: input.requires_balance_check !== false,
        policy_warning_threshold:
          input.policy_warning_threshold !== undefined &&
          input.policy_warning_threshold !== null
            ? Math.max(0, Number(input.policy_warning_threshold))
            : null,
        sandwich_rule_enabled: Boolean(input.sandwich_rule_enabled),
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage leave rules.",
    );
    const db = await admin();
    const payload = {
      code_id: data.code_id,
      team_id: data.team_id,
      monthly_allowance: data.monthly_allowance,
      annual_quota: data.annual_quota,
      max_carry_forward: data.max_carry_forward,
      requires_balance_check: data.requires_balance_check,
      policy_warning_threshold: data.policy_warning_threshold,
      sandwich_rule_enabled: data.sandwich_rule_enabled,
      updated_at: new Date().toISOString(),
    };
    if (data.id) {
      const { error } = await db
        .from("leave_rules")
        .update(payload)
        .eq("id", data.id);
      if (error) throw dbError(error, "Could not update leave rules.");
    } else {
      const { error } = await db.from("leave_rules").insert(payload);
      if (error) throw dbError(error, "Could not save leave rules.");
    }
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "leave_rule_saved",
      entityType: "leave_rules",
      entityId: data.id ?? null,
      metadata: { ...payload },
    });
    return { ok: true as const };
  });

export const deleteLeaveRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(z.object({ id: fields.id("Leave rule ID") })))
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "policies.manage",
      "Only HR / Admin can manage leave rules.",
    );
    const db = await admin();
    const { error } = await db.from("leave_rules").delete().eq("id", data.id);
    if (error) throw dbError(error, "Could not delete leave rules.");
    const { recordRoutineAudit } = await import("@/lib/audit-events.server");
    await recordRoutineAudit(db, {
      actorUserId: context.userId,
      action: "leave_rule_deleted",
      entityType: "leave_rules",
      entityId: data.id,
    });
    return { ok: true as const };
  });
