import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { monthRange, monthLabel } from "@/lib/month";
import {
  buildCodeTreatmentsSnapshot,
  buildCompanyProfileSnapshot,
  buildLeaveRulesSnapshot,
  buildSnapshot,
  computeAvailableLeaveBalance,
  computePeriodForMonth,
  computePayslip,
  isWeekOff,
  round2,
  ruleFor,
  type RuleSnapshot,
  type SalaryRule,
} from "@/lib/payroll";
import type { CodeTreatmentMap, PayrollTreatment } from "@/lib/attendance";
import type { Role } from "@/lib/roles";

const VALID_TREATMENTS: PayrollTreatment[] = [
  "paid_working",
  "paid_non_working",
  "unpaid_loss_of_pay",
  "leave_deduction",
];

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

async function requireHr(context: any) {
  const { supabase, userId } = context;
  const [{ data: roleRows }, { data: employee }] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase.from("employees").select("id").eq("user_id", userId).maybeSingle(),
  ]);
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  if (!roles.includes("hr_admin"))
    throw new Error("Only HR / Admin can do this.");
  return { employeeId: (employee?.id as string | undefined) ?? null };
}

function dayCount(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

/* ------------------------------------------------ pay-period overlaps */

async function payPeriodConflictsFor(db: AdminClient, runId: string) {
  const { findPayPeriodConflicts } = await import("@/lib/payroll-overlap");
  const { data: run } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, team_id, status")
    .eq("id", runId)
    .maybeSingle();
  if (!run) return [];
  const { data: others } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end, team_id, status")
    .lte("period_start", run.period_end)
    .gte("period_end", run.period_start);
  const ids = (others ?? []).map((r) => r.id);
  const { data: slips } = ids.length
    ? await db
        .from("payslips")
        .select(
          "payroll_run_id, employee_id, employee_name, period_start, period_end",
        )
        .in("payroll_run_id", ids)
    : { data: [] };
  return findPayPeriodConflicts(run, others ?? [], slips ?? []);
}

async function assertNoPayPeriodConflicts(db: AdminClient, runId: string) {
  const conflicts = await payPeriodConflictsFor(db, runId);
  if (conflicts.length) {
    const { describeConflicts } = await import("@/lib/payroll-overlap");
    throw new Error(describeConflicts(conflicts));
  }
}

/** HR-only: conflicting pay periods for a run, shown before finalize/publish. */
export const listPayPeriodConflicts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    return payPeriodConflictsFor(await admin(), data.runId);
  });

/* --------------------------------------------------------- base salary */

export const listBaseSalaries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireHr(context);
    const db = await admin();
    const { data } = await db.from("employees").select("id, base_salary");
    const map: Record<string, number | null> = {};
    for (const row of (data ?? []) as {
      id: string;
      base_salary: number | null;
    }[]) {
      map[row.id] = row.base_salary === null ? null : Number(row.base_salary);
    }

    // F5: base_salary is statutory-adjacent PII; every bulk read is logged.
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: context.userId,
      action: "read_base_salaries",
      entityType: "employee",
      entityId: null,
      metadata: { count: Object.keys(map).length },
    });

    return map;
  });

export const setBaseSalary = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { employeeId: string; amount: number | null }) => {
    if (!input?.employeeId) throw new Error("Missing employee.");
    const amount =
      input.amount === null ||
      input.amount === undefined ||
      Number.isNaN(Number(input.amount))
        ? null
        : Number(input.amount);
    if (amount !== null && (amount < 0 || amount > 1_000_000_000))
      throw new Error("Enter a valid amount.");
    return { employeeId: String(input.employeeId), amount };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { error } = await db
      .from("employees")
      .update({ base_salary: data.amount })
      .eq("id", data.employeeId);
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: context.userId,
      action: "set_base_salary",
      entityType: "employee",
      entityId: data.employeeId,
      metadata: { employeeId: data.employeeId, amount: data.amount },
    });

    return { ok: true as const };
  });

/* ------------------------------------------------------------- scoping */

async function scopeEmployees(
  db: AdminClient,
  teamId: string | null,
  periodStart?: string,
  periodEnd?: string,
) {
  const mod = await import("@/lib/blockers.server");
  return mod.scopeEmployees(db, teamId, periodStart, periodEnd);
}

async function loadRun(db: AdminClient, runId: string) {
  const { data } = await db
    .from("payroll_runs")
    .select("*")
    .eq("id", runId)
    .maybeSingle();
  if (!data) throw new Error("Payroll run not found.");
  return data as any;
}

async function blockersFor(
  db: AdminClient,
  run: any,
  preloadedEmployees?: any[],
) {
  const mod = await import("@/lib/blockers.server");
  return mod.runBlockers(db, run, preloadedEmployees);
}

/**
 * F22: a fingerprint of everything a payslip's numbers are derived from
 * (approved attendance, the statutory/salary fields on each scoped
 * employee, the mandatory-holiday calendar for the period, the configured
 * Payroll Treatment/day-weight of every attendance code, and the
 * `leave_rules` table). Computed at calculate time and stored on
 * `payroll_runs.input_hash`; finalize recomputes it fresh and refuses to
 * proceed if it no longer matches — catching deletions (which `updated_at`
 * misses entirely) as well as salary/join/exit/holiday changes, and now
 * also a code-treatment edit (Codes screen) or a leave-rule edit (Leave
 * Rules screen) made after calculation but before finalize.
 */
export async function computeInputFingerprint(
  entries: {
    employee_id: string;
    date: string;
    code_id: string;
    approval_state: string;
    updated_at: string;
  }[],
  employees: any[],
  holidayDates: string[],
  codeTreatments: {
    id: string;
    short_code?: string | null;
    payroll_treatment: string | null;
    day_weight: number | string | null;
  }[] = [],
  leaveRules: {
    code_id: string;
    team_id: string | null;
    monthly_allowance?: number | string | null;
    annual_quota?: number | string | null;
    max_carry_forward?: number | string | null;
  }[] = [],
): Promise<string> {
  const { createHash } = await import("node:crypto");
  const entryFingerprint = entries
    .map(
      (e) =>
        `${e.employee_id}|${e.date}|${e.code_id}|${e.approval_state}|${e.updated_at}`,
    )
    .sort()
    .join("\n");
  const employeeFingerprint = employees
    .map((e) =>
      [
        e.id,
        e.base_salary,
        e.is_pf_eligible,
        e.pf_capped,
        e.is_esi_eligible,
        e.monthly_tds,
        e.join_date,
        e.exit_date,
        e.team_id,
      ].join("|"),
    )
    .sort()
    .join("\n");
  const holidayFingerprint = [...holidayDates].sort().join(",");
  // F22: HR can change a code's Payroll Treatment (Codes screen) between
  // calculate and finalize, which changes the payslip numbers on the next
  // recalculation without touching a single attendance_entries row —
  // undetectable by the entry/employee/holiday fingerprints alone.
  const codeTreatmentFingerprint = codeTreatments
    .map((c) => `${c.id}|${c.payroll_treatment ?? ""}|${c.day_weight ?? ""}`)
    .sort()
    .join("\n");
  // F22: `leave_rules` (per-code/team monthly allowance, annual quota,
  // carry-forward cap) is snapshotted into rule_snapshot at run *creation*
  // but can still be edited afterwards on the Leave Rules screen; treat any
  // such edit the same as a salary-rule edit — stale until recalculated.
  const leaveRuleFingerprint = leaveRules
    .map(
      (r) =>
        `${r.code_id}|${r.team_id ?? ""}|${r.monthly_allowance ?? ""}|${r.annual_quota ?? ""}|${r.max_carry_forward ?? ""}`,
    )
    .sort()
    .join("\n");

  const hash = createHash("sha256");
  hash.update(entryFingerprint);
  hash.update("\u0000");
  hash.update(employeeFingerprint);
  hash.update("\u0000");
  hash.update(holidayFingerprint);
  hash.update("\u0000");
  hash.update(codeTreatmentFingerprint);
  hash.update("\u0000");
  hash.update(leaveRuleFingerprint);
  return hash.digest("hex");
}

export { computePeriodForMonth };

/* -------------------------------------------------------- payroll runs */

export const createPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { month: string; teamId?: string | null }) => {
    if (!/^\d{4}-\d{2}$/.test(String(input?.month ?? "")))
      throw new Error("Pick a month.");
    return {
      month: input.month,
      teamId: input.teamId ? String(input.teamId) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { employeeId } = await requireHr(context);
    const db = await admin();

    const { data: rules } = await db.from("salary_rules").select("*");
    // Keep NULLs as null so sparse inheritance (toParams) can fall back correctly:
    // Number(null) === 0 would silently pin a rule to zero instead of inheriting.
    const num = (v: unknown) =>
      v === null || v === undefined ? null : Number(v);
    const snapshot = buildSnapshot(
      ((rules ?? []) as any[]).map((r) => ({
        id: r.id,
        team_id: r.team_id,
        standard_days_per_period: num(r.standard_days_per_period),
        cl_monthly_allowance: num(r.cl_monthly_allowance),
        late_arrivals_per_lop: num(r.late_arrivals_per_lop),
        basic_percentage: num(r.basic_percentage),
        pt_amount: num(r.pt_amount),
        pt_threshold_gross: num(r.pt_threshold_gross),
        max_cl_carry_forward: num(r.max_cl_carry_forward),
        pf_rate_percentage: num(r.pf_rate_percentage),
        pf_wage_ceiling: num(r.pf_wage_ceiling),
        esi_rate_percentage: num(r.esi_rate_percentage),
        esi_wage_ceiling: num(r.esi_wage_ceiling),
        week_off_pattern: r.week_off_pattern ?? null,
        custom_week_off_days: Array.isArray(r.custom_week_off_days)
          ? r.custom_week_off_days.map((d: unknown) => Number(d))
          : null,
        payroll_cutoff_day: num(r.payroll_cutoff_day),
        pay_divisor_strategy: r.pay_divisor_strategy ?? null,
        hra_percentage: num(r.hra_percentage),
        pt_slabs: Array.isArray(r.pt_slabs) ? r.pt_slabs : null,
      })) as SalaryRule[],
    );

    const effectiveRule =
      data.teamId && snapshot.teams[data.teamId]
        ? snapshot.teams[data.teamId]
        : snapshot.org;
    const cutoff = effectiveRule?.payroll_cutoff_day ?? 0;
    const { from, to } = computePeriodForMonth(data.month, cutoff);

    // F36: a run may not be created for a period that has not ended yet —
    // publishing the running month permanently underpays, and a future
    // month produces all-zero payslips.
    const { getTodayInIst } = await import("@/lib/timezone");
    const today = getTodayInIst();
    if (to >= today) {
      throw new Error(
        "You can only create a payroll run for a month that has already ended.",
      );
    }

    let existingQuery = db
      .from("payroll_runs")
      .select("id")
      .eq("period_start", from);
    existingQuery = data.teamId
      ? existingQuery.eq("team_id", data.teamId)
      : existingQuery.is("team_id", null);
    const { data: existing } = await existingQuery.maybeSingle();
    // A run for this period/team already exists — hand it back instead of erroring.
    if (existing)
      return {
        ok: true as const,
        runId: existing.id as string,
        existed: true as const,
      };

    const { data: overlappingRuns } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, team_id")
      .lte("period_start", to)
      .gte("period_end", from);

    const conflicting = (overlappingRuns ?? []).filter((r: any) => {
      if (!data.teamId) {
        return true;
      } else {
        return r.team_id === null || r.team_id === data.teamId;
      }
    });

    const firstConflicting = conflicting[0];
    if (firstConflicting) {
      throw new Error(
        `An overlapping payroll run (${firstConflicting.period_start} to ${firstConflicting.period_end}) already exists for this scope.`,
      );
    }

    // F23: `rule_snapshot` previously held only `salary_rules` (org/team pay
    // params and week-off patterns via buildSnapshot above). CONTEXT.md
    // says it also freezes attendance-code treatments (F1), leave rules
    // and the company-profile fields the payslip PDF renders, so a later
    // edit in Settings/Codes/Leave Rules never changes an already-created
    // run's numbers or paperwork. Capture all three at creation time.
    const [
      { data: codeRows },
      { data: leaveRuleRows },
      { data: companyProfileRow },
    ] = await Promise.all([
      db
        .from("attendance_codes")
        .select("id, short_code, payroll_treatment, day_weight"),
      db
        .from("leave_rules")
        .select(
          "code_id, team_id, monthly_allowance, annual_quota, max_carry_forward",
        ),
      db.from("company_profile").select("*").eq("id", 1).maybeSingle(),
    ]);

    snapshot.codeTreatments = buildCodeTreatmentsSnapshot(
      (codeRows ?? []) as any[],
    );
    snapshot.leaveRules = buildLeaveRulesSnapshot(
      (leaveRuleRows ?? []) as any[],
    );
    snapshot.companyProfile = buildCompanyProfileSnapshot(companyProfileRow);

    const { data: run, error } = await db
      .from("payroll_runs")
      .insert({
        period_start: from,
        period_end: to,
        team_id: data.teamId,
        status: "draft",
        rule_snapshot: snapshot as any,
        created_by: employeeId,
      })
      .select("id")
      .single();
    if (error) {
      // F24: the exclusion/unique constraints in migration 0035 are the
      // real guard against a duplicate/overlapping run racing this
      // application-level check; translate their violation into the same
      // friendly message instead of leaking a Postgres error code.
      if (error.code === "23P01" || error.code === "23505") {
        throw new Error(
          "An overlapping payroll run already exists for this scope.",
        );
      }
      throw new Error(error.message);
    }
    return {
      ok: true as const,
      runId: run.id as string,
      existed: false as const,
    };
  });

export const listRunBlockers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    return blockersFor(db, run);
  });

export const overrideBlocker = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      runId: string;
      leaveRequestId?: string | null;
      employeeId?: string | null;
      kind?: "pending_leave" | "missing_salary";
      note?: string | null;
    }) => {
      if (!input?.runId) throw new Error("Missing run.");
      return {
        runId: String(input.runId),
        leaveRequestId: input.leaveRequestId
          ? String(input.leaveRequestId)
          : null,
        employeeId: input.employeeId ? String(input.employeeId) : null,
        kind: (input.kind ?? "pending_leave") as
          "pending_leave" | "missing_salary",
        note: input.note ? String(input.note) : null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { employeeId } = await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "draft")
      throw new Error("Only a draft run can be changed.");

    if (data.kind === "missing_salary" && data.employeeId) {
      // F50: upsert on the run+employee unique index (migration 0015)
      // instead of a bare insert, so clicking "override" twice for the same
      // employee updates the one row instead of racing the constraint into
      // a raw error or (pre-0015) creating a duplicate.
      const { error } = await db.from("payroll_run_overrides").upsert(
        {
          payroll_run_id: data.runId,
          employee_id: data.employeeId,
          kind: "missing_salary",
          overridden_by: employeeId,
          note: data.note ?? "Zero/unpaid salary authorized by HR",
        },
        { onConflict: "payroll_run_id,employee_id" },
      );
      if (error) throw new Error(error.message);
    } else if (data.leaveRequestId) {
      const { error } = await db.from("payroll_run_overrides").upsert(
        {
          payroll_run_id: data.runId,
          leave_request_id: data.leaveRequestId,
          kind: "leave_request",
          overridden_by: employeeId,
          note: data.note,
        },
        { onConflict: "payroll_run_id,leave_request_id" },
      );
      if (error) throw new Error(error.message);
    }
    return { ok: true as const };
  });

export const calculatePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "draft")
      throw new Error("Only a draft run can be recalculated.");

    const employees = await scopeEmployees(
      db,
      run.team_id,
      run.period_start,
      run.period_end,
    );
    if (employees.length === 0)
      throw new Error("No active or eligible employees in this scope.");

    const blockers = await blockersFor(db, run, employees);
    if (blockers.length > 0) {
      const leaveBlockers = blockers.filter(
        (b: any) => b.kind === "pending_leave",
      );
      const salaryBlockers = blockers.filter(
        (b: any) => b.kind === "missing_salary",
      );
      const messages: string[] = [];
      if (leaveBlockers.length > 0) {
        messages.push(
          `${leaveBlockers.length} leave request(s) awaiting approval.`,
        );
      }
      if (salaryBlockers.length > 0) {
        messages.push(
          `${salaryBlockers.length} employee(s) missing base salary.`,
        );
      }
      throw new Error(
        `${messages.join(" ")} Resolve or override all blockers before calculating payroll.`,
      );
    }

    const { getTodayInIst } = await import("@/lib/timezone");
    const today = getTodayInIst();

    const { data: codes } = await db
      .from("attendance_codes")
      .select("id, short_code, payroll_treatment, day_weight");
    // F22: fetched here (calculate time) so its state can be baked into
    // `input_hash` below — a later edit on the Leave Rules screen must be
    // caught the same way a salary-rule or attendance edit is.
    const { data: leaveRuleRowsForFingerprint } = await db
      .from("leave_rules")
      .select(
        "code_id, team_id, monthly_allowance, annual_quota, max_carry_forward",
      );
    const shortById = new Map(
      ((codes ?? []) as any[]).map((c) => [
        c.id as string,
        c.short_code as string,
      ]),
    );

    // F1: derive category/weight from the configured Payroll Treatment
    // instead of hard-coding by short code. Decision D2: a code with no
    // recognized treatment is backfilled to unpaid_loss_of_pay and surfaced
    // to HR under "items requiring attention" rather than silently paid.
    const codeTreatmentMap: CodeTreatmentMap = {};
    const itemsRequiringAttention: {
      kind: "unclassified_code";
      codeId: string;
      shortCode: string;
    }[] = [];
    for (const c of (codes ?? []) as any[]) {
      const shortCode = c.short_code as string;
      const treatment = c.payroll_treatment as string | null;
      const weight =
        c.day_weight !== null && c.day_weight !== undefined
          ? Number(c.day_weight)
          : undefined;
      if (treatment && (VALID_TREATMENTS as string[]).includes(treatment)) {
        codeTreatmentMap[shortCode] = {
          treatment: treatment as PayrollTreatment,
          ...(weight !== undefined ? { weight } : {}),
        };
      } else {
        codeTreatmentMap[shortCode] = {
          treatment: "unpaid_loss_of_pay",
          ...(weight !== undefined ? { weight } : {}),
        };
        itemsRequiringAttention.push({
          kind: "unclassified_code",
          codeId: c.id as string,
          shortCode,
        });
      }
    }

    const { fetchAll } = await import("@/lib/fetch-all.server");
    const empIds = employees.map((e) => e.id);
    const entries =
      empIds.length === 0
        ? []
        : await fetchAll<{
            employee_id: string;
            date: string;
            code_id: string;
            approval_state: string;
            updated_at: string;
          }>((from, to) =>
            db
              .from("attendance_entries")
              .select("employee_id, date, code_id, approval_state, updated_at")
              .in("employee_id", empIds)
              .gte("date", run.period_start)
              .lte("date", run.period_end)
              .range(from, to),
          );

    const byEmployee = new Map<string, string[]>();
    const datesMarkedByEmployee = new Map<string, Set<string>>();
    for (const entry of entries) {
      if (entry.approval_state !== "approved") continue;
      const code = shortById.get(entry.code_id);
      if (!code) continue;
      const list = byEmployee.get(entry.employee_id);
      if (list) list.push(code);
      else byEmployee.set(entry.employee_id, [code]);

      let dateSet = datesMarkedByEmployee.get(entry.employee_id);
      if (!dateSet) {
        dateSet = new Set();
        datesMarkedByEmployee.set(entry.employee_id, dateSet);
      }
      dateSet.add(entry.date);
    }

    // Fetch mandatory company holidays in this period to auto-credit
    const { data: holidays } = await db
      .from("company_holidays")
      .select("date")
      .eq("is_optional", false)
      .gte("date", run.period_start)
      .lte("date", run.period_end);
    const holidayDates = new Set(
      ((holidays ?? []) as any[]).map((h) => h.date as string),
    );

    // F34: recalculation must keep only the deductions HR explicitly
    // overrode (setPayslipDeduction marks them in `manual_deductions`);
    // everything else must be recomputed fresh so it tracks the new
    // attendance, not frozen at whatever the first calculation produced.
    const { data: previous } = await db
      .from("payslips")
      .select(
        "employee_id, deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, manual_deductions",
      )
      .eq("payroll_run_id", run.id);
    const manualDeductionsByEmployee = new Map<string, any>();
    for (const p of (previous ?? []) as any[]) {
      const marker = (p.manual_deductions ?? null) as Record<
        string,
        boolean
      > | null;
      if (!marker) continue; // nothing was explicitly overridden — recompute everything
      const override: Record<string, number> = {};
      const fields: Record<string, string> = {
        pf: "deduction_pf",
        esi: "deduction_esi",
        pt: "deduction_pt",
        tds: "deduction_tds",
        other: "deduction_other",
      };
      for (const [key, column] of Object.entries(fields)) {
        if (marker[key] && p[column] !== null && p[column] !== undefined) {
          override[key] = Number(p[column]);
        }
      }
      if (Array.isArray((marker as any)?.itemized_deductions)) {
        (override as any).itemized_deductions = (
          marker as any
        ).itemized_deductions;
      }
      if (Object.keys(override).length > 0) {
        manualDeductionsByEmployee.set(p.employee_id as string, override);
      }
    }

    const snapshot = (run.rule_snapshot ?? null) as RuleSnapshot | null;

    const runYear = parseInt(run.period_start.slice(0, 4), 10);
    const { data: balanceRows } = await db
      .from("leave_balances")
      .select(
        "employee_id, carried_forward_days, accrued_days, used_days, code_id",
      )
      .eq("year", runYear);

    const clCodeIds = ((codes ?? []) as any[])
      .filter(
        (c) =>
          c.short_code === "CL" ||
          c.short_code === "HCL" ||
          c.payroll_treatment === "casual_leave",
      )
      .map((c) => c.id as string);
    const codeWeightById = new Map<string, number>(
      ((codes ?? []) as any[]).map((c) => [
        c.id as string,
        c.day_weight !== null && c.day_weight !== undefined
          ? Number(c.day_weight)
          : c.short_code === "HCL"
            ? 0.5
            : 1.0,
      ]),
    );
    const balanceByEmployee = new Map<
      string,
      { totalEarned: number; used: number }
    >();
    for (const b of (balanceRows ?? []) as any[]) {
      if (clCodeIds.length > 0 && b.code_id && !clCodeIds.includes(b.code_id))
        continue;
      const existing = balanceByEmployee.get(b.employee_id);
      if (existing && !b.code_id) continue;
      const totalEarned =
        Number(b.carried_forward_days ?? 0) + Number(b.accrued_days ?? 0);
      balanceByEmployee.set(b.employee_id, { totalEarned, used: 0 });
    }

    // F50: `leave_balances.used_days` is a whole-year running total that
    // includes leave approved for months *after* this run's period (e.g. a
    // December CL request approved in September), so subtracting it from
    // the yearly total wrongly lowers this month's available balance and
    // later accruals inflate it. Compute consumption "as of the run's
    // period end" directly from approved requests dated on or before
    // `period_end`, instead of the aggregate column.
    if (clCodeIds.length > 0) {
      const yearStart = `${runYear}-01-01`;
      const approvedClRows = await fetchAll<{
        employee_id: string;
        date: string;
        code_id: string;
      }>((rangeFrom, rangeTo) =>
        db
          .from("leave_requests")
          .select("employee_id, date, code_id")
          .in("code_id", clCodeIds)
          .eq("status", "approved")
          .gte("date", yearStart)
          .lte("date", run.period_end)
          .range(rangeFrom, rangeTo),
      );
      for (const row of approvedClRows) {
        const bal = balanceByEmployee.get(row.employee_id);
        if (!bal) continue;
        const weight = codeWeightById.get(row.code_id) ?? 1.0;
        bal.used += weight;
      }
    }

    // Precompute all ISO date strings in this period once
    const periodDates: string[] = [];
    const pStart = new Date(run.period_start + "T00:00:00Z");
    const pEnd = new Date(run.period_end + "T00:00:00Z");
    const pCur = new Date(pStart);
    while (pCur <= pEnd) {
      periodDates.push(pCur.toISOString().slice(0, 10));
      pCur.setUTCDate(pCur.getUTCDate() + 1);
    }

    const rows = employees.map((employee) => {
      const start =
        employee.join_date > run.period_start
          ? employee.join_date
          : run.period_start;
      const effectiveEnd =
        employee.exit_date && employee.exit_date < run.period_end
          ? employee.exit_date
          : run.period_end;
      const countUntil = effectiveEnd < today ? effectiveEnd : today;
      const scopedDays = start > countUntil ? 0 : dayCount(start, countUntil);
      // D1: proration only applies to an employee whose scope within the
      // period is shorter than the period itself (a joiner/leaver) — never
      // to a full month just because it happens to be 28 or 29 days long.
      const fullPeriod =
        start === run.period_start && effectiveEnd === run.period_end;

      const employeeRule = ruleFor(snapshot, employee.team_id);

      // Auto-apply company holidays within scopedDays if not already marked
      const codes = [...(byEmployee.get(employee.id) ?? [])];
      const markedDates = datesMarkedByEmployee.get(employee.id) ?? new Set();
      for (const hDate of holidayDates) {
        if (hDate >= start && hDate <= countUntil && !markedDates.has(hDate)) {
          codes.push("PH");
        }
      }

      // Auto-apply scheduled week-offs within scopedDays if not marked and not holiday
      if (start <= countUntil) {
        for (const dStr of periodDates) {
          if (dStr < start || dStr > countUntil) continue;
          if (!markedDates.has(dStr) && !holidayDates.has(dStr)) {
            if (
              isWeekOff(
                dStr,
                employeeRule.week_off_pattern,
                employeeRule.custom_week_off_days,
              )
            ) {
              codes.push("WO");
            }
          }
        }
      }

      const prevDeductions = manualDeductionsByEmployee.get(employee.id);

      const empBalance = balanceByEmployee.get(employee.id);
      let availableLeaveBalance: number | undefined = undefined;
      if (empBalance !== undefined) {
        const currentRunCL = codes.reduce((sum, c) => {
          if (c === "CL") return sum + 1;
          if (c === "HCL") return sum + 0.5;
          const tr = codeTreatmentMap[c];
          if (tr?.treatment === "leave_deduction") {
            return sum + (tr.weight ?? 1.0);
          }
          return sum;
        }, 0);
        availableLeaveBalance = computeAvailableLeaveBalance({
          totalEarned: empBalance.totalEarned,
          usedAsOfPeriodEnd: empBalance.used,
          currentPeriodUsed: currentRunCL,
        });
      }

      let workingDaysInPeriod = 0;
      for (const dStr of periodDates) {
        if (
          !holidayDates.has(dStr) &&
          !isWeekOff(
            dStr,
            employeeRule.week_off_pattern,
            employeeRule.custom_week_off_days,
          )
        ) {
          workingDaysInPeriod++;
        }
      }

      const breakdown = computePayslip({
        approvedCodes: codes,
        scopedDays,
        baseSalary: Number(employee.base_salary ?? 0),
        rule: employeeRule,
        ...(availableLeaveBalance !== undefined
          ? { availableLeaveBalance }
          : {}),
        isPfEligible: employee.is_pf_eligible,
        pfCapped: employee.pf_capped,
        isEsiEligible: employee.is_esi_eligible,
        monthlyTds: Number(employee.monthly_tds ?? 0),
        manualDeductions: prevDeductions,
        codeTreatmentMap,
        fullPeriod,
        calendarDaysInPeriod: periodDates.length,
        workingDaysInPeriod,
      });

      return {
        payroll_run_id: run.id,
        employee_id: employee.id,
        employee_name: employee.name,
        period_start: run.period_start,
        period_end: run.period_end,
        present_days: breakdown.present_days,
        paid_holidays: breakdown.paid_holidays,
        week_offs: breakdown.week_offs,
        on_duty_wfh_days: breakdown.on_duty_wfh_days,
        comp_off_days: breakdown.comp_off_days,
        casual_leave_days: breakdown.casual_leave_days,
        late_arrivals: breakdown.late_arrivals,
        loss_of_pay_days: breakdown.loss_of_pay_days,
        payable_days: breakdown.payable_days,
        base_salary: breakdown.base_salary,
        gross_pay: breakdown.gross_pay,
        basic_wage: breakdown.basic_wage,
        hra: breakdown.hra,
        special_allowance: breakdown.special_allowance,
        pan: employee.pan ?? null,
        uan: employee.uan ?? null,
        esi_number: employee.esi_number ?? null,
        deduction_pf: breakdown.deduction_pf,
        deduction_esi: breakdown.deduction_esi,
        deduction_pt: breakdown.deduction_pt,
        deduction_tds: breakdown.deduction_tds,
        deduction_other: breakdown.deduction_other,
        total_deductions: breakdown.total_deductions,
        deductions: breakdown.total_deductions,
        net_pay: breakdown.net_pay,
        pdf_url: null,
        // F34: carry the override marker forward so the *next*
        // recalculation still knows which fields are HR-owned vs. derived.
        manual_deductions:
          prevDeductions && Object.keys(prevDeductions).length > 0
            ? {
                ...Object.fromEntries(
                  Object.keys(prevDeductions)
                    .filter((k) => k !== "itemized_deductions")
                    .map((k) => [k, true]),
                ),
                ...(Array.isArray(prevDeductions.itemized_deductions)
                  ? { itemized_deductions: prevDeductions.itemized_deductions }
                  : {}),
              }
            : null,
      };
    });

    const inputHash = await computeInputFingerprint(
      entries,
      employees,
      [...holidayDates],
      (codes ?? []) as any[],
      (leaveRuleRowsForFingerprint ?? []) as any[],
    );

    // F50: replace the previous run's payslips with this one's in a single
    // upsert keyed on (payroll_run_id, employee_id) rather than delete-then
    // insert, so a failed write can't wipe a run that already had payslips
    // (and any employee dropped from scope since the last calculation is
    // explicitly removed rather than left stale).
    const { error: deleteStaleError } = await db
      .from("payslips")
      .delete()
      .eq("payroll_run_id", run.id)
      .not("employee_id", "in", `(${employees.map((e) => e.id).join(",")})`);
    if (deleteStaleError) throw new Error(deleteStaleError.message);

    const { error } = await db
      .from("payslips")
      .upsert(rows as any, { onConflict: "payroll_run_id,employee_id" });
    if (error) throw new Error(error.message);

    // F33: only now — after the payslips are durably written — mark the run
    // as calculated. Nothing previously set this column, so finalize was
    // permanently blocked with "Calculate the run before finalizing it."
    const { error: markError } = await db
      .from("payroll_runs")
      .update({
        calculated_at: new Date().toISOString(),
        input_hash: inputHash,
        items_requiring_attention: itemsRequiringAttention as any,
      })
      .eq("id", run.id);
    if (markError) throw new Error(markError.message);

    return {
      ok: true as const,
      count: rows.length,
      itemsRequiringAttention,
    };
  });

export const setPayslipDeduction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      payslipId: string;
      deductions?: number;
      pf?: number;
      esi?: number;
      pt?: number;
      tds?: number;
      other?: number;
      itemizedDeductions?: Array<{ id: string; name: string; amount: number }>;
    }) => {
      if (!input?.payslipId) throw new Error("Missing payslip.");
      // F6: a deduction may never be negative.
      for (const [label, value] of Object.entries({
        deductions: input.deductions,
        pf: input.pf,
        esi: input.esi,
        pt: input.pt,
        tds: input.tds,
        other: input.other,
      })) {
        if (value !== undefined && Number(value) < 0) {
          throw new Error(`${label} cannot be negative.`);
        }
      }
      if (Array.isArray(input.itemizedDeductions)) {
        for (const item of input.itemizedDeductions) {
          if (!item.name || typeof item.name !== "string") {
            throw new Error("Itemized deduction requires a name.");
          }
          if (item.amount === undefined || Number(item.amount) < 0) {
            throw new Error(`Deduction "${item.name}" cannot be negative.`);
          }
        }
      }
      return {
        payslipId: String(input.payslipId),
        deductions:
          input.deductions !== undefined
            ? round2(Number(input.deductions))
            : undefined,
        pf: input.pf !== undefined ? round2(Number(input.pf)) : undefined,
        esi: input.esi !== undefined ? round2(Number(input.esi)) : undefined,
        pt: input.pt !== undefined ? round2(Number(input.pt)) : undefined,
        tds: input.tds !== undefined ? round2(Number(input.tds)) : undefined,
        other:
          input.other !== undefined ? round2(Number(input.other)) : undefined,
        itemizedDeductions: Array.isArray(input.itemizedDeductions)
          ? input.itemizedDeductions.map((it) => ({
              id: String(it.id || Math.random().toString(36).slice(2)),
              name: String(it.name),
              amount: round2(Number(it.amount)),
            }))
          : undefined,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const { data: payslip } = await db
      .from("payslips")
      .select("*")
      .eq("id", data.payslipId)
      .maybeSingle();
    if (!payslip) throw new Error("Payslip not found.");
    const run = await loadRun(db, (payslip as any).payroll_run_id);
    if (run.status !== "draft") throw new Error("This run is locked.");

    const pf =
      data.pf !== undefined
        ? data.pf
        : Number((payslip as any).deduction_pf ?? 0);
    const esi =
      data.esi !== undefined
        ? data.esi
        : Number((payslip as any).deduction_esi ?? 0);
    const pt =
      data.pt !== undefined
        ? data.pt
        : Number((payslip as any).deduction_pt ?? 0);
    const tds =
      data.tds !== undefined
        ? data.tds
        : Number((payslip as any).deduction_tds ?? 0);
    let other =
      data.other !== undefined
        ? data.other
        : Number((payslip as any).deduction_other ?? 0);

    if (data.itemizedDeductions !== undefined) {
      const itemizedSum = data.itemizedDeductions.reduce(
        (sum, item) => sum + item.amount,
        0,
      );
      if (data.other === undefined) {
        other = round2(itemizedSum);
      }
    } else if (
      data.deductions !== undefined &&
      data.pf === undefined &&
      data.esi === undefined &&
      data.pt === undefined &&
      data.tds === undefined &&
      data.other === undefined
    ) {
      const standardSum = pf + esi + pt + tds;
      other = Math.max(0, round2(data.deductions - standardSum));
    }

    const total = round2(pf + esi + pt + tds + other);
    const gross = Number((payslip as any).gross_pay ?? 0);
    // F6: total deductions may not exceed gross — net pay must never go
    // negative. (A recovery amount owed beyond gross belongs on an F&F
    // Recovery Demand Notice, not a running payslip.)
    if (total > gross) {
      throw new Error(
        `Total deductions (${total}) cannot exceed gross pay (${gross}).`,
      );
    }
    const net = round2(gross - total);

    // F34: remember which fields HR explicitly set so the next
    // recalculation keeps only those, not every deduction verbatim.
    const marker: Record<string, any> = {
      ...(((payslip as any).manual_deductions as Record<string, any> | null) ??
        {}),
    };
    if (data.pf !== undefined) marker["pf"] = true;
    if (data.esi !== undefined) marker["esi"] = true;
    if (data.pt !== undefined) marker["pt"] = true;
    if (data.tds !== undefined) marker["tds"] = true;
    if (data.itemizedDeductions !== undefined) {
      marker["itemized_deductions"] = data.itemizedDeductions;
      marker["other"] = true;
    } else if (
      data.other !== undefined ||
      (data.deductions !== undefined &&
        data.pf === undefined &&
        data.esi === undefined &&
        data.pt === undefined &&
        data.tds === undefined)
    ) {
      marker["other"] = true;
    }

    const { error } = await db
      .from("payslips")
      .update({
        deduction_pf: pf,
        deduction_esi: esi,
        deduction_pt: pt,
        deduction_tds: tds,
        deduction_other: other,
        total_deductions: total,
        deductions: total,
        net_pay: net,
        manual_deductions: Object.keys(marker).length > 0 ? marker : null,
      })
      .eq("id", data.payslipId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const finalizePayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "draft")
      throw new Error("Only a draft run can be finalized.");
    await assertNoPayPeriodConflicts(db, run.id);
    if (!run.calculated_at)
      throw new Error("Calculate the run before finalizing it.");

    // F36: the running month may never be finalized/published — it
    // permanently underpays once the month is still in progress.
    const { getTodayInIst } = await import("@/lib/timezone");
    const today = getTodayInIst();
    if (run.period_end >= today) {
      throw new Error(
        "This period hasn't ended yet. You can finalize it once the month is over.",
      );
    }

    const { count } = await db
      .from("payslips")
      .select("id", { count: "exact", head: true })
      .eq("payroll_run_id", run.id);
    if (!count) throw new Error("Calculate the run before finalizing it.");

    const employees = await scopeEmployees(
      db,
      run.team_id,
      run.period_start,
      run.period_end,
    );
    if (employees.length > 0) {
      const { data: modifiedAttendance } = await db
        .from("attendance_entries")
        .select("id")
        .in(
          "employee_id",
          employees.map((e) => e.id),
        )
        .gte("date", run.period_start)
        .lte("date", run.period_end)
        .gt("updated_at", run.calculated_at)
        .limit(1);

      if (modifiedAttendance && modifiedAttendance.length > 0) {
        throw new Error(
          "Attendance was modified after payroll was calculated. Please recalculate before finalizing.",
        );
      }

      // F22: catches what the updated_at check above cannot — a deleted
      // attendance row, a changed salary/statutory flag, a join/exit-date
      // edit, or a holiday-calendar change since calculation.
      const { fetchAll } = await import("@/lib/fetch-all.server");
      const empIds = employees.map((e) => e.id);
      const currentEntries = await fetchAll<{
        employee_id: string;
        date: string;
        code_id: string;
        approval_state: string;
        updated_at: string;
      }>((from, to) =>
        db
          .from("attendance_entries")
          .select("employee_id, date, code_id, approval_state, updated_at")
          .in("employee_id", empIds)
          .gte("date", run.period_start)
          .lte("date", run.period_end)
          .range(from, to),
      );
      const { data: currentHolidays } = await db
        .from("company_holidays")
        .select("date")
        .eq("is_optional", false)
        .gte("date", run.period_start)
        .lte("date", run.period_end);
      // F22: re-read the same two tables the calculate-time fingerprint
      // hashed — a Codes-screen treatment edit or a Leave-Rules edit made
      // after calculation must block finalize exactly like a deleted
      // attendance row or a salary change does.
      const [{ data: currentCodes }, { data: currentLeaveRules }] =
        await Promise.all([
          db
            .from("attendance_codes")
            .select("id, short_code, payroll_treatment, day_weight"),
          db
            .from("leave_rules")
            .select(
              "code_id, team_id, monthly_allowance, annual_quota, max_carry_forward",
            ),
        ]);
      const currentHash = await computeInputFingerprint(
        currentEntries,
        employees,
        ((currentHolidays ?? []) as any[]).map((h) => h.date as string),
        (currentCodes ?? []) as any[],
        (currentLeaveRules ?? []) as any[],
      );
      if (run.input_hash && currentHash !== run.input_hash) {
        throw new Error(
          "Attendance, salary, code treatment, leave rules or holiday data changed since payroll was calculated. Please recalculate before finalizing.",
        );
      }
    }

    const { error } = await db
      .from("payroll_runs")
      .update({ status: "finalized", finalized_at: new Date().toISOString() })
      .eq("id", run.id)
      .eq("status", "draft");
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/* ------------------------------------------------------------- publish */

async function renderPayslipPdf(
  payslip: any,
  teamName: string | null,
  companyProfile?: any,
  rule?: any,
) {
  const { buildPdf, loadLogoBytes } = await import("@/lib/pdf.server");
  const { formatMoney, PAYSLIP_DAY_COLUMNS, round2 } =
    await import("@/lib/payroll");
  const period = `${payslip.period_start} to ${payslip.period_end}`;

  const lines: any[] = [];
  const logo = await loadLogoBytes(
    companyProfile?.logo_pdf_url || companyProfile?.logo_url,
  );
  if (logo) {
    lines.push({
      kind: "image",
      jpegBytes: logo.bytes,
      width: logo.width,
      height: logo.height,
    });
    lines.push({ kind: "gap", height: 4 });
  }

  lines.push({
    kind: "text",
    text: companyProfile?.legal_name || "Company Name",
    size: 16,
    bold: true,
  });

  const addressParts = [
    companyProfile?.address_line1,
    companyProfile?.address_line2,
    companyProfile?.city,
    companyProfile?.state
      ? `${companyProfile.state} ${companyProfile.pincode ?? ""}`.trim()
      : companyProfile?.pincode,
  ].filter(Boolean);
  if (addressParts.length > 0) {
    lines.push({ kind: "text", text: addressParts.join(", "), size: 9 });
  }

  const regIds = [
    companyProfile?.cin ? `CIN: ${companyProfile.cin}` : null,
    companyProfile?.gstin ? `GSTIN: ${companyProfile.gstin}` : null,
    companyProfile?.pan ? `PAN: ${companyProfile.pan}` : null,
  ].filter(Boolean);
  if (regIds.length > 0) {
    lines.push({ kind: "text", text: regIds.join("  |  "), size: 8 });
  }

  lines.push({ kind: "gap", height: 4 });
  lines.push({
    kind: "text",
    text: companyProfile?.payslip_title || "PAYSLIP",
    size: 14,
    bold: true,
  });
  lines.push({ kind: "text", text: period, size: 10 });
  lines.push({ kind: "rule" });
  lines.push({
    kind: "text",
    text: payslip.employee_name,
    size: 13,
    bold: true,
  });
  lines.push({
    kind: "text",
    text: `Team: ${teamName || "Not assigned"}`,
    size: 10,
  });

  if (payslip.pan || payslip.uan || payslip.esi_number) {
    const ids = [
      payslip.pan ? `PAN: ${payslip.pan}` : null,
      payslip.uan ? `UAN: ${payslip.uan}` : null,
      payslip.esi_number ? `ESI No: ${payslip.esi_number}` : null,
    ]
      .filter(Boolean)
      .join("  |  ");
    lines.push({ kind: "text", text: ids, size: 9 });
  }

  lines.push({ kind: "gap", height: 8 });
  lines.push({
    kind: "text",
    text: "Attendance breakdown",
    size: 11,
    bold: true,
  });

  for (const column of PAYSLIP_DAY_COLUMNS) {
    if (
      column.key === "late_arrivals" &&
      companyProfile?.show_late_arrivals === false
    )
      continue;
    if (
      column.key === "comp_off_days" &&
      companyProfile?.show_comp_off === false
    )
      continue;

    lines.push({
      kind: "text",
      text: `${column.label.padEnd(24, ".")} ${Number(payslip[column.key] ?? 0)}`,
      size: 10,
      indent: 8,
    });
  }

  lines.push({ kind: "rule" });
  lines.push({ kind: "text", text: "Earnings", size: 11, bold: true });
  lines.push({
    kind: "text",
    text: `Base salary${" ".repeat(13)} ₹ ${formatMoney(Number(payslip.base_salary))}`,
    size: 10,
    indent: 8,
  });
  lines.push({
    kind: "text",
    text: `Gross pay${" ".repeat(15)} ₹ ${formatMoney(Number(payslip.gross_pay))}`,
    size: 10,
    indent: 8,
  });
  if (payslip.basic_wage !== null && payslip.basic_wage !== undefined) {
    lines.push({
      kind: "text",
      text: `Basic Wage${" ".repeat(14)} ₹ ${formatMoney(Number(payslip.basic_wage))}`,
      size: 10,
      indent: 8,
    });
    const hraRate = rule?.hra_percentage ?? 40;
    const hra = round2((Number(payslip.basic_wage) * hraRate) / 100);
    if (hra > 0) {
      lines.push({
        kind: "text",
        text: `HRA${" ".repeat(21)} ₹ ${formatMoney(hra)}`,
        size: 10,
        indent: 8,
      });
    }
    const specialAllowance = Math.max(
      0,
      round2(Number(payslip.gross_pay) - Number(payslip.basic_wage) - hra),
    );
    if (specialAllowance > 0) {
      lines.push({
        kind: "text",
        text: `Special Allowance${" ".repeat(7)} ₹ ${formatMoney(specialAllowance)}`,
        size: 10,
        indent: 8,
      });
    }
  }

  lines.push({ kind: "rule" });
  lines.push({
    kind: "text",
    text: "Statutory Deductions",
    size: 11,
    bold: true,
  });
  const isPreStatutory =
    (payslip as any).basic_wage === null ||
    (payslip as any).basic_wage === undefined;
  if (isPreStatutory) {
    lines.push({
      kind: "text",
      text: "Statutory components: N/A (Pre-statutory record)",
      size: 10,
      indent: 8,
    });
  } else {
    lines.push({
      kind: "text",
      text: `Provident Fund (PF)${" ".repeat(5)} ₹ ${formatMoney(Number(payslip.deduction_pf ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `ESI${" ".repeat(21)} ₹ ${formatMoney(Number(payslip.deduction_esi ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Professional Tax (PT)${" ".repeat(3)} ₹ ${formatMoney(Number(payslip.deduction_pt ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `TDS (Income Tax)${" ".repeat(8)} ₹ ${formatMoney(Number(payslip.deduction_tds ?? 0))}`,
      size: 10,
      indent: 8,
    });
  }
  const itemizedList = (payslip.manual_deductions as any)?.itemized_deductions;
  if (Array.isArray(itemizedList) && itemizedList.length > 0) {
    for (const item of itemizedList) {
      if (Number(item.amount) > 0) {
        const itemLabel = String(item.name || "Deduction").padEnd(24, " ");
        lines.push({
          kind: "text",
          text: `${itemLabel} ₹ ${formatMoney(Number(item.amount))}`,
          size: 10,
          indent: 8,
        });
      }
    }
  } else if (Number(payslip.deduction_other ?? 0) > 0) {
    const otherLabel = (
      companyProfile?.other_deductions_label || "Other Deductions"
    ).padEnd(24, " ");
    lines.push({
      kind: "text",
      text: `${otherLabel} ₹ ${formatMoney(Number(payslip.deduction_other ?? 0))}`,
      size: 10,
      indent: 8,
    });
  }
  lines.push({
    kind: "text",
    text: `Total Deductions${" ".repeat(8)} ₹ ${formatMoney(Number(payslip.total_deductions ?? payslip.deductions ?? 0))}`,
    size: 10,
    indent: 8,
    bold: true,
  });

  lines.push({ kind: "gap", height: 6 });
  lines.push({
    kind: "text",
    text: `Net pay ₹ ${formatMoney(Number(payslip.net_pay))}`,
    size: 13,
    bold: true,
    indent: 8,
  });

  if (companyProfile?.signatory_name) {
    lines.push({ kind: "gap", height: 12 });
    lines.push({
      kind: "text",
      text: `Authorized Signatory: ${companyProfile.signatory_name} (${companyProfile.signatory_designation || "HR Operations"})`,
      size: 9,
    });
  }

  lines.push({ kind: "gap", height: 8 });
  lines.push({
    kind: "text",
    text:
      companyProfile?.payslip_disclaimer ||
      "Computer generated payslip. No signature required.",
    size: 8,
  });
  return buildPdf(lines);
}

export const publishPayrollRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing run.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requireHr(context);
    const db = await admin();
    const run = await loadRun(db, data.runId);
    if (run.status !== "finalized")
      throw new Error("Finalize the run before publishing it.");
    await assertNoPayPeriodConflicts(db, run.id);

    const { data: payslips } = await db
      .from("payslips")
      .select("*")
      .eq("payroll_run_id", run.id);
    if (!payslips || payslips.length === 0)
      throw new Error("This run has no payslips.");

    const [{ data: teams }, { data: employees }, { data: liveProfile }] =
      await Promise.all([
        db.from("teams").select("id, name"),
        db.from("employees").select("id, team_id"),
        db.from("company_profile").select("*").eq("id", 1).maybeSingle(),
      ]);
    // F23: render from the run's own snapshot, taken at creation time, so a
    // Settings edit after the run was created (e.g. a relabeled deduction)
    // never changes an already-created run's payslip PDFs. Runs created
    // before this snapshot field existed fall back to the live profile.
    const snapshotProfile = (run.rule_snapshot as any)?.companyProfile;
    const profile =
      snapshotProfile !== undefined ? snapshotProfile : liveProfile;
    const teamById = new Map(
      ((teams ?? []) as any[]).map((t) => [t.id as string, t.name as string]),
    );
    const teamOf = new Map(
      ((employees ?? []) as any[]).map((e) => [
        e.id as string,
        e.team_id as string | null,
      ]),
    );

    // Generate and upload PDFs concurrently in batches of 10
    const uploaded: { id: string; path: string }[] = [];
    const UPLOAD_CHUNK = 10;
    for (let i = 0; i < payslips.length; i += UPLOAD_CHUNK) {
      const chunk = payslips.slice(i, i + UPLOAD_CHUNK);
      const chunkResults = await Promise.all(
        chunk.map(async (payslip: any) => {
          const teamId = teamOf.get(payslip.employee_id) ?? null;
          const teamRule = ruleFor(run.rule_snapshot, teamId);
          const bytes = await renderPayslipPdf(
            payslip,
            teamId ? (teamById.get(teamId) ?? null) : null,
            profile,
            teamRule,
          );
          const path = `${payslip.employee_id}/${run.id}.pdf`;
          const { error } = await db.storage
            .from("payslips")
            .upload(path, bytes, {
              contentType: "application/pdf",
              upsert: true,
            });
          if (error)
            throw new Error(
              `Could not generate payslip PDFs: ${error.message}`,
            );
          return { id: payslip.id, path };
        }),
      );
      uploaded.push(...chunkResults);
    }

    // Update payslip records in parallel chunks of 15
    for (let i = 0; i < uploaded.length; i += 15) {
      const chunk = uploaded.slice(i, i + 15);
      await Promise.all(
        chunk.map((item) =>
          db.from("payslips").update({ pdf_url: item.path }).eq("id", item.id),
        ),
      );
    }

    const { error } = await db
      .from("payroll_runs")
      .update({ status: "published", published_at: new Date().toISOString() })
      .eq("id", run.id)
      .eq("status", "finalized");
    if (error) throw new Error(error.message);

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: context.userId,
      action: "publish_payroll_run",
      entityType: "payroll_runs",
      entityId: run.id,
      metadata: {
        runId: run.id,
        periodStart: run.period_start,
        periodEnd: run.period_end,
        payslipCount: payslips.length,
      },
    });

    const period = monthLabel(run.period_start.slice(0, 7));
    const { notify } = await import("@/lib/notify.server");

    // Batch query employee user IDs to eliminate N+1 queries
    const empIds = Array.from(
      new Set((payslips as any[]).map((p) => p.employee_id)),
    );
    const { data: empUsers } = await db
      .from("employees")
      .select("id, user_id")
      .in("id", empIds);
    const userIdByEmp = new Map(
      ((empUsers ?? []) as any[]).map((u) => [
        u.id as string,
        u.user_id as string | null,
      ]),
    );

    const notifications = (payslips as any[]).map((payslip) => ({
      userId: userIdByEmp.get(payslip.employee_id) ?? null,
      type: "payslip_published",
      entityType: "payslip",
      entityId: payslip.id as string,
      message: `Your payslip for ${period} has been published.`,
    }));

    await notify(db, notifications);

    return { ok: true as const, count: uploaded.length, period };
  });

/* ------------------------------------------------------------ download */

export const payslipDownloadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { payslipId: string }) => {
    if (!input?.payslipId) throw new Error("Missing payslip.");
    return { payslipId: String(input.payslipId) };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const [{ data: roleRows }, { data: me }] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", userId),
      supabase
        .from("employees")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
    const isHr = roles.includes("hr_admin");

    const db = await admin();
    const { data: payslip } = await db
      .from("payslips")
      .select("id, employee_id, pdf_url, payroll_run_id")
      .eq("id", data.payslipId)
      .maybeSingle();
    if (!payslip || !(payslip as any).pdf_url)
      throw new Error("This payslip isn't published yet.");

    const run = await loadRun(db, (payslip as any).payroll_run_id);
    const isOwner = me?.id && (payslip as any).employee_id === me.id;
    if (!isHr && !(isOwner && run.status === "published"))
      throw new Error("You can't open this payslip.");

    // F5: audit log HR reading another employee's statutory payroll document
    if (isHr && !isOwner) {
      const { recordAuditLog } = await import("@/lib/security");
      await recordAuditLog(db, {
        actorUserId: userId,
        action: "read_employee_payslip",
        entityType: "payslips",
        entityId: data.payslipId,
        metadata: {
          employeeId: (payslip as any).employee_id,
          payrollRunId: (payslip as any).payroll_run_id,
        },
      });
    }

    const { data: signed, error } = await db.storage
      .from("payslips")
      .createSignedUrl((payslip as any).pdf_url as string, 120);
    if (error || !signed) throw new Error("Could not open the payslip.");
    return { url: signed.signedUrl };
  });
