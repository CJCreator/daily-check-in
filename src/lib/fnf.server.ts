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
  esiContractualWageFor,
  isWeekOff,
  ruleFor,
} from "@/lib/payroll";
import type { CodeTreatmentMap, PayrollTreatment } from "@/lib/attendance";
import { monthStart, monthEnd, isoDate } from "@/lib/month";
import {
  holidayDatesForEmployee,
  payrollCalendarForEmployee,
} from "@/lib/holidays";
import { dbError } from "@/lib/server-utils.server";
import { holdsAtLeast, ROLE_KEYS, type RoleKey } from "@/lib/permissions";
import type { PtWorkLocation } from "@/lib/professional-tax";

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
        // SRV-28: a re-run changes the offboarding, so an earlier preparation no longer covers it.
        prepared_by_user_id: null,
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
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");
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
  noticeWaived?: boolean | undefined;
  gratuityWaived?: boolean | undefined;
  settlementTds?: number | undefined;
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
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("*")
    .eq("id", settlement.employee_id)
    .single();
  if (empErr) throw dbError(empErr, "Could not load employee details.");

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
  // Ticket 09: Comp-Off days (CCL / is_comp_off_credit_target) are strictly
  // excluded from leave encashment calculations.
  const exitYear = Number(settlement.last_working_day.slice(0, 4));
  const { data: allCodes } = await db
    .from("attendance_codes")
    .select("id, short_code, is_comp_off_credit_target");
  const compOffCodeIds = new Set(
    (allCodes ?? [])
      .filter((c: any) => c.is_comp_off_credit_target || c.short_code === "CCL")
      .map((c: any) => c.id),
  );

  const { data: leaveBal } = await db
    .from("leave_balances")
    .select("code_id, accrued_days, used_days, carried_forward_days")
    .eq("employee_id", employee.id)
    .eq("year", exitYear);

  const totalLeaveBalance = (leaveBal ?? []).reduce((sum, b: any) => {
    if (b.code_id && compOffCodeIds.has(b.code_id)) {
      return sum;
    }
    return (
      sum +
      Number(b.accrued_days || 0) +
      Number(b.carried_forward_days || 0) -
      Number(b.used_days || 0)
    );
  }, 0);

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
  // SRV-07: an explicit 0 contractual notice is a real value, not "unset".
  const requiredDays =
    settlement.notice_required_days ?? settings.default_notice_days;
  const shortfallDays = computeNoticeShortfall(requiredDays, servedDays);

  const divisor = resolveDivisor({
    divisorType: settings.encashment_divisor as any,
    standardDays,
    calendarDaysInMonth: standardDays,
  });

  // SRV-01: a waiver entered on the form applies to this save, not the previous one.
  const noticeWaived = overrides.noticeWaived ?? settlement.notice_waived;
  const gratuityWaived = overrides.gratuityWaived ?? settlement.gratuity_waived;

  const noticeRecovery = computeNoticeRecovery({
    grossSalary: baseSalary,
    shortfallDays,
    divisor,
    waived: noticeWaived,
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
    forceWaiveTenure: gratuityWaived,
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
  let exitMonthSlip: any = null;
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
      .select("date, code_id, approval_state")
      .eq("employee_id", employee.id)
      .gte("date", scopeStart)
      .lte("date", settlement.last_working_day);
    const approvedEntries = (exitMonthEntries ?? []).filter(
      (e: any) => e.approval_state === "approved",
    );
    const approvedCodes = approvedEntries
      .map((e: any) => shortById.get(e.code_id))
      .filter((c): c is string => Boolean(c));

    // SRV-03: payroll adds the implicit PH (holiday) and WO (week-off) codes for
    // unmarked days (calculatePayrollRun, payroll.functions.ts). Without them
    // every unmarked weekend in the exit month was priced as Loss of Pay.
    const { data: exitMonthHolidays } = await db
      .from("company_holidays")
      .select("date, location_id")
      .eq("is_optional", false)
      .gte("date", exitMonthStart)
      .lte("date", exitMonthEndFull);
    const holidayRows = ((exitMonthHolidays ?? []) as any[]).map((h) => ({
      date: h.date as string,
      location_id: (h.location_id ?? null) as string | null,
    }));
    const periodDates: string[] = [];
    for (
      let ms = Date.parse(`${exitMonthStart}T00:00:00Z`);
      ms <= Date.parse(`${exitMonthEndFull}T00:00:00Z`);
      ms += 86_400_000
    ) {
      periodDates.push(new Date(ms).toISOString().slice(0, 10));
    }
    const calendar = payrollCalendarForEmployee({
      periodDates,
      start: scopeStart,
      countUntil: settlement.last_working_day,
      markedDates: new Set(approvedEntries.map((e: any) => e.date as string)),
      holidayDates: holidayDatesForEmployee(holidayRows, employee.location_id),
      isWeekOff: (d) =>
        isWeekOff(
          d,
          employeeRule.week_off_pattern,
          employeeRule.custom_week_off_days,
        ),
    });

    // W2-6: Professional Tax follows the state of the employee's work location, the same as a
    // payroll run. No location reads as null (company default, flagged for HR to fix).
    let workLocation: PtWorkLocation = null;
    if (employee.location_id) {
      const { data: loc, error: locErr } = await db
        .from("locations")
        .select("id, state")
        .eq("id", employee.location_id)
        .maybeSingle();
      if (locErr) throw dbError(locErr, "Could not load the work location.");
      workLocation = { state: (loc as any)?.state ?? null };
    }

    // ESI coverage is decided on the contractual wage at the start of the ESI Contribution Period
    // (or at joining), never on this month's gross, the same as a payroll run.
    const { data: salaryHistoryRows, error: historyErr } = await db
      .from("employee_salary_history")
      .select("effective_from, base_salary")
      .eq("employee_id", employee.id);
    if (historyErr) throw dbError(historyErr, "Could not load salary history.");
    const esiContractualWage = esiContractualWageFor({
      periodEnd: exitMonthEndFull,
      joinDate: employee.join_date ?? null,
      defaultBaseSalary: baseSalary,
      salaryHistory: ((salaryHistoryRows ?? []) as any[]).map((r) => ({
        effective_from: String(r.effective_from),
        base_salary: Number(r.base_salary),
      })),
    });

    exitMonthSlip = computePayslip({
      approvedCodes: [...approvedCodes, ...calendar.implicitCodes],
      scopedDays,
      baseSalary,
      rule: employeeRule,
      isPfEligible: employee.is_pf_eligible,
      pfCapped: employee.pf_capped,
      isEsiEligible: employee.is_esi_eligible,
      esiContractualWage,
      workLocation,
      // The PF wage ceiling depends on the period's dates (src/lib/epf-ceiling.ts).
      periodStart: periodDates[0],
      periodEnd: periodDates[periodDates.length - 1],
      codeTreatmentMap,
      fullPeriod,
      calendarDaysInPeriod: periodDates.length,
      workingDaysInPeriod: calendar.workingDaysInPeriod,
      periodMonth: parseInt(monthKey.slice(5, 7), 10),
      gender: (employee as any).gender ?? null,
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
  // SRV-02: an HR override entered on the form replaces the monthly TDS for this draft.
  const settlementTds =
    overrides.settlementTds ?? Number(employee.monthly_tds || 0);

  // 7. Overall settlement numbers
  const totals = computeFnfSettlement({
    proratedSalary,
    leaveEncashment,
    gratuity,
    noticeRecovery,
    assetRecovery,
    settlementTds,
  });

  let preparerName: string | null = null;
  if (settlement.prepared_by_user_id) {
    const { data: prepEmp } = await db
      .from("employees")
      .select("name")
      .eq("user_id", settlement.prepared_by_user_id)
      .maybeSingle();
    preparerName = prepEmp?.name ?? settlement.prepared_by_user_id;
  }

  return {
    settlement_id: settlement.id,
    employee_id: employee.id,
    employee_name: employee.name,
    prepared_by_user_id: settlement.prepared_by_user_id ?? null,
    preparer_name: preparerName,
    resignation_date: settlement.resignation_date,
    last_working_day: settlement.last_working_day,
    served_days: servedDays,
    required_notice_days: requiredDays,
    shortfall_days: shortfallDays,
    notice_recovery_amount: noticeRecovery,
    notice_waived: noticeWaived,
    completed_years: roundedYears,
    gratuity_amount: gratuity,
    gratuity_waived: gratuityWaived,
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
    exit_month_payslip: exitMonthSlip,
  };
}

/**
 * REM-019 review 3: the TDS a saved draft carries, as an override for the
 * preview. `settlement_tds` is NOT NULL in the schema, so the stored figure is
 * always a number and is read back as the override the draft was saved with.
 */
export function tdsOverrideFromRow(stored: unknown): number | undefined {
  if (stored === null || stored === undefined) return undefined;
  const value = Number(stored);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * REM-019 review 3: the preview a reloaded draft shows. It uses the TDS stored
 * with the draft, so it matches the net that finalize recomputes with.
 */
export async function previewFnfDraftCore(
  db: AdminClient,
  settlementId: string,
) {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("settlement_tds")
    .eq("id", settlementId)
    .single();
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");
  return calculateFnfDraftCore(db, settlementId, {
    settlementTds: tdsOverrideFromRow(settlement?.settlement_tds),
  });
}

/**
 * The drafted figures finalize compares with a fresh recompute (REM-019, SRV-02,
 * REM-019 review 4). A figure the draft never stored (null) is not compared.
 */
export const DRAFT_FIGURES = [
  { column: "net_settlement", computed: "net_settlement", label: "net" },
  {
    column: "gross_settlement",
    computed: "gross_settlement",
    label: "gross settlement",
  },
  { column: "gratuity_amount", computed: "gratuity_amount", label: "gratuity" },
  {
    column: "prorated_salary_amount",
    computed: "prorated_salary_amount",
    label: "prorated salary",
  },
  {
    column: "leave_encashment_amount",
    computed: "leave_encashment_amount",
    label: "leave encashment",
  },
  {
    column: "notice_recovery_amount",
    computed: "notice_recovery_amount",
    label: "notice recovery",
  },
  {
    column: "asset_recovery_amount",
    computed: "asset_recovery_amount",
    label: "asset recovery",
  },
  { column: "settlement_tds", computed: "settlement_tds", label: "TDS" },
  {
    column: "recovery_demand_amount",
    computed: "recovery_demand_amount",
    label: "recovery demand",
  },
] as const;

/* ------------------------------------------------ separation payslip */

type FnfDraft = Awaited<ReturnType<typeof calculateFnfDraftCore>>;

/** The settlement figures the Synthesized Separation Payslip is built from. */
export type SeparationPayslipDraft = Pick<
  FnfDraft,
  | "last_working_day"
  | "exit_month_payslip"
  | "prorated_payable_days"
  | "prorated_salary_amount"
  | "leave_encashment_amount"
  | "gratuity_amount"
  | "notice_recovery_amount"
  | "asset_recovery_amount"
  | "settlement_tds"
  | "gross_settlement"
  | "net_settlement"
>;

/** Payslip columns added by migration 0127. Before it runs they do not exist. */
export const SEPARATION_PAYSLIP_0127_COLUMNS = [
  "leave_encashment",
  "gratuity",
  "notice_recovery",
  "asset_recovery",
  "fnf_settlement_id",
] as const;

/**
 * The Synthesized Separation Payslip (CONTEXT.md) for a settlement, complete: exit-month wages,
 * leave encashment, gratuity, the recoveries and TDS actually taken, and net pay equal to the
 * settlement's net. The payout reads:
 *   gross_pay + leave_encashment + gratuity - total_deductions = net_pay = net_settlement.
 *
 * Recoveries are taken before TDS, notice first, then assets, as computeFnfSettlement does. When
 * recoveries exceed the earnings, the slip shows what was taken and the rest stays on the
 * settlement as its recovery demand.
 *
 * deduction_pf, deduction_esi and deduction_pt are the exit month's statutory figures, kept for the
 * PF and ESI returns. The settlement formula (computeFnfSettlement) does not withhold them today, so
 * they are not part of total_deductions. See the wave 4 item 1 report.
 */
export function buildSeparationPayslip(args: {
  settlementId: string;
  employeeId: string;
  employeeName: string;
  baseSalary: number;
  draft: SeparationPayslipDraft;
}) {
  const { draft } = args;
  const slip: any = draft.exit_month_payslip ?? {};
  const monthKey = draft.last_working_day.slice(0, 7);
  const num = (v: unknown) => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };

  const grossPay = round2(num(draft.prorated_salary_amount ?? slip.gross_pay));
  const leaveEncashment = round2(num(draft.leave_encashment_amount));
  const gratuity = round2(num(draft.gratuity_amount));
  const earnings = round2(grossPay + leaveEncashment + gratuity);
  const netPay = round2(num(draft.net_settlement));

  const taken = Math.max(0, round2(earnings - netPay));
  const tdsTaken = round2(
    Math.max(
      0,
      Math.min(num(draft.settlement_tds), num(draft.gross_settlement), taken),
    ),
  );
  const recoveriesTaken = Math.max(0, round2(taken - tdsTaken));
  const noticeTaken = round2(
    Math.min(num(draft.notice_recovery_amount), recoveriesTaken),
  );
  const assetTaken = round2(Math.max(0, recoveriesTaken - noticeTaken));

  return {
    employee_id: args.employeeId,
    employee_name: args.employeeName,
    period_start: isoDate(monthStart(monthKey)),
    period_end: isoDate(monthEnd(monthKey)),
    present_days: num(slip.present_days),
    paid_holidays: num(slip.paid_holidays),
    week_offs: num(slip.week_offs),
    on_duty_wfh_days: num(slip.on_duty_wfh_days),
    comp_off_days: num(slip.comp_off_days),
    casual_leave_days: num(slip.casual_leave_days),
    late_arrivals: num(slip.late_arrivals),
    loss_of_pay_days: num(slip.loss_of_pay_days),
    payable_days: num(draft.prorated_payable_days ?? slip.payable_days),
    base_salary: round2(num(args.baseSalary)),
    gross_pay: grossPay,
    basic_wage: num(slip.basic_wage),
    hra: num(slip.hra),
    special_allowance: num(slip.special_allowance),
    deduction_pf: num(slip.deduction_pf),
    deduction_esi: num(slip.deduction_esi),
    deduction_pt: num(slip.deduction_pt),
    deduction_tds: tdsTaken,
    deduction_other: 0,
    total_deductions: taken,
    deductions: taken,
    net_pay: netPay,
    leave_encashment: leaveEncashment,
    gratuity,
    notice_recovery: noticeTaken,
    asset_recovery: assetTaken,
    fnf_settlement_id: args.settlementId,
    disbursement_channel: "off_cycle_settlement" as const,
  };
}

export type SeparationPayslip = ReturnType<typeof buildSeparationPayslip>;

/**
 * Before migration 0127: the exit-month slip as it was written before, without the settlement
 * columns (which do not exist yet). Its net is the exit month's own net, not the settlement net.
 */
function preMigrationSeparationPayslip(
  full: SeparationPayslip,
  draft: SeparationPayslipDraft,
  settlementTds: number,
) {
  const slip: any = draft.exit_month_payslip ?? {};
  const out: Record<string, unknown> = { ...full };
  for (const col of SEPARATION_PAYSLIP_0127_COLUMNS) delete out[col];
  out["deduction_tds"] = settlementTds;
  out["deduction_other"] = Number(slip.deduction_other ?? 0);
  out["total_deductions"] = Number(slip.total_deductions ?? 0);
  out["deductions"] = Number(slip.deductions ?? 0);
  out["net_pay"] = Number(slip.net_pay ?? 0);
  return out;
}

/* ------------------------------------------------ finalize helpers */

const FINALIZE_RPC = "finalize_fnf_settlement";

export const FNF_PREPARE_HR_ONLY =
  "Only HR can prepare a full and final settlement. An Admin can confirm one that HR has prepared.";
export const FNF_SELF_CONFIRM_REFUSED =
  "The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.";
export const FNF_SELF_CONFIRM_NEEDS_UPDATE =
  "The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm. (Confirming as the payroll owner needs a database update that has not been applied yet.)";

/**
 * True only when the error says the finalize function does not exist yet (migration 0127 not
 * applied). Any other error, including one raised inside the function, is a real refusal.
 */
export function isFinalizeRpcMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "PGRST202") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    /\bfinalize_fnf_settlement\b/.test(message) &&
    /could not find|does not exist|unknown function/i.test(message)
  );
}

/** Prepare step: HR only (people.offboard at org scope). The actor id comes from the session. */
export async function assertCanPrepareFnf(
  db: AdminClient,
  actorUserId: string,
): Promise<void> {
  const { data, error } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", actorUserId);
  if (error) throw dbError(error, "Could not load user roles.");
  const roles = ((data ?? []) as any[])
    .map((r) => r.role as string)
    .filter((r): r is RoleKey => (ROLE_KEYS as readonly string[]).includes(r));
  if (!holdsAtLeast(roles, "people.offboard", "org")) {
    throw new Error(FNF_PREPARE_HR_ONLY);
  }
}

/**
 * Owner Override flag (payroll_owners, migration 0123). `null` means the table is not there yet,
 * which counts as "not the owner".
 */
export async function readFnfOwnerFlag(
  db: AdminClient,
  userId: string,
): Promise<boolean | null> {
  const { data, error } = await (db as any)
    .from("payroll_owners")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    const code = (error as any).code;
    const message = String((error as any).message ?? "");
    if (
      code === "42P01" ||
      code === "PGRST205" ||
      (/payroll_owners/.test(message) &&
        /does not exist|could not find/i.test(message))
    )
      return null;
    throw dbError(error, "Could not check the payroll owner.");
  }
  return !!data;
}

/** Whether a finalized or published payroll run already paid the exit month (no separation slip then). */
async function exitMonthPaidInLockedRun(
  db: AdminClient,
  employeeId: string,
  lastWorkingDay: string,
): Promise<boolean> {
  const { data: lockedRuns } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", lastWorkingDay)
    .gte("period_end", lastWorkingDay)
    .in("status", ["finalized", "published"]);
  if (!lockedRuns || lockedRuns.length === 0) return false;
  const { data: slips } = await db
    .from("payslips")
    .select("id")
    .eq("employee_id", employeeId)
    .in(
      "payroll_run_id",
      lockedRuns.map((r: any) => r.id),
    );
  return (slips ?? []).length > 0;
}

async function separationSlipExists(
  db: AdminClient,
  employeeId: string,
  lastWorkingDay: string,
): Promise<boolean> {
  const { data } = await db
    .from("payslips")
    .select("id")
    .eq("employee_id", employeeId)
    .eq("disbursement_channel", "off_cycle_settlement")
    .eq("period_start", isoDate(monthStart(lastWorkingDay.slice(0, 7))));
  return (data ?? []).length > 0;
}

/** A refusal raised inside the database function carries a plain-English message (code P0001). */
function rpcError(error: any): Error {
  if (error?.code === "P0001" && typeof error.message === "string") {
    return new Error(error.message);
  }
  return dbError(
    error,
    "Could not finalise this settlement. Nothing was changed; try again.",
  );
}

/** After the transaction commits: tell HR about draft runs the withdrawn leave touched. Best effort. */
async function notifyAfterLeaveWithdrawn(
  db: AdminClient,
  cancelled: { employee_id: string; date: string }[],
) {
  if (cancelled.length === 0) return;
  const { notifyRunsReady } = await import("@/lib/notify.server");
  for (const req of cancelled) {
    try {
      await notifyRunsReady(db, req);
    } catch (err) {
      console.error("F&F: could not notify about withdrawn leave", err);
    }
  }
}

type FinalizeResult = {
  ok: true;
  stage: "settled";
  settledAt: string;
  alreadySettled?: boolean;
};

/**
 * Finalizing and settling an F&F settlement (Ticket 05, wave 4 item 1).
 *
 * Two people: the first call prepares (HR only, people.offboard at org scope); a second call by a
 * different HR or Admin user confirms. The preparer may confirm their own settlement only under the
 * Owner Override, when they are the designated owner in payroll_owners (0123). That flag replaced
 * the old "only one active HR user" exception, so one owner switch covers payroll and settlements.
 *
 * Confirming locks the settlement, purges the employee from the draft payroll run, writes the
 * Synthesized Separation Payslip, archives the employee and withdraws their pending leave after the
 * Last Working Day. With migration 0127 this is one database transaction (finalize_fnf_settlement):
 * all of it happens or none of it does. Before 0127 the steps run one by one, the settlement lock
 * first, and a retry finishes whatever is missing.
 *
 * Calling it again on a settled settlement returns success and writes nothing twice.
 */
export async function finalizeAndSettleFnfCore(
  db: AdminClient,
  settlementId: string,
  actorUserId?: string,
): Promise<FinalizeResult | { ok: true; stage: "prepared" }> {
  const { data: settlement, error: setErr } = await db
    .from("fnf_settlements")
    .select("*")
    .eq("id", settlementId)
    .single();
  if (setErr) throw dbError(setErr, "Could not load this F&F settlement.");

  if (settlement.status === "settled") {
    if (!actorUserId) {
      throw new Error("Sign in to finalize a full and final settlement.");
    }
    return completeSettledFnf(db, settlement, actorUserId);
  }

  const { data: employee } = await db
    .from("employees")
    .select(
      "id, name, offboarding_status, user_id, base_salary, pan, uan, esi_number",
    )
    .eq("id", settlement.employee_id)
    .single();

  if (isArchivedStatus(employee?.offboarding_status)) {
    throw new Error(
      "Cannot finalize settlement: employee is already settled and archived.",
    );
  }
  const allowedSettleStatuses = ["settlement_drafted", "clearance_pending"];
  if (
    employee?.offboarding_status &&
    !allowedSettleStatuses.includes(employee.offboarding_status)
  ) {
    throw new Error(
      `Cannot finalize settlement from status '${employee.offboarding_status}'. Settlement must be drafted first.`,
    );
  }

  // Clearance gate: refuse while any fnf_clearances row is pending
  const { data: clearances } = await db
    .from("fnf_clearances")
    .select("id, checkpoint_name, status")
    .eq("settlement_id", settlement.id);

  const pendingClearances = (clearances ?? []).filter(
    (c: any) => c.status === "pending",
  );
  if (pendingClearances.length > 0) {
    const names = pendingClearances
      .map((c: any) => c.checkpoint_name)
      .join(", ");
    throw new Error(
      `Cannot finalize settlement: clearance checkpoints are still pending (${names}). All checkpoints must be cleared or waived first.`,
    );
  }

  // Block settle with pending leave on or before LWD
  const { data: pendingPreLwd } = await db
    .from("leave_requests")
    .select("id, date")
    .eq("employee_id", settlement.employee_id)
    .lte("date", settlement.last_working_day)
    .eq("status", "pending");

  if (pendingPreLwd && pendingPreLwd.length > 0) {
    const dates = pendingPreLwd.map((r: any) => r.date).join(", ");
    throw new Error(
      `Cannot finalize settlement: pending leave request(s) exist on or before Last Working Day (${dates}). Please resolve or withdraw them first.`,
    );
  }

  const recomputed = await calculateFnfDraftCore(db, settlement.id, {
    settlementTds:
      settlement.settlement_tds != null
        ? Number(settlement.settlement_tds)
        : undefined,
  });
  const changed = DRAFT_FIGURES.filter(({ column, computed }) => {
    if (settlement[column] == null && column !== "net_settlement") return false;
    return (
      round2(Number(settlement[column] ?? 0)) !==
      round2(Number(recomputed[computed] ?? 0))
    );
  });
  if (changed.length > 0) {
    const names = changed.map((f) => f.label).join(", ");
    throw new Error(
      `This settlement's ${names} no longer matches what current inputs compute (stored net ${settlement.net_settlement}, current net ${recomputed.net_settlement}) — a clearance, attendance, waiver or TDS change since the draft was saved. Re-draft the settlement before finalizing.`,
    );
  }

  if (!actorUserId) {
    throw new Error("Sign in to finalize a full and final settlement.");
  }

  // First step: record the preparer. HR only; Admin confirms, never prepares.
  if (settlement.prepared_by_user_id == null) {
    await assertCanPrepareFnf(db, actorUserId);
    const { error: prepErr } = await db
      .from("fnf_settlements")
      .update({
        prepared_by_user_id: actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", settlement.id);
    if (prepErr) throw dbError(prepErr, "Could not update F&F settlements.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId,
        action: "fnf_prepared",
        entityType: "fnf_settlements",
        entityId: settlement.id,
        metadata: {
          settlementId: settlement.id,
          employeeId: settlement.employee_id,
        },
      },
      { critical: true },
    );
    return { ok: true as const, stage: "prepared" as const };
  }

  // Same person confirming: only the Owner Override. Checked before anything is written.
  const selfConfirm = settlement.prepared_by_user_id === actorUserId;
  if (selfConfirm) {
    const isOwner = await readFnfOwnerFlag(db, actorUserId);
    if (isOwner !== true) throw new Error(FNF_SELF_CONFIRM_REFUSED);
  }

  const payslip = recomputed.exit_month_already_paid
    ? null
    : buildSeparationPayslip({
        settlementId: settlement.id,
        employeeId: settlement.employee_id,
        employeeName: employee?.name || recomputed.employee_name || "",
        baseSalary: Number(employee?.base_salary || 0),
        draft: recomputed,
      });

  const expected: Record<string, number | null> = {};
  for (const { column } of DRAFT_FIGURES) {
    expected[column] =
      settlement[column] == null ? null : Number(settlement[column]);
  }

  const { data: rpcData, error: rpcErr } = await (db as any).rpc(
    FINALIZE_RPC,
    {
      _settlement_id: settlement.id,
      _actor_user_id: actorUserId,
      _expected: expected,
      _payslip: payslip,
      _owner_override: selfConfirm,
    },
  );
  if (!rpcErr) {
    const result = (rpcData ?? {}) as {
      settled_at?: string;
      already_settled?: boolean;
      cancelled?: { employee_id: string; date: string }[];
    };
    await notifyAfterLeaveWithdrawn(db, result.cancelled ?? []);
    return {
      ok: true as const,
      stage: "settled" as const,
      settledAt: String(result.settled_at ?? new Date().toISOString()),
      ...(result.already_settled ? { alreadySettled: true } : {}),
    };
  }
  if (!isFinalizeRpcMissing(rpcErr)) throw rpcError(rpcErr);

  // Before migration 0127. The database refuses a same-person confirm for the service role, so
  // the Owner Override has to wait for 0127.
  if (selfConfirm) throw new Error(FNF_SELF_CONFIRM_NEEDS_UPDATE);
  return finalizeStepByStep(db, {
    settlement,
    actorUserId,
    payslip:
      payslip &&
      preMigrationSeparationPayslip(
        payslip,
        recomputed,
        Number(settlement.settlement_tds ?? recomputed.settlement_tds ?? 0),
      ),
    lockFirst: true,
  });
}

const SETTLED_COMPLETABLE_STATUSES: readonly (string | null | undefined)[] = [
  "settlement_drafted",
  "clearance_pending",
  "alumni",
  "settled_and_archived",
];

/**
 * A settled settlement. With 0127 everything was written together, so this is a no-op success.
 * A settlement locked by the older step-by-step path may be missing a later step (slip, archive,
 * leave); this finishes them, refusing if the figures have changed since the lock.
 */
async function completeSettledFnf(
  db: AdminClient,
  settlement: any,
  actorUserId: string,
): Promise<FinalizeResult> {
  const settledAt = String(settlement.settled_at ?? new Date().toISOString());
  const { data: employee } = await db
    .from("employees")
    .select("id, name, offboarding_status, base_salary")
    .eq("id", settlement.employee_id)
    .single();
  // Only an exit still in progress or just archived is finished off. Any other status (for
  // example an employee rehired since) means this old settlement must not touch them again.
  if (!SETTLED_COMPLETABLE_STATUSES.includes(employee?.offboarding_status)) {
    return {
      ok: true as const,
      stage: "settled" as const,
      settledAt,
      alreadySettled: true,
    };
  }
  const { data: futurePending } = await db
    .from("leave_requests")
    .select("id")
    .eq("employee_id", settlement.employee_id)
    .gt("date", settlement.last_working_day)
    .eq("status", "pending");
  const slipDone =
    (await separationSlipExists(
      db,
      settlement.employee_id,
      settlement.last_working_day,
    )) ||
    (await exitMonthPaidInLockedRun(
      db,
      settlement.employee_id,
      settlement.last_working_day,
    ));
  if (
    isArchivedStatus(employee?.offboarding_status) &&
    (futurePending ?? []).length === 0 &&
    slipDone
  ) {
    return {
      ok: true as const,
      stage: "settled" as const,
      settledAt,
      alreadySettled: true,
    };
  }

  // Unfinished. Rebuild the slip only from figures that still match the locked settlement.
  let payslip: SeparationPayslip | null = null;
  let recomputed: FnfDraft | null = null;
  if (!slipDone) {
    recomputed = await calculateFnfDraftCore(db, settlement.id, {
      settlementTds:
        settlement.settlement_tds != null
          ? Number(settlement.settlement_tds)
          : undefined,
    });
    if (
      round2(Number(recomputed.net_settlement)) !==
      round2(Number(settlement.net_settlement ?? 0))
    ) {
      throw new Error(
        "This settlement is locked but its separation payslip was not written, and the figures have changed since. Ask your administrator to review it before retrying.",
      );
    }
    payslip = buildSeparationPayslip({
      settlementId: settlement.id,
      employeeId: settlement.employee_id,
      employeeName: employee?.name || recomputed.employee_name || "",
      baseSalary: Number(employee?.base_salary || 0),
      draft: recomputed,
    });
  }

  const { data: rpcData, error: rpcErr } = await (db as any).rpc(
    FINALIZE_RPC,
    {
      _settlement_id: settlement.id,
      _actor_user_id: actorUserId,
      _expected: {},
      _payslip: payslip,
      _owner_override: false,
    },
  );
  if (!rpcErr) {
    const result = (rpcData ?? {}) as {
      cancelled?: { employee_id: string; date: string }[];
    };
    await notifyAfterLeaveWithdrawn(db, result.cancelled ?? []);
    return {
      ok: true as const,
      stage: "settled" as const,
      settledAt,
      alreadySettled: true,
    };
  }
  if (!isFinalizeRpcMissing(rpcErr)) throw rpcError(rpcErr);

  return finalizeStepByStep(db, {
    settlement,
    actorUserId,
    payslip:
      payslip && recomputed
        ? preMigrationSeparationPayslip(
            payslip,
            recomputed,
            Number(settlement.settlement_tds ?? recomputed.settlement_tds ?? 0),
          )
        : null,
    lockFirst: false,
  });
}

/**
 * The step-by-step path used before migration 0127. It is not one transaction, so each step is
 * safe to repeat: the lock comes first (a settled settlement then routes every retry to
 * completeSettledFnf), the purge skips separation slips, the slip is written only if missing, and
 * the archive and leave withdrawal only touch what is still open.
 */
async function finalizeStepByStep(
  db: AdminClient,
  args: {
    settlement: any;
    actorUserId: string;
    payslip: Record<string, unknown> | null;
    lockFirst: boolean;
  },
): Promise<FinalizeResult> {
  const { settlement, actorUserId } = args;
  let settledAt = String(settlement.settled_at ?? new Date().toISOString());

  // 1. Lock settlement
  if (args.lockFirst) {
    settledAt = new Date().toISOString();
    const { error: lockErr } = await db
      .from("fnf_settlements")
      .update({
        status: "settled",
        settled_at: settledAt,
        updated_at: settledAt,
        confirmed_by_user_id: actorUserId,
      })
      .eq("id", settlement.id);
    if (lockErr) throw dbError(lockErr, "Could not update F&F settlements.");
  }

  // 2. Purge the departing employee's regular slips and blockers from draft runs in that period
  const { data: draftRuns, error: runErr } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", settlement.last_working_day)
    .gte("period_end", settlement.last_working_day)
    .eq("status", "draft");
  if (runErr) throw dbError(runErr, "Could not load payroll runs.");

  if (draftRuns && draftRuns.length > 0) {
    const draftRunIds = draftRuns.map((r: any) => r.id);
    const { error: purgeErr } = await db
      .from("payslips")
      .delete()
      .eq("employee_id", settlement.employee_id)
      .neq("disbursement_channel", "off_cycle_settlement")
      .in("payroll_run_id", draftRunIds);
    if (purgeErr) throw dbError(purgeErr, "Could not update payslips.");
    const { error: ovErr } = await db
      .from("payroll_run_overrides")
      .delete()
      .eq("employee_id", settlement.employee_id)
      .in("payroll_run_id", draftRunIds);
    if (ovErr) throw dbError(ovErr, "Could not update payroll run overrides.");
  }

  // 3. Synthesized Separation Payslip, once
  if (
    args.payslip &&
    !(await separationSlipExists(
      db,
      settlement.employee_id,
      settlement.last_working_day,
    ))
  ) {
    const { data: emp } = await db
      .from("employees")
      .select("pan, uan, esi_number")
      .eq("id", settlement.employee_id)
      .single();
    const { error: slipErr } = await db.from("payslips").insert({
      ...(args.payslip as any),
      payroll_run_id: draftRuns?.[0]?.id ?? null,
      pan: emp?.pan ?? null,
      uan: emp?.uan ?? null,
      esi_number: emp?.esi_number ?? null,
      created_at: settledAt,
    });
    if (slipErr) throw dbError(slipErr, "Could not save payslips.");
  }

  // 4. Deactivate the employee and open the alumni window
  const { data: current } = await db
    .from("employees")
    .select("offboarding_status")
    .eq("id", settlement.employee_id)
    .single();
  if (!isArchivedStatus(current?.offboarding_status)) {
    const { data: fnfSettings } = await db
      .from("fnf_settings")
      .select("alumni_portal_days")
      .eq("id", 1)
      .maybeSingle();
    const allowedDays =
      fnfSettings?.alumni_portal_days ??
      DEFAULT_FNF_SETTINGS.alumni_portal_days;
    const { error: alumniErr } = await db
      .from("employees")
      .update({
        offboarding_status: "alumni",
        alumni_access_until: alumniAccessUntil(settledAt, allowedDays),
        active: false,
        exit_date: settlement.last_working_day,
      })
      .eq("id", settlement.employee_id);
    if (alumniErr)
      throw dbError(alumniErr, "Could not update employee details.");
  }

  // 5. Auto-withdraw pending leave requests after LWD
  const { data: pendingRequests } = await db
    .from("leave_requests")
    .select("id, employee_id, date")
    .eq("employee_id", settlement.employee_id)
    .gt("date", settlement.last_working_day)
    .eq("status", "pending");

  if (pendingRequests && pendingRequests.length > 0) {
    const { syncRequest } = await import("@/lib/chain-flow.server");
    for (const req of pendingRequests) {
      await db.from("leave_request_events").insert({
        request_id: req.id,
        stage_order: null,
        action: "withdrawn",
        actor_employee_id: settlement.employee_id,
        comment: "Auto-withdrawn upon Full & Final settlement",
      });
      await syncRequest(db, req.id, "withdrawn");
    }
    await notifyAfterLeaveWithdrawn(
      db,
      pendingRequests as { employee_id: string; date: string }[],
    );
  }

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId,
      action: args.lockFirst
        ? "finalize_fnf_settlement"
        : "fnf_settlement_completed",
      entityType: "fnf_settlements",
      entityId: settlement.id,
      metadata: {
        settlementId: settlement.id,
        employeeId: settlement.employee_id,
        settledAt,
        atomic: false,
      },
    },
    { critical: true },
  );

  return args.lockFirst
    ? { ok: true as const, stage: "settled" as const, settledAt }
    : {
        ok: true as const,
        stage: "settled" as const,
        settledAt,
        alreadySettled: true,
      };
}

