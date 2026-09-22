import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { monthRange, monthLabel } from "@/lib/month";
import {
  buildSnapshot,
  computePayslip,
  isWeekOff,
  round2,
  ruleFor,
  type RuleSnapshot,
  type SalaryRule,
} from "@/lib/payroll";
import type { Role } from "@/lib/roles";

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
    const { from, to } = monthRange(data.month);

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
        // Statutory + calendar parameters were previously dropped from the
        // snapshot, so every run silently used hardcoded PF/ESI defaults and a
        // five-day week-off pattern regardless of configuration.
        pf_rate_percentage: num(r.pf_rate_percentage),
        pf_wage_ceiling: num(r.pf_wage_ceiling),
        esi_rate_percentage: num(r.esi_rate_percentage),
        esi_wage_ceiling: num(r.esi_wage_ceiling),
        week_off_pattern: r.week_off_pattern ?? null,
        custom_week_off_days: Array.isArray(r.custom_week_off_days)
          ? r.custom_week_off_days.map((d: unknown) => Number(d))
          : null,
      })) as SalaryRule[],
    );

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
    if (error) throw new Error(error.message);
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
      const { error } = await db.from("payroll_run_overrides").insert({
        payroll_run_id: data.runId,
        employee_id: data.employeeId,
        kind: "missing_salary",
        overridden_by: employeeId,
        note: data.note ?? "Zero/unpaid salary authorized by HR",
      });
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
      .select("id, short_code");
    const shortById = new Map(
      ((codes ?? []) as any[]).map((c) => [
        c.id as string,
        c.short_code as string,
      ]),
    );

    const { data: entries } = await db
      .from("attendance_entries")
      .select("employee_id, date, code_id, approval_state")
      .in(
        "employee_id",
        employees.map((e) => e.id),
      )
      .gte("date", run.period_start)
      .lte("date", run.period_end);

    const byEmployee = new Map<string, string[]>();
    const datesMarkedByEmployee = new Map<string, Set<string>>();
    for (const entry of (entries ?? []) as any[]) {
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

    // keep any manual deductions already entered on a draft payslip
    const { data: previous } = await db
      .from("payslips")
      .select(
        "employee_id, deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, deductions",
      )
      .eq("payroll_run_id", run.id);
    const manualDeductionsByEmployee = new Map<string, any>(
      ((previous ?? []) as any[]).map((p) => [
        p.employee_id as string,
        {
          pf:
            p.deduction_pf !== null && p.deduction_pf !== undefined
              ? Number(p.deduction_pf)
              : undefined,
          esi:
            p.deduction_esi !== null && p.deduction_esi !== undefined
              ? Number(p.deduction_esi)
              : undefined,
          pt:
            p.deduction_pt !== null && p.deduction_pt !== undefined
              ? Number(p.deduction_pt)
              : undefined,
          tds:
            p.deduction_tds !== null && p.deduction_tds !== undefined
              ? Number(p.deduction_tds)
              : undefined,
          other:
            p.deduction_other !== null && p.deduction_other !== undefined
              ? Number(p.deduction_other)
              : undefined,
          deductions:
            p.deductions !== null && p.deductions !== undefined
              ? Number(p.deductions)
              : undefined,
        },
      ]),
    );

    const snapshot = (run.rule_snapshot ?? null) as RuleSnapshot | null;

    const runYear = parseInt(run.period_start.slice(0, 4), 10);
    const { data: balanceRows } = await db
      .from("leave_balances")
      .select(
        "employee_id, carried_forward_days, accrued_days, used_days, code_id",
      )
      .eq("year", runYear);

    const clCodeId = [...shortById.entries()].find(
      ([_, short]) => short === "CL",
    )?.[0];
    const balanceByEmployee = new Map<
      string,
      { totalEarned: number; used: number }
    >();
    for (const b of (balanceRows ?? []) as any[]) {
      if (clCodeId && b.code_id && b.code_id !== clCodeId) continue;
      const existing = balanceByEmployee.get(b.employee_id);
      if (existing && !b.code_id) continue;
      const totalEarned =
        Number(b.carried_forward_days ?? 0) + Number(b.accrued_days ?? 0);
      const used = Number(b.used_days ?? 0);
      balanceByEmployee.set(b.employee_id, { totalEarned, used });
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
        const currentRunCL = codes.filter((c) => c === "CL").length;
        const priorUsed = Math.max(0, empBalance.used - currentRunCL);
        availableLeaveBalance = Math.max(0, empBalance.totalEarned - priorUsed);
      }

      const breakdown = computePayslip({
        approvedCodes: codes,
        scopedDays,
        baseSalary: Number(employee.base_salary ?? 0),
        rule: ruleFor(snapshot, employee.team_id),
        ...(availableLeaveBalance !== undefined
          ? { availableLeaveBalance }
          : {}),
        isPfEligible: employee.is_pf_eligible,
        pfCapped: employee.pf_capped,
        isEsiEligible: employee.is_esi_eligible,
        monthlyTds: Number(employee.monthly_tds ?? 0),
        manualDeductions: prevDeductions,
        deductions: prevDeductions?.deductions,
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
      };
    });

    await db.from("payslips").delete().eq("payroll_run_id", run.id);
    const { error } = await db.from("payslips").insert(rows as any);
    if (error) throw new Error(error.message);

    return { ok: true as const, count: rows.length };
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
    }) => {
      if (!input?.payslipId) throw new Error("Missing payslip.");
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

    if (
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
    const net = round2(gross - total);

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
    if (!run.calculated_at)
      throw new Error("Calculate the run before finalizing it.");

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
) {
  const { buildPdf } = await import("@/lib/pdf.server");
  const { formatMoney, PAYSLIP_DAY_COLUMNS } = await import("@/lib/payroll");
  const period = `${payslip.period_start} to ${payslip.period_end}`;

  const lines: any[] = [
    {
      kind: "text",
      text: companyProfile?.legal_name || "Company Name",
      size: 16,
      bold: true,
    },
  ];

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
    text: `Base salary${" ".repeat(13)} ${formatMoney(Number(payslip.base_salary))}`,
    size: 10,
    indent: 8,
  });
  lines.push({
    kind: "text",
    text: `Gross pay${" ".repeat(15)} ${formatMoney(Number(payslip.gross_pay))}`,
    size: 10,
    indent: 8,
  });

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
      text: `Provident Fund (PF)${" ".repeat(5)} ${formatMoney(Number(payslip.deduction_pf ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `ESI${" ".repeat(21)} ${formatMoney(Number(payslip.deduction_esi ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `Professional Tax (PT)${" ".repeat(3)} ${formatMoney(Number(payslip.deduction_pt ?? 0))}`,
      size: 10,
      indent: 8,
    });
    lines.push({
      kind: "text",
      text: `TDS (Income Tax)${" ".repeat(8)} ${formatMoney(Number(payslip.deduction_tds ?? 0))}`,
      size: 10,
      indent: 8,
    });
  }
  if (Number(payslip.deduction_other ?? 0) > 0) {
    const otherLabel = (
      companyProfile?.other_deductions_label || "Other Deductions"
    ).padEnd(24, " ");
    lines.push({
      kind: "text",
      text: `${otherLabel} ${formatMoney(Number(payslip.deduction_other ?? 0))}`,
      size: 10,
      indent: 8,
    });
  }
  lines.push({
    kind: "text",
    text: `Total Deductions${" ".repeat(8)} ${formatMoney(Number(payslip.total_deductions ?? payslip.deductions ?? 0))}`,
    size: 10,
    indent: 8,
    bold: true,
  });

  lines.push({ kind: "gap", height: 6 });
  lines.push({
    kind: "text",
    text: `Net pay ${formatMoney(Number(payslip.net_pay))}`,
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

    const { data: payslips } = await db
      .from("payslips")
      .select("*")
      .eq("payroll_run_id", run.id);
    if (!payslips || payslips.length === 0)
      throw new Error("This run has no payslips.");

    const [{ data: teams }, { data: employees }, { data: profile }] =
      await Promise.all([
        db.from("teams").select("id, name"),
        db.from("employees").select("id, team_id"),
        db.from("company_profile").select("*").eq("id", 1).maybeSingle(),
      ]);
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
          const bytes = await renderPayslipPdf(
            payslip,
            teamId ? (teamById.get(teamId) ?? null) : null,
            profile,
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

    const { data: signed, error } = await db.storage
      .from("payslips")
      .createSignedUrl((payslip as any).pdf_url as string, 120);
    if (error || !signed) throw new Error("Could not open the payslip.");
    return { url: signed.signedUrl };
  });
