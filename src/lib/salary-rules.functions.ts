/**
 * F41: server-side writes for `salary_rules`. Previously the Salary Rules
 * screen wrote directly from the browser (`supabase.from("salary_rules")
 * .update/.insert/.delete`), validated only four fields client-side, and
 * "Add team override" copied every org value into the new team row —
 * contradicting Sparse Rule Inheritance (a team row should start with
 * nulls everywhere so it inherits the org default until HR explicitly
 * overrides a field).
 */
import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { PayDivisorStrategy, PtSlab, WeekOffPattern } from "@/lib/payroll";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

const WEEK_OFF_PATTERNS: WeekOffPattern[] = [
  "five_day",
  "six_day",
  "alternate_saturday",
  "custom",
];

const PAY_DIVISOR_STRATEGIES: PayDivisorStrategy[] = [
  "fixed_standard_days",
  "actual_calendar_days",
  "actual_working_days",
];

/**
 * F41: the single validation path every write (org save, team save, add
 * override) must go through. Every numeric field is range-checked
 * server-side, not just the four the browser previously checked.
 */
export type SalaryRuleWritePayload = {
  standard_days_per_period?: number | null;
  cl_monthly_allowance?: number | null;
  late_arrivals_per_lop?: number | null;
  basic_percentage?: number | null;
  pt_amount?: number | null;
  pt_threshold_gross?: number | null;
  max_cl_carry_forward?: number | null;
  pf_rate_percentage?: number | null;
  pf_wage_ceiling?: number | null;
  esi_rate_percentage?: number | null;
  esi_wage_ceiling?: number | null;
  week_off_pattern?: string | null;
  custom_week_off_days?: number[] | null;
  payroll_cutoff_day?: number | null;
  pay_divisor_strategy?: string | null;
  hra_percentage?: number | null;
  pt_slabs?: PtSlab[] | null;
};

const SALARY_RULE_NUMERIC_KEYS: ReadonlyArray<keyof SalaryRuleWritePayload> = [
  "standard_days_per_period",
  "cl_monthly_allowance",
  "late_arrivals_per_lop",
  "basic_percentage",
  "pt_amount",
  "pt_threshold_gross",
  "max_cl_carry_forward",
  "pf_rate_percentage",
  "pf_wage_ceiling",
  "esi_rate_percentage",
  "esi_wage_ceiling",
  "payroll_cutoff_day",
  "hra_percentage",
];

const SALARY_RULE_WRITE_KEYS: ReadonlyArray<keyof SalaryRuleWritePayload> = [
  ...SALARY_RULE_NUMERIC_KEYS,
  "week_off_pattern",
  "custom_week_off_days",
  "pay_divisor_strategy",
  "pt_slabs",
];

/**
 * Keeps only the columns a salary rule may be written with, and refuses a numeric
 * field that is not a finite number. Anything else (for example `team_id`) is dropped.
 */
export function sanitizeSalaryRulePayload(
  payload: SalaryRuleWritePayload,
): SalaryRuleWritePayload {
  if (!payload || typeof payload !== "object") {
    throw new Error("Salary rule values are required.");
  }
  const clean: Record<string, unknown> = {};
  for (const key of SALARY_RULE_WRITE_KEYS) {
    const value = payload[key];
    if (value === undefined) continue;
    if (
      SALARY_RULE_NUMERIC_KEYS.includes(key) &&
      value !== null &&
      !(typeof value === "number" && Number.isFinite(value))
    ) {
      throw new Error(`${key.replace(/_/g, " ")} must be a number.`);
    }
    clean[key] = value;
  }
  return clean as SalaryRuleWritePayload;
}

export function validateSalaryRulePayload(
  payload: SalaryRuleWritePayload,
): void {
  const {
    standard_days_per_period: days,
    cl_monthly_allowance: cl,
    late_arrivals_per_lop: la,
    basic_percentage: basic,
    pt_amount: pt,
    pt_threshold_gross: ptThreshold,
    max_cl_carry_forward: carry,
    pf_rate_percentage: pfRate,
    pf_wage_ceiling: pfCeiling,
    esi_rate_percentage: esiRate,
    esi_wage_ceiling: esiCeiling,
    week_off_pattern: pattern,
    custom_week_off_days: customDays,
    payroll_cutoff_day: cutoffDay,
    pay_divisor_strategy: divisorStrategy,
    hra_percentage: hra,
    pt_slabs: ptSlabs,
  } = payload;

  if (days !== undefined && days !== null) {
    if (!(days >= 1 && days <= 31))
      throw new Error("Standard days per period must be between 1 and 31.");
  }
  if (cl !== undefined && cl !== null) {
    if (!(cl >= 0))
      throw new Error("Casual leave allowance can't be negative.");
  }
  if (la !== undefined && la !== null) {
    if (!(la >= 1))
      throw new Error("Late arrivals per LOP day must be at least 1.");
  }
  if (basic !== undefined && basic !== null) {
    if (!(basic >= 0 && basic <= 100))
      throw new Error("Basic wage percentage must be between 0% and 100%.");
  }
  if (pt !== undefined && pt !== null) {
    if (!(pt >= 0)) throw new Error("Professional tax can't be negative.");
  }
  if (ptThreshold !== undefined && ptThreshold !== null) {
    if (!(ptThreshold >= 0))
      throw new Error("PT gross threshold can't be negative.");
  }
  if (carry !== undefined && carry !== null) {
    if (!(carry >= 0))
      throw new Error("Max carry-forward days can't be negative.");
  }
  if (pfRate !== undefined && pfRate !== null) {
    if (!(pfRate >= 0 && pfRate <= 100))
      throw new Error("PF rate must be between 0% and 100%.");
  }
  if (pfCeiling !== undefined && pfCeiling !== null) {
    if (!(pfCeiling >= 0))
      throw new Error("PF wage ceiling can't be negative.");
  }
  if (esiRate !== undefined && esiRate !== null) {
    if (!(esiRate >= 0 && esiRate <= 100))
      throw new Error("ESI rate must be between 0% and 100%.");
  }
  if (esiCeiling !== undefined && esiCeiling !== null) {
    if (!(esiCeiling >= 0))
      throw new Error("ESI gross threshold can't be negative.");
  }
  if (pattern !== undefined && pattern !== null) {
    if (!(WEEK_OFF_PATTERNS as string[]).includes(pattern))
      throw new Error("Unrecognized week-off pattern.");
  }
  // D12: a Custom pattern needs at least one chosen weekday; the values
  // must be valid weekday indices (0 = Sunday .. 6 = Saturday).
  if (pattern === "custom") {
    if (!Array.isArray(customDays) || customDays.length === 0)
      throw new Error("Pick at least one weekday for a custom week-off.");
    if (customDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
      throw new Error("Custom week-off days must be valid weekdays.");
  } else if (customDays !== undefined && customDays !== null) {
    if (customDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
      throw new Error("Custom week-off days must be valid weekdays.");
  }
  if (cutoffDay !== undefined && cutoffDay !== null) {
    if (!Number.isInteger(cutoffDay) || cutoffDay < 0 || cutoffDay > 31)
      throw new Error(
        "Payroll cut-off day must be an integer between 0 and 31.",
      );
  }
  if (divisorStrategy !== undefined && divisorStrategy !== null) {
    if (!(PAY_DIVISOR_STRATEGIES as string[]).includes(divisorStrategy))
      throw new Error("Unrecognized pay divisor strategy.");
  }
  if (hra !== undefined && hra !== null) {
    if (!(hra >= 0 && hra <= 100))
      throw new Error("HRA percentage must be between 0% and 100%.");
  }
  if (ptSlabs !== undefined && ptSlabs !== null) {
    if (!Array.isArray(ptSlabs)) {
      throw new Error("PT slabs must be a valid array.");
    }
    for (const slab of ptSlabs) {
      if (typeof slab.min_gross !== "number" || slab.min_gross < 0) {
        throw new Error("PT slab min_gross must be a non-negative number.");
      }
      if (
        slab.max_gross !== null &&
        slab.max_gross !== undefined &&
        (typeof slab.max_gross !== "number" || slab.max_gross < slab.min_gross)
      ) {
        throw new Error(
          "PT slab max_gross must be greater than or equal to min_gross.",
        );
      }
      if (typeof slab.amount !== "number" || slab.amount < 0) {
        throw new Error("PT slab amount must be a non-negative number.");
      }
      if (slab.month_override !== null && slab.month_override !== undefined) {
        if (
          typeof slab.month_override !== "object" ||
          typeof slab.month_override.month !== "number" ||
          !Number.isInteger(slab.month_override.month) ||
          slab.month_override.month < 1 ||
          slab.month_override.month > 12
        ) {
          throw new Error(
            "PT slab month override must specify a valid month between 1 and 12.",
          );
        }
        if (
          typeof slab.month_override.amount !== "number" ||
          slab.month_override.amount < 0
        ) {
          throw new Error(
            "PT slab month override amount must be a non-negative number.",
          );
        }
      }
      if (
        slab.gender_exemption !== null &&
        slab.gender_exemption !== undefined
      ) {
        if (
          typeof slab.gender_exemption !== "object" ||
          typeof slab.gender_exemption.gender !== "string" ||
          slab.gender_exemption.gender.trim().length === 0
        ) {
          throw new Error(
            "PT slab gender exemption must specify a valid gender string.",
          );
        }
        if (
          slab.gender_exemption.max_gross !== null &&
          slab.gender_exemption.max_gross !== undefined &&
          (typeof slab.gender_exemption.max_gross !== "number" ||
            slab.gender_exemption.max_gross < 0)
        ) {
          throw new Error(
            "PT slab gender exemption max gross must be a non-negative number.",
          );
        }
      }
    }
  }
}

const STATUTORY_FIELDS = [
  "pf_rate_percentage",
  "pf_wage_ceiling",
  "esi_rate_percentage",
  "esi_wage_ceiling",
] as const;

/** F41: HR-only, validated save for the org default rule or a team override. */
export const saveSalaryRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { ruleId: string; payload: SalaryRuleWritePayload }) => {
    if (!input?.ruleId) throw new Error("Missing salary rule.");
    return {
      ruleId: input.ruleId,
      payload: sanitizeSalaryRulePayload(input.payload),
    };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "payroll.run",
      "Only HR / Admin can manage salary rules.",
    );
    const db = await admin();

    const { data: existing, error: loadError } = await db
      .from("salary_rules")
      .select("id, team_id")
      .eq("id", data.ruleId)
      .maybeSingle();
    if (loadError) throw dbError(loadError, "Could not load salary rules.");
    if (!existing) throw new Error("Salary rule not found.");

    const isTeamRow = existing.team_id !== null;

    const payload: SalaryRuleWritePayload = { ...data.payload };
    // Statutory rates are org-wide only — never write them from a team row,
    // even if a caller (a stale UI, a scripted request) sends them.
    if (isTeamRow) {
      for (const field of STATUTORY_FIELDS) delete payload[field];
    }

    validateSalaryRulePayload(payload);

    const { error } = await db
      .from("salary_rules")
      .update(payload)
      .eq("id", data.ruleId);
    if (error) throw dbError(error, "Could not update salary rules.");
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "salary_rule_saved",
      entityType: "salary_rules",
      entityId: data.ruleId,
      metadata: { teamId: existing.team_id, changes: payload },
    });
    return { ok: true as const };
  });

/**
 * F41: create a team override with only the team id set — every other
 * column stays NULL, so the team inherits the org default until HR
 * explicitly overrides a field (Sparse Rule Inheritance). The previous
 * browser-side `addOverride` copied every org value in, silently pinning
 * the team to a point-in-time snapshot that a later org-wide change would
 * no longer affect.
 */
export const addTeamSalaryRuleOverride = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { teamId: string }) => {
    if (!input?.teamId) throw new Error("Pick a team.");
    return { teamId: String(input.teamId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "payroll.run",
      "Only HR / Admin can manage salary rules.",
    );
    const db = await admin();

    const { data: team, error: teamErr } = await db
      .from("teams")
      .select("id")
      .eq("id", data.teamId)
      .maybeSingle();
    if (teamErr) throw dbError(teamErr, "Could not load the team.");
    if (!team) throw new Error("Team not found.");

    const { data: existingRule, error: existingErr } = await db
      .from("salary_rules")
      .select("id")
      .eq("team_id", data.teamId)
      .maybeSingle();
    if (existingErr) throw dbError(existingErr, "Could not load salary rules.");
    if (existingRule)
      throw new Error("This team already has a salary rule override.");

    const { error } = await db
      .from("salary_rules")
      .insert({ team_id: data.teamId });
    if (error) throw dbError(error, "Could not save salary rules.");
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "salary_rule_override_added",
      entityType: "salary_rules",
      entityId: null,
      metadata: { teamId: data.teamId },
    });
    return { ok: true as const };
  });

export const removeTeamSalaryRuleOverride = createServerFn({
  method: "POST",
})
  .middleware([requireSupabaseAuth])
  .validator((input: { ruleId: string }) => {
    if (!input?.ruleId) throw new Error("Missing override.");
    return { ruleId: String(input.ruleId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "payroll.run",
      "Only HR / Admin can manage salary rules.",
    );
    const db = await admin();

    const { data: rule, error: ruleErr } = await db
      .from("salary_rules")
      .select("id, team_id")
      .eq("id", data.ruleId)
      .maybeSingle();
    if (ruleErr) throw dbError(ruleErr, "Could not load salary rules.");
    if (!rule) throw new Error("Override not found.");
    if (rule.team_id === null)
      throw new Error("The organisation default rule cannot be removed.");

    const { error } = await db
      .from("salary_rules")
      .delete()
      .eq("id", data.ruleId);
    if (error) throw dbError(error, "Could not delete salary rules.");
    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: context.userId,
      action: "salary_rule_override_removed",
      entityType: "salary_rules",
      entityId: data.ruleId,
      metadata: { teamId: rule.team_id },
    });
    return { ok: true as const };
  });
