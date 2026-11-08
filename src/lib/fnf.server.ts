import {
  computeCompletedYears,
  computeGratuity,
  computeLeaveEncashment,
  computeNoticeRecovery,
  computeNoticeShortfall,
  computeFnfSettlement,
  DEFAULT_FNF_SETTINGS,
  alumniAccessUntil,
  isArchivedStatus,
  resolveDivisor,
  round2,
} from "@/lib/fnf";
import {
  buildCodeTreatmentsSnapshot,
  buildSnapshot,
  computePayslip,
  ruleFor,
} from "@/lib/payroll";
import type { CodeTreatmentMap, PayrollTreatment } from "@/lib/attendance";
import { monthStart, monthEnd, isoDate } from "@/lib/month";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

// Plain F&F settlement calculation. It takes the database client as its first
// argument and never reads the environment (REM-007 D1/D2), so unit tests drive
// it with the in-memory client.

/**
 * REM-019 (SRV-28): the scaffold step of initiateOffboarding. Re-running it
 * for the same employee updates the draft in place. `prepared_by_user_id` is
 * part of that update; the existing preparation no longer covers a changed
 * offboarding, so the four-eyes step must be taken again.
 */
export async function upsertOffboardingSettlementCore(
  db: AdminClient,
  input: {
    employee_id: string;
    resignation_date: string;
    last_working_day: string;
    exit_reason: string | null;
    notice_period_days: number;
  },
): Promise<{ id: string }> {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .upsert(
      {
        employee_id: input.employee_id,
        status: "draft",
        resignation_date: input.resignation_date,
        last_working_day: input.last_working_day,
        exit_reason: input.exit_reason,
        notice_required_days: input.notice_period_days,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id" },
    )
    .select("id")
    .single();
  if (setErr) throw new Error(setErr.message);
  return settlement as { id: string };
}

/**
 * F46: factored out of calculateFnfDraft's handler so finalizeAndSettleFnfCore
 * can recompute-and-compare against the stored draft using the *same* `db`
 * it was given (an in-memory test double in unit tests, the real admin
 * client in production) instead of each caller reaching for its own
 * ambient/module-level client.
 */
/**
 * Figures the HR user has just entered on the draft form. They take effect in the
 * computation, not only in the saved row (REM-019, SRV-01/SRV-02).
 */
export type FnfDraftOverrides = {
  noticeWaived?: boolean;
  gratuityWaived?: boolean;
  settlementTds?: number;
};

export async function calculateFnfDraftCore(
  db: AdminClient,
  settlementId: string,
  overrides: FnfDraftOverrides = {},
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", settlementId)
    .single();
  if (setErr) throw new Error(setErr.message);

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", settlement.employee_id)
    .single();
  if (empErr) throw new Error(empErr.message);

  const { data: fnfSettings } = await db
    .from("fnf_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  const settings = fnfSettings ?? DEFAULT_FNF_SETTINGS;

  const { data: clearances } = await db
    .from("fnf_clearances")
    .select("*")
    .eq("settlement_id", settlement.id);

  // F38: summing every leave_balances row for the employee double-counted
  // a day carried into the next year (once in that year's closing balance,
  // once as the next year's carried-forward) and included lapsed years.
  // A day is only ever "current" in the calendar year of the exit date —
  // use only that year's row per code (F15's composite key).
  const exitYear = Number(settlement.last_working_day.slice(0, 4));
  const { data: leaveBal } = await db
    .from("leave_balances")
    .select("accrued_days, used_days, carried_forward_days")
    .eq("employee_id", employee.id)
    .eq("year", exitYear);

  const totalLeaveBalance = (leaveBal ?? []).reduce(
    (sum, b) =>
      sum +
      Number(b.accrued_days || 0) +
      Number(b.carried_forward_days || 0) -
      Number(b.used_days || 0),
    0,
  );

  // Fetch salary rules and resolve the employee's team rule (O2)
  const { data: salaryRules } = await db.from("salary_rules").select("*");
  const ruleSnapshot = buildSnapshot(salaryRules ?? []);
  const employeeRule = ruleFor(ruleSnapshot, employee.team_id);
  const basicPercentage = employeeRule.basic_percentage;
  const standardDays = employeeRule.standard_days_per_period;

  const baseSalary = Number(employee.base_salary || 0);
  const basicWage = round2((baseSalary * basicPercentage) / 100);

  // 1. Notice period calculation
  const resDate = new Date(settlement.resignation_date + "T00:00:00Z");
  const lwdDate = new Date(settlement.last_working_day + "T00:00:00Z");
  const servedDays = Math.max(
    0,
    Math.floor(
      (lwdDate.getTime() - resDate.getTime()) / (1000 * 60 * 60 * 24),
    ) + 1,
  );
  const requiredDays =
    settlement.notice_required_days || settings.default_notice_days;
  const shortfallDays = computeNoticeShortfall(requiredDays, servedDays);

  const divisor = resolveDivisor({
    divisorType: settings.encashment_divisor as any,
    standardDays,
    calendarDaysInMonth: standardDays,
  });

  const noticeRecovery = computeNoticeRecovery({
    grossSalary: baseSalary,
    shortfallDays,
    divisor,
    waived: settlement.notice_waived,
  });

  // 2. Gratuity calculation
  const { completedYears, roundedYears } = computeCompletedYears(
    employee.join_date,
    settlement.last_working_day,
  );
  const gratuity = computeGratuity({
    basicWage,
    completedYears,
    roundedYears,
    minYears: Number(settings.gratuity_min_years),
    statutoryCap: Number(settings.gratuity_statutory_cap),
    daysMultiplier: settings.gratuity_days_multiplier,
    monthDivisor: settings.gratuity_month_divisor,
    forceWaiveTenure: settlement.gratuity_waived,
  });

  // 3. Prorated salary for exit month up to LWD (O1: Single source for exit month)
  // Check whether an issued payslip in a finalized/published payroll run covers the exit period up to LWD
  const { data: lockedRuns } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", settlement.last_working_day)
    .gte("period_end", settlement.last_working_day)
    .in("status", ["finalized", "published"]);

  let lockedSlip: any = null;
  if (lockedRuns && lockedRuns.length > 0) {
    const { data: slip } = await db
      .from("payslips")
      .select("id")
      .eq("employee_id", employee.id)
      .in(
        "payroll_run_id",
        lockedRuns.map((r: any) => r.id),
      )
      .maybeSingle();
    lockedSlip = slip;
  }

  const exitMonthAlreadyPaid = Boolean(lockedSlip);

  // F25/D1: the exit month's pay used to be a flat
  // min(standardDays, day-of-LWD)/standardDays fraction of base, with no
  // regard for Loss of Pay or unpaid leave in that stretch — unlike every
  // other month, which goes through computePayslip. Feed it the same
  // attendance and code-treatment inputs calculatePayrollRun uses so the
  // exit month is priced identically to a normal payroll month.
  let proratedPayableDays = 0;
  let proratedSalary = 0;
  if (!exitMonthAlreadyPaid) {
    const monthKey = settlement.last_working_day.slice(0, 7);
    const exitMonthStart = isoDate(monthStart(monthKey));
    const exitMonthEndFull = isoDate(monthEnd(monthKey));
    const scopeStart =
      employee.join_date > exitMonthStart ? employee.join_date : exitMonthStart;
    const scopedDays = Math.max(
      0,
      Math.round(
        (Date.parse(`${settlement.last_working_day}T00:00:00Z`) -
          Date.parse(`${scopeStart}T00:00:00Z`)) /
          86_400_000,
      ) + 1,
    );
    const fullPeriod =
      scopeStart === exitMonthStart &&
      settlement.last_working_day === exitMonthEndFull;

    const { data: exitMonthCodes } = await db
      .from("attendance_codes")
      .select("id, short_code, payroll_treatment, day_weight");
    const codeTreatmentMap: CodeTreatmentMap = {};
    for (const c of buildCodeTreatmentsSnapshot(
      (exitMonthCodes ?? []) as any[],
    )) {
      codeTreatmentMap[c.shortCode] = {
        treatment: c.treatment as PayrollTreatment,
        ...(c.weight != null ? { weight: c.weight } : {}),
      };
    }
    const shortById = new Map(
      ((exitMonthCodes ?? []) as any[]).map((c) => [
        c.id as string,
        c.short_code as string,
      ]),
    );

    const { data: exitMonthEntries } = await db
      .from("attendance_entries")
      .select("code_id, approval_state")
      .eq("employee_id", employee.id)
      .gte("date", scopeStart)
      .lte("date", settlement.last_working_day);
    const approvedCodes = (exitMonthEntries ?? [])
      .filter((e: any) => e.approval_state === "approved")
      .map((e: any) => shortById.get(e.code_id))
      .filter((c): c is string => Boolean(c));

    const exitMonthSlip = computePayslip({
      approvedCodes,
      scopedDays,
      baseSalary,
      rule: employeeRule,
      isPfEligible: employee.is_pf_eligible,
      pfCapped: employee.pf_capped,
      isEsiEligible: employee.is_esi_eligible,
      codeTreatmentMap,
      fullPeriod,
    });
    proratedPayableDays = exitMonthSlip.payable_days;
    proratedSalary = exitMonthSlip.gross_pay;
  }

  // 4. Leave encashment
  const encashmentWageBasis =
    settings.encashment_wage_basis === "gross_salary" ? baseSalary : basicWage;
  const leaveEncashment = computeLeaveEncashment({
    encashedDays: totalLeaveBalance,
    wageBasisAmount: encashmentWageBasis,
    divisor,
  });

  // 5. Total clearances recovery
  const assetRecovery = (clearances ?? []).reduce(
    (sum, c) => sum + Number(c.recovery_amount || 0),
    0,
  );

  // 6. TDS: current monthly TDS or 0
  const settlementTds = Number(employee.monthly_tds || 0);

  // 7. Overall settlement numbers
  const totals = computeFnfSettlement({
    proratedSalary,
    leaveEncashment,
    gratuity,
    noticeRecovery,
    assetRecovery,
    settlementTds,
  });

  return {
    settlement_id: settlement.id,
    employee_id: employee.id,
    employee_name: employee.name,
    resignation_date: settlement.resignation_date,
    last_working_day: settlement.last_working_day,
    served_days: servedDays,
    required_notice_days: requiredDays,
    shortfall_days: shortfallDays,
    notice_recovery_amount: noticeRecovery,
    notice_waived: settlement.notice_waived,
    completed_years: roundedYears,
    gratuity_amount: gratuity,
    gratuity_waived: settlement.gratuity_waived,
    prorated_payable_days: proratedPayableDays,
    prorated_salary_amount: proratedSalary,
    exit_month_already_paid: exitMonthAlreadyPaid,
    basic_percentage: basicPercentage,
    standard_days: standardDays,
    total_leave_balance: totalLeaveBalance,
    leave_encashment_amount: leaveEncashment,
    asset_recovery_amount: assetRecovery,
    settlement_tds: settlementTds,
    gross_settlement: totals.grossSettlement,
    net_settlement: totals.netSettlement,
    recovery_demand_amount: totals.recoveryDemandAmount,
    total_earnings: totals.totalEarnings,
    total_recoveries: totals.totalRecoveries,
    clearances: clearances ?? [],
  };
}
