import {
  computeCompletedYears,
  computeGratuity,
  computeLeaveEncashment,
  computeNoticeRecovery,
  computeNoticeShortfall,
  computeFnfSettlement,
  DEFAULT_FNF_SETTINGS,
  addDaysIso,
  exitCauseOf,
  gratuityPaidUnderAct,
  alumniAccessUntil,
  finalDuesDeadline,
  isArchivedStatus,
  isEncashableCode,
  isFinalDuesOverdue,
  noticeDivisorType,
  resolveDivisor,
  round2,
  settlementTaxableLumpSums,
  type EncashmentDivisor,
} from "@/lib/fnf";
import { calculateProjectedMonthlyTds } from "@/lib/tax";
import { currentServiceStartDate } from "@/lib/onboarding.server";
import {
  buildCodeTreatmentsSnapshot,
  buildSnapshot,
  computePayslip,
  contractualWageOn,
  esiContractualWageFor,
  isWeekOff,
  resolveSalarySubPeriods,
  ruleFor,
  type SalaryRule,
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
import type {
  Tables,
  TablesInsert,
  TablesUpdate,
} from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

type EmployeeRow = Tables<"employees">;
type SettlementRow = Tables<"fnf_settlements">;
/** computePayslip's figures for the exit month, when it is priced here. */
type ExitMonthSlip = ReturnType<typeof computePayslip>;
/** A payslip of a finalised run that already paid the exit month, plus that run's period end. */
type LockedSlip = Pick<
  Tables<"payslips">,
  | "id"
  | "payroll_run_id"
  | "gross_pay"
  | "basic_wage"
  | "hra"
  | "deduction_pt"
  | "deduction_tds"
> & { run_period_end: string | null };

/** A row of attendance_codes as the encashment rules read it (is_encashable is a 0128 column). */
type AttendanceCodeRow = {
  id: string;
  short_code: string | null;
  label: string | null;
  is_comp_off_credit_target: boolean | null;
  is_encashable?: boolean | null;
};

/**
 * Tables, columns and functions that migrations add but the generated types do not list yet
 * (payroll_owners, finalize_fnf_settlement, attendance_codes.is_encashable). Only these calls go
 * through the untyped client; everything else keeps the typed admin client.
 */
function untypedClient(db: AdminClient): SupabaseClient {
  return db as unknown as SupabaseClient;
}

// Plain F&F settlement calculation. It takes the database client as its first
// argument and never reads the environment (REM-007 D1/D2), so unit tests drive
// it with the in-memory client.

/** True when a database error says a column does not exist yet (a migration not applied). */
export function isMissingColumnError(error: unknown, column: string): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  const message = typeof e.message === "string" ? e.message : "";
  if (!message.includes(column)) return false;
  return (
    e.code === "42703" ||
    e.code === "PGRST204" ||
    /does not exist|could not find/i.test(message)
  );
}

/** Settlement column added by migration 0128. Before it runs the deadline is computed, not stored. */
const FINAL_DUES_DEADLINE_COLUMN = "final_dues_deadline";

const FNF_SECOND_EXIT_NEEDS_UPDATE =
  "This person already has a finalised settlement from an earlier exit. Offboarding them again needs a database update (0128) that has not been applied yet.";

/**
 * Final Dues Deadline (CONTEXT.md) for one employee: Exit Date plus two working days, skipping the
 * employee's week-offs (their team's salary rule) and the company holidays that apply to their
 * location. Dates are IST calendar dates.
 */
async function finalDuesDeadlineFor(
  db: AdminClient,
  employee: { team_id?: string | null; location_id?: string | null },
  exitDate: string,
): Promise<string> {
  const { data: salaryRules, error: rulesErr } = await db
    .from("salary_rules")
    .select("*");
  if (rulesErr) throw dbError(rulesErr, "Could not load salary rules.");
  const rule = ruleFor(
    buildSnapshot((salaryRules ?? []) as unknown as SalaryRule[]),
    employee.team_id ?? null,
  );
  const { data: holidays, error: holidaysErr } = await db
    .from("company_holidays")
    .select("date, location_id")
    .eq("is_optional", false)
    .gt("date", exitDate)
    .lte("date", addDaysIso(exitDate, 60));
  if (holidaysErr)
    throw dbError(holidaysErr, "Could not load company holidays.");
  const holidayDates = holidayDatesForEmployee(
    (holidays ?? []).map((h) => ({
      date: h.date as string,
      location_id: (h.location_id ?? null) as string | null,
    })),
    employee.location_id ?? null,
  );
  return finalDuesDeadline(
    exitDate,
    (d) =>
      holidayDates.has(d) ||
      isWeekOff(d, rule.week_off_pattern, rule.custom_week_off_days),
  );
}

/**
 * REM-019 (SRV-28): the scaffold step of initiateOffboarding. Re-running it
 * for the same exit updates the draft in place. `prepared_by_user_id` is
 * part of that update; the existing preparation no longer covers a changed
 * offboarding, so the four-eyes step must be taken again.
 *
 * Wave 4 item 2: a rehired person can be offboarded again. The unfinalised settlement is updated
 * when there is one, otherwise a new settlement is added (a finalised one from an earlier exit is
 * never touched). Migration 0128 replaces the one-settlement-per-employee rule with one
 * *unfinalised* settlement per employee; before it, a second exit is refused in plain English.
 * The Final Dues Deadline is stored with the settlement after 0128.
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
  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("id, team_id, location_id")
    .eq("id", input.employee_id)
    .maybeSingle();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  const deadline = await finalDuesDeadlineFor(
    db,
    employee ?? {},
    input.last_working_day,
  );

  const row: Record<string, unknown> = {
    employee_id: input.employee_id,
    status: "draft",
    // SRV-28: a re-run changes the offboarding, so an earlier preparation no longer covers it.
    prepared_by_user_id: null,
    resignation_date: input.resignation_date,
    last_working_day: input.last_working_day,
    exit_reason: input.exit_reason,
    notice_required_days: input.notice_period_days,
    [FINAL_DUES_DEADLINE_COLUMN]: deadline,
    updated_at: new Date().toISOString(),
  };

  const { data: open, error: openErr } = await db
    .from("fnf_settlements")
    .select("id, status, created_at")
    .eq("employee_id", input.employee_id)
    .neq("status", "settled");
  if (openErr) throw dbError(openErr, "Could not load F&F settlements.");
  const existing = (open ?? []).sort((a, b) =>
    String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
  )[0];

  const write = async (values: Record<string, unknown>) =>
    existing
      ? db
          .from("fnf_settlements")
          .update(values as TablesUpdate<"fnf_settlements">)
          .eq("id", existing.id)
          .select("id")
          .single()
      : db
          .from("fnf_settlements")
          .insert({
            id: crypto.randomUUID(),
            ...values,
          } as TablesInsert<"fnf_settlements">)
          .select("id")
          .single();

  let { data: settlement, error: setErr } = await write(row);
  if (setErr && isMissingColumnError(setErr, FINAL_DUES_DEADLINE_COLUMN)) {
    // Before migration 0128: the deadline is shown from the calculation instead.
    const { [FINAL_DUES_DEADLINE_COLUMN]: _omit, ...withoutDeadline } = row;
    ({ data: settlement, error: setErr } = await write(withoutDeadline));
  }
  if (setErr) {
    if (setErr.code === "23505" && !existing) {
      throw new Error(FNF_SECOND_EXIT_NEEDS_UPDATE);
    }
    throw dbError(setErr, "Could not save the F&F settlement.");
  }
  return { id: String((settlement as { id: string }).id ?? existing?.id) };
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
type FnfDraftOverrides = {
  noticeWaived?: boolean | undefined;
  gratuityWaived?: boolean | undefined;
  settlementTds?: number | undefined;
  /**
   * Death or Disability Exit entered on the form. `undefined` uses the stored exit_cause; `null`
   * means the form cleared it. Without this a first save read the old (empty) cause, so a death
   * or disability gratuity was taxed in full.
   */
  exitCause?: string | null | undefined;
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

  const { data: fnfSettings, error: fnfSettingsErr } = await db
    .from("fnf_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  if (fnfSettingsErr)
    throw dbError(fnfSettingsErr, "Could not load F&F settings.");
  const settings = fnfSettings ?? DEFAULT_FNF_SETTINGS;

  const { data: clearances, error: clearancesErr } = await db
    .from("fnf_clearances")
    .select("*")
    .eq("settlement_id", settlement.id);
  if (clearancesErr)
    throw dbError(clearancesErr, "Could not load fnf clearances.");

  // F38: summing every leave_balances row for the employee double-counted
  // a day carried into the next year (once in that year's closing balance,
  // once as the next year's carried-forward) and included lapsed years.
  // A day is only ever "current" in the calendar year of the exit date —
  // use only that year's row per code (F15's composite key).
  // Ticket 09: Comp-Off days (CCL / is_comp_off_credit_target) are strictly
  // excluded from leave encashment calculations.
  // Wave 4 item 2: only Encashable Leave Types are paid (attendance_codes.is_encashable, 0128).
  // Before 0128 the column is missing and the old rule (all but Comp-Off) applies.
  const exitYear = Number(settlement.last_working_day.slice(0, 4));
  let { data: allCodes, error: codesErr } = await untypedClient(db)
    .from("attendance_codes")
    .select("id, short_code, label, is_comp_off_credit_target, is_encashable");
  if (codesErr && isMissingColumnError(codesErr, "is_encashable")) {
    ({ data: allCodes, error: codesErr } = await untypedClient(db)
      .from("attendance_codes")
      .select("id, short_code, label, is_comp_off_credit_target"));
  }
  if (codesErr) throw dbError(codesErr, "Could not load attendance codes.");
  const codeById = new Map(
    ((allCodes ?? []) as AttendanceCodeRow[]).map((c) => [c.id as string, c]),
  );

  const { data: leaveBal, error: leaveBalErr } = await db
    .from("leave_balances")
    .select("code_id, accrued_days, used_days, carried_forward_days")
    .eq("employee_id", employee.id)
    .eq("year", exitYear);
  if (leaveBalErr) throw dbError(leaveBalErr, "Could not load leave balances.");

  let totalLeaveBalance = 0;
  const excludedLeave: { code: string; days: number }[] = [];
  for (const b of leaveBal ?? []) {
    const days = round2(
      Number(b.accrued_days || 0) +
        Number(b.carried_forward_days || 0) -
        Number(b.used_days || 0),
    );
    const code = b.code_id ? codeById.get(b.code_id) : undefined;
    if (code && !isEncashableCode(code)) {
      if (days > 0)
        excludedLeave.push({
          code: String(code.short_code ?? b.code_id),
          days,
        });
      continue;
    }
    totalLeaveBalance += days;
  }
  totalLeaveBalance = round2(totalLeaveBalance);

  // Fetch salary rules and resolve the employee's team rule (O2)
  const { data: salaryRules, error: rulesErr } = await db
    .from("salary_rules")
    .select("*");
  if (rulesErr) throw dbError(rulesErr, "Could not load salary rules.");
  const ruleSnapshot = buildSnapshot(
    (salaryRules ?? []) as unknown as SalaryRule[],
  );
  const employeeRule = ruleFor(ruleSnapshot, employee.team_id);
  const basicPercentage = employeeRule.basic_percentage;
  const standardDays = employeeRule.standard_days_per_period;

  // Dated salary, as in a payroll run: the salary in force on the Last Working Day decides
  // gratuity, encashment and notice; the exit month is split at a mid-month revision below.
  // A revision dated after the Last Working Day never counts.
  const { data: salaryHistoryRows, error: historyErr } = await db
    .from("employee_salary_history")
    .select("effective_from, effective_to, base_salary")
    .eq("employee_id", employee.id)
    .order("effective_from", { ascending: true });
  if (historyErr) throw dbError(historyErr, "Could not load salary history.");
  const salaryHistory = (salaryHistoryRows ?? [])
    .map((r) => ({
      effective_from: String(r.effective_from),
      effective_to: r.effective_to ?? null,
      base_salary: Number(r.base_salary),
    }))
    .filter((r) => r.effective_from <= settlement.last_working_day);
  const baseSalary = contractualWageOn({
    dateIso: settlement.last_working_day,
    defaultBaseSalary: Number(employee.base_salary || 0),
    salaryHistory,
  });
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

  // "Calendar days" means the days in the exit month (it used to read the standard days instead).
  const lwdMonthKey = settlement.last_working_day.slice(0, 7);
  const calendarDaysInExitMonth =
    Math.round(
      (Date.parse(`${isoDate(monthEnd(lwdMonthKey))}T00:00:00Z`) -
        Date.parse(`${isoDate(monthStart(lwdMonthKey))}T00:00:00Z`)) /
        86_400_000,
    ) + 1;
  const divisor = resolveDivisor({
    divisorType: settings.encashment_divisor as EncashmentDivisor,
    standardDays,
    calendarDaysInMonth: calendarDaysInExitMonth,
  });
  // Wave 4 item 2: notice pay has its own divisor setting (0128), defaulting to the encashment one.
  const noticeDivisor = resolveDivisor({
    divisorType: noticeDivisorType(settings),
    standardDays,
    calendarDaysInMonth: calendarDaysInExitMonth,
  });

  // SRV-01: a waiver entered on the form applies to this save, not the previous one.
  const noticeWaived = overrides.noticeWaived ?? settlement.notice_waived;
  const gratuityWaived = overrides.gratuityWaived ?? settlement.gratuity_waived;
  const exitCause = exitCauseOf(
    overrides.exitCause !== undefined
      ? overrides.exitCause
      : (settlement as SettlementRow & { exit_cause?: string | null })
          .exit_cause,
  );

  const noticeRecovery = computeNoticeRecovery({
    grossSalary: baseSalary,
    shortfallDays,
    divisor: noticeDivisor,
    waived: noticeWaived,
  });

  // 2. Gratuity calculation. Tenure counts from the current period of service: after a Rehire
  // that is the new start date (owner decision), otherwise the join date.
  const serviceStart = currentServiceStartDate(employee) ?? employee.join_date;
  const { completedYears, roundedYears } = computeCompletedYears(
    serviceStart,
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
    exitCause,
  });

  // 3. Prorated salary for exit month up to LWD (O1: Single source for exit month)
  // Check whether an issued payslip in a finalized/published payroll run covers the exit period up to LWD
  const { data: lockedRuns, error: lockedRunsErr } = await db
    .from("payroll_runs")
    .select("id, period_end")
    .lte("period_start", settlement.last_working_day)
    .gte("period_end", settlement.last_working_day)
    .in("status", ["finalized", "published"]);
  if (lockedRunsErr)
    throw dbError(lockedRunsErr, "Could not load payroll runs.");

  let lockedSlip: LockedSlip | null = null;
  if (lockedRuns && lockedRuns.length > 0) {
    const { data: slip, error: slipErr } = await db
      .from("payslips")
      .select(
        "id, payroll_run_id, gross_pay, basic_wage, hra, deduction_pt, deduction_tds",
      )
      .eq("employee_id", employee.id)
      .neq("disbursement_channel", "off_cycle_settlement")
      .in(
        "payroll_run_id",
        lockedRuns.map((r) => r.id),
      )
      .maybeSingle();
    if (slipErr) throw dbError(slipErr, "Could not load payslips.");
    if (slip) {
      const run = lockedRuns.find((r) => r.id === slip.payroll_run_id);
      lockedSlip = { ...slip, run_period_end: run?.period_end ?? null };
    }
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
  // Exit-month attendance still awaiting approval: listed for HR, never silently Loss of Pay.
  let pendingAttendance: { date: string; code: string }[] = [];
  // Exit-month overtime: approved hours are paid with the exit month; pending hours are not.
  let approvedOtHours = 0;
  let pendingOvertimeHours = 0;
  if (!exitMonthAlreadyPaid) {
    const monthKey = settlement.last_working_day.slice(0, 7);
    const exitMonthStart = isoDate(monthStart(monthKey));
    const exitMonthEndFull = isoDate(monthEnd(monthKey));
    const scopeStart =
      serviceStart && serviceStart > exitMonthStart
        ? serviceStart
        : exitMonthStart;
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

    const { data: exitMonthCodes, error: exitCodesErr } = await db
      .from("attendance_codes")
      .select("id, short_code, payroll_treatment, day_weight");
    if (exitCodesErr)
      throw dbError(exitCodesErr, "Could not load attendance codes.");
    const codeTreatmentMap: CodeTreatmentMap = {};
    for (const c of buildCodeTreatmentsSnapshot(exitMonthCodes ?? [])) {
      codeTreatmentMap[c.shortCode] = {
        treatment: c.treatment as PayrollTreatment,
        ...(c.weight != null ? { weight: c.weight } : {}),
      };
    }
    const shortById = new Map(
      (exitMonthCodes ?? []).map((c) => [
        c.id as string,
        c.short_code as string,
      ]),
    );

    const { data: exitMonthEntries, error: exitEntriesErr } = await db
      .from("attendance_entries")
      .select("employee_id, date, code_id, approval_state, slot")
      .eq("employee_id", employee.id)
      .gte("date", scopeStart)
      .lte("date", settlement.last_working_day);
    if (exitEntriesErr)
      throw dbError(exitEntriesErr, "Could not load attendance entries.");
    const approvedEntries = (exitMonthEntries ?? []).filter(
      (e) => e.approval_state === "approved",
    );
    pendingAttendance = (exitMonthEntries ?? [])
      .filter((e) => e.approval_state === "applied")
      .map((e) => ({
        date: String(e.date),
        code: shortById.get(e.code_id) ?? "",
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const approvedCodes = approvedEntries
      .map((e) => shortById.get(e.code_id))
      .filter((c): c is string => Boolean(c));

    // SRV-03: payroll adds the implicit PH (holiday) and WO (week-off) codes for
    // unmarked days (calculatePayrollRun, payroll.functions.ts). Without them
    // every unmarked weekend in the exit month was priced as Loss of Pay.
    const { data: exitMonthHolidays, error: exitHolidaysErr } = await db
      .from("company_holidays")
      .select("date, location_id")
      .eq("is_optional", false)
      .gte("date", exitMonthStart)
      .lte("date", exitMonthEndFull);
    if (exitHolidaysErr)
      throw dbError(exitHolidaysErr, "Could not load company holidays.");
    const holidayRows = (exitMonthHolidays ?? []).map((h) => ({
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
    const markedDates = new Set<string>(
      approvedEntries
        .filter((e) => shortById.has(e.code_id))
        .map((e) => e.date as string),
    );
    const holidayDates = holidayDatesForEmployee(
      holidayRows,
      employee.location_id,
    );
    const employeeIsWeekOff = (d: string) =>
      isWeekOff(
        d,
        employeeRule.week_off_pattern,
        employeeRule.custom_week_off_days,
      );
    const calendar = payrollCalendarForEmployee({
      periodDates,
      start: scopeStart,
      countUntil: settlement.last_working_day,
      markedDates,
      holidayDates,
      isWeekOff: employeeIsWeekOff,
    });
    const exitMonthCodesAll = [...approvedCodes, ...calendar.implicitCodes];

    // The same inputs a payroll run gives computePayslip (payroll-inputs.server.ts): each leave
    // code's balance (approved leave the person has balance for is paid, not Loss of Pay), dated
    // attendance with half-day slots (a half day counts as half), and approved overtime.
    const {
      loadLeavePools,
      leaveAvailableForEmployee,
      datedAttendanceForEmployee,
    } = await import("@/lib/payroll-inputs.server");
    const { pools, shortCodeById } = await loadLeavePools(db, {
      codes: exitMonthCodes ?? [],
      codeTreatmentMap,
      year: Number(exitMonthStart.slice(0, 4)),
      // Leave used up to the Last Working Day; leave after it is withdrawn at settlement.
      asOf: settlement.last_working_day,
      employeeIds: [employee.id],
    });
    const datedAttendance = datedAttendanceForEmployee({
      employeeId: employee.id,
      entries: exitMonthEntries ?? [],
      shortById,
      holidayDates,
      markedDates,
      periodDates,
      start: scopeStart,
      countUntil: settlement.last_working_day,
      isWeekOff: employeeIsWeekOff,
    });
    const leaveAvailableByCode = leaveAvailableForEmployee({
      pools,
      employeeId: employee.id,
      codes: exitMonthCodesAll,
      // Bug 6: half-day leave slots count 0.5, as in a payroll run.
      datedAttendance,
      codeTreatmentMap,
      shortCodeById,
    });
    // Overtime Allowance only for manager-approved hours (0124), as in a payroll run. Before 0124
    // nothing is approved, so nothing is paid. Hours still waiting are reported to HR.
    const { prepareRunOvertime } =
      await import("@/lib/overtime-approval.server");
    const exitOvertime = await prepareRunOvertime(db, {
      employees: [{ id: employee.id, team_id: employee.team_id ?? null }],
      periodStart: scopeStart,
      periodEnd: settlement.last_working_day,
      ruleFor: (teamId) => ruleFor(ruleSnapshot, teamId),
    });
    approvedOtHours =
      exitOvertime.approvedHoursByEmployee.get(employee.id) ?? 0;
    pendingOvertimeHours =
      exitOvertime.pendingHoursByEmployee.get(employee.id) ?? 0;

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
      workLocation = { state: loc?.state ?? null };
    }

    // ESI coverage is decided on the contractual wage at the start of the ESI Contribution Period
    // (or at joining), never on this month's gross, the same as a payroll run.
    const esiContractualWage = esiContractualWageFor({
      periodEnd: exitMonthEndFull,
      joinDate: employee.join_date ?? null,
      defaultBaseSalary: baseSalary,
      salaryHistory,
    });
    const salarySubPeriods = resolveSalarySubPeriods({
      periodStart: exitMonthStart,
      periodEnd: exitMonthEndFull,
      defaultBaseSalary: baseSalary,
      salaryHistory,
    });

    exitMonthSlip = computePayslip({
      approvedCodes: exitMonthCodesAll,
      scopedDays,
      baseSalary:
        salarySubPeriods.length === 1 && salarySubPeriods[0]
          ? salarySubPeriods[0].baseSalary
          : baseSalary,
      salarySubPeriods,
      rule: employeeRule,
      leaveAvailableByCode,
      datedAttendance,
      scopedPeriod: { start: scopeStart, end: settlement.last_working_day },
      approvedOtHours,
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
      gender: employee.gender ?? null,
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

  // 6. One-time lines the leaver has in the exit month's draft run (added to that run, not
  // Payroll Adjustments). Their regular slip is removed at finalisation, so the settlement pays
  // them, and finalisation removes them from the run (removeLeaverOneTimeLines).
  const oneTime = exitMonthAlreadyPaid
    ? { credits: 0, deductions: 0, lines: [] as LeaverOneTimeLine[] }
    : await leaverOneTimeLines(db, employee.id, settlement.last_working_day);

  // 7. Exit-month statutory deductions (employee PF, ESI, PT): withheld from the settlement, the
  // same figures the separation payslip and the ECR carry. None when a regular run paid the month.
  const deductionPf = round2(Number(exitMonthSlip?.deduction_pf ?? 0));
  const deductionEsi = round2(Number(exitMonthSlip?.deduction_esi ?? 0));
  const deductionPt = round2(Number(exitMonthSlip?.deduction_pt ?? 0));
  const statutoryDeductions = round2(deductionPf + deductionEsi + deductionPt);

  // 8. TDS from the full tax engine, projecting the year including the settlement.
  const gratuityUnderAct = gratuityPaidUnderAct({
    gratuity,
    completedYears,
    minYears: Number(settings.gratuity_min_years),
    exitCause,
  });
  const lumpSums = settlementTaxableLumpSums({
    leaveEncashment,
    gratuity,
    monthlyBasic: basicWage,
    gratuityUnderAct,
  });
  const tax = await settlementTdsFromEngine(db, {
    employee,
    lastWorkingDay: settlement.last_working_day,
    exitMonthSlip,
    lockedSlip,
    taxableLumpSums: round2(
      lumpSums.taxableEncashment + lumpSums.taxableGratuity + oneTime.credits,
    ),
  });
  // SRV-02: an HR figure entered on the form (or saved with the draft) replaces the engine's.
  const settlementTds = round2(overrides.settlementTds ?? tax.tds);

  // 9. Overall settlement numbers
  const totals = computeFnfSettlement({
    proratedSalary,
    leaveEncashment,
    gratuity,
    noticeRecovery,
    assetRecovery,
    settlementTds,
    statutoryDeductions,
    oneTimeCredits: oneTime.credits,
    oneTimeDeductions: oneTime.deductions,
  });

  // 10. Final Dues Deadline: stored with the settlement after 0128, computed otherwise.
  const finalDuesDeadlineDate =
    (settlement as SettlementRow & { final_dues_deadline?: string | null })[
      FINAL_DUES_DEADLINE_COLUMN
    ] ??
    (await finalDuesDeadlineFor(db, employee, settlement.last_working_day));
  const { getTodayInIst } = await import("@/lib/timezone");

  let preparerName: string | null = null;
  if (settlement.prepared_by_user_id) {
    // Only the name on the document: a failed lookup falls back to the user id.
    const { data: prepEmp, error: prepEmpErr } = await db
      .from("employees")
      .select("name")
      .eq("user_id", settlement.prepared_by_user_id)
      .maybeSingle();
    if (prepEmpErr)
      console.error("[fnf] preparer name lookup failed", prepEmpErr);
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
    /** Monthly salary in force on the Last Working Day. */
    base_salary: baseSalary,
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
    // Wave 4 item 2
    service_start_date: serviceStart,
    excluded_leave: excludedLeave,
    notice_divisor: noticeDivisor,
    encashment_divisor: divisor,
    pending_attendance: pendingAttendance,
    approved_overtime_hours: approvedOtHours,
    pending_overtime_hours: pendingOvertimeHours,
    one_time_credits: oneTime.credits,
    one_time_deductions: oneTime.deductions,
    one_time_lines: oneTime.lines,
    deduction_pf: deductionPf,
    deduction_esi: deductionEsi,
    deduction_pt: deductionPt,
    statutory_deductions: statutoryDeductions,
    computed_tds: tax.tds,
    tds_source:
      overrides.settlementTds !== undefined ? "hr_entered" : tax.source,
    tds_basis: { ...tax.basis, ...lumpSums },
    tds_taken: totals.tdsTaken,
    tds_shortfall: totals.tdsShortfall,
    final_dues_deadline: String(finalDuesDeadlineDate),
    final_dues_overdue: isFinalDuesOverdue(
      String(finalDuesDeadlineDate),
      getTodayInIst(),
      settlement.status,
    ),
  };
}

/* ------------------------------------------------ one-time lines of a leaver */

type LeaverOneTimeLine = {
  id: string;
  payroll_run_id: string;
  kind: string;
  direction: "credit" | "deduction";
  amount: number;
  reason: string;
};

/** Draft runs that cover the Last Working Day. */
async function draftRunIdsCovering(
  db: AdminClient,
  lastWorkingDay: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", lastWorkingDay)
    .gte("period_end", lastWorkingDay)
    .eq("status", "draft");
  if (error) throw dbError(error, "Could not load payroll runs.");
  return (data ?? []).map((r) => String(r.id));
}

/**
 * The leaver's own one-time lines in the exit month's draft run(s): lines HR added to that run
 * (source_run_id empty). Payroll Adjustments claimed from a published run are left out: when the
 * leaver drops out of the run they go back to pending, as they do for anyone leaving a run's scope.
 * Before migration 0122 there are none.
 */
async function leaverOneTimeLines(
  db: AdminClient,
  employeeId: string,
  lastWorkingDay: string,
): Promise<{
  credits: number;
  deductions: number;
  lines: LeaverOneTimeLine[];
}> {
  const runIds = await draftRunIdsCovering(db, lastWorkingDay);
  const empty = { credits: 0, deductions: 0, lines: [] as LeaverOneTimeLine[] };
  if (runIds.length === 0) return empty;
  const { supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const store = supabaseOneTimeLineStore(db);
  const lines: LeaverOneTimeLine[] = [];
  for (const runId of runIds) {
    const { available, lines: runLines } = await store.listForRun(runId);
    if (!available) return empty;
    for (const l of runLines) {
      if (l.employee_id !== employeeId || l.source_run_id) continue;
      lines.push({
        id: String(l.id),
        payroll_run_id: runId,
        kind: String(l.kind),
        direction: l.direction === "deduction" ? "deduction" : "credit",
        amount: round2(Number(l.amount ?? 0)),
        reason: String(l.reason ?? ""),
      });
    }
  }
  const sum = (dir: string) =>
    round2(
      lines
        .filter((l) => l.direction === dir)
        .reduce((s, l) => s + l.amount, 0),
    );
  return { credits: sum("credit"), deductions: sum("deduction"), lines };
}

/**
 * After a settlement is finalised: remove the leaver's own one-time lines from the exit month's
 * draft run. The settlement paid (or recovered) them, and the leaver no longer has a regular slip
 * in that run, so leaving them would count them twice in the year's income and in run reports.
 * Safe to repeat; a no-op before migration 0122 or when there are none.
 */
async function removeLeaverOneTimeLines(
  db: AdminClient,
  settlement: { id: string; employee_id: string; last_working_day: string },
  actorUserId: string,
): Promise<number> {
  const { lines } = await leaverOneTimeLines(
    db,
    settlement.employee_id,
    settlement.last_working_day,
  );
  if (lines.length === 0) return 0;
  const { supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const store = supabaseOneTimeLineStore(db);
  let removed = 0;
  for (const line of lines) if (await store.remove(line.id)) removed += 1;
  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(db, {
    actorUserId,
    action: "fnf_one_time_lines_moved_to_settlement",
    entityType: "fnf_settlements",
    entityId: settlement.id,
    metadata: {
      employeeId: settlement.employee_id,
      lines: lines.map((l) => ({
        id: l.id,
        runId: l.payroll_run_id,
        kind: l.kind,
        direction: l.direction,
        amount: l.amount,
      })),
    },
  });
  return removed;
}

/* ------------------------------------------------ settlement TDS */

/**
 * Settlement TDS from the full tax engine (calculateProjectedMonthlyTds). A leaver has no months
 * after the exit, so the year is closed at the settlement: income is this financial year's
 * finalised payslips (with their one-time credits) plus Previous Employer Income (Form 12B), plus
 * the exit month's wages, plus the taxable part of leave encashment and gratuity and the one-time
 * credits paid in the settlement. TDS is the year's tax less the tax already deducted, all of it
 * now (it is the last month), so an earlier shortfall is caught up, never dropped.
 *
 * A flat monthly TDS set by HR on the employee still covers the exit month's wages, as in payroll;
 * the lump sums are then taxed at the margin (tax with them less tax without them).
 */
async function settlementTdsFromEngine(
  db: AdminClient,
  args: {
    employee: EmployeeRow;
    lastWorkingDay: string;
    exitMonthSlip: ExitMonthSlip | null;
    lockedSlip: LockedSlip | null;
    taxableLumpSums: number;
  },
): Promise<{
  tds: number;
  source: "tax_engine" | "flat_monthly_plus_engine";
  basis: Record<string, unknown>;
}> {
  const { employee, lastWorkingDay, exitMonthSlip, lockedSlip } = args;
  const exitMonthEnd = isoDate(monthEnd(lastWorkingDay.slice(0, 7)));
  const { loadRunTaxInputs } = await import("@/lib/tax-payroll.server");
  const inputs = await loadRunTaxInputs(
    db,
    { id: "fnf-settlement", period_end: exitMonthEnd },
    [{ id: employee.id, name: employee.name ?? "", monthly_tds: 0 }],
  );
  const input = inputs.byEmployee.get(employee.id);
  const profile = input?.resolved.taxProfile;
  const ytd = {
    ...(input?.ytd ?? {
      gross: 0,
      tds: 0,
      basic: 0,
      hra: 0,
      pt: 0,
      monthsProcessed: 0,
      monthsWithBasic: 0,
    }),
  };
  // The exit month paid in a finalised run is not in the year-to-date yet when its run ends on the
  // exit month's last day (the year-to-date reads runs ending before it). A run with a payroll
  // cutoff day ends earlier and is already counted there, with its credits, so it is not added again.
  const lockedAlreadyInYtd =
    !!lockedSlip?.run_period_end &&
    String(lockedSlip.run_period_end) < exitMonthEnd;
  if (lockedSlip && !lockedAlreadyInYtd) {
    // One-Time Earnings credits paid with that run are taxable salary outside gross_pay, the same
    // as the year-to-date adds for earlier runs (tax-payroll.server.ts priorPayslips).
    let lockedCredits = 0;
    if (lockedSlip.payroll_run_id) {
      const { creditsByRunAndEmployee } = await import("@/lib/payroll-reports");
      const { supabaseOneTimeLineStore } =
        await import("@/lib/payroll-lines.server");
      const credits = creditsByRunAndEmployee(
        await supabaseOneTimeLineStore(db).listForRuns([
          String(lockedSlip.payroll_run_id),
        ]),
      );
      lockedCredits = Number(
        credits.get(`${lockedSlip.payroll_run_id}|${employee.id}`) ?? 0,
      );
      // Taxable reimbursement claims paid by that run (0136) count too, as in the year-to-date.
      const { taxableClaimsByRunAndEmployee } =
        await import("@/lib/tax-payroll.server");
      const claims = await taxableClaimsByRunAndEmployee(
        db,
        [String(lockedSlip.payroll_run_id)],
        [employee.id],
      );
      lockedCredits = round2(
        lockedCredits +
          Number(
            claims.get(`${lockedSlip.payroll_run_id}|${employee.id}`) ?? 0,
          ),
      );
    }
    ytd.gross = round2(
      Number(ytd.gross) + Number(lockedSlip.gross_pay ?? 0) + lockedCredits,
    );
    ytd.basic = round2(Number(ytd.basic) + Number(lockedSlip.basic_wage ?? 0));
    ytd.hra = round2(Number(ytd.hra) + Number(lockedSlip.hra ?? 0));
    if (Number(lockedSlip.basic_wage ?? 0) > 0) ytd.monthsWithBasic += 1;
    ytd.pt = round2(Number(ytd.pt) + Number(lockedSlip.deduction_pt ?? 0));
    ytd.tds = round2(Number(ytd.tds) + Number(lockedSlip.deduction_tds ?? 0));
  }
  const monthGross = round2(Number(exitMonthSlip?.gross_pay ?? 0));
  const monthBasic = round2(Number(exitMonthSlip?.basic_wage ?? 0));
  const monthHra = round2(Number(exitMonthSlip?.hra ?? 0));
  const monthPt = round2(Number(exitMonthSlip?.deduction_pt ?? 0));

  const project = (lumpSums: number) =>
    calculateProjectedMonthlyTds({
      ytdGross: round2(Number(ytd.gross) + lumpSums),
      ytdTdsDeducted: Number(ytd.tds),
      currentMonthGross: monthGross,
      // The last month of this employment: everything still due is deducted now.
      monthsCompleted: 11,
      regime: profile?.regime ?? "new",
      declarations: profile?.declarations ?? {},
      // The engine multiplies these by 12, so pass the year's totals spread over 12 months.
      basicWageMonthly: round2((Number(ytd.basic) + monthBasic) / 12),
      hraMonthly: round2((Number(ytd.hra) + monthHra) / 12),
      monthsPaidHere: ytd.monthsWithBasic + (monthBasic > 0 ? 1 : 0),
      ytdPt: Number(ytd.pt),
      ptMonthly: monthPt,
      currentDate: lastWorkingDay,
      cutoffDate: profile?.cutoffDate,
      isPostCutoff: profile?.isPostCutoff,
    });

  const withLumps = project(args.taxableLumpSums);
  const flat = round2(Number(employee.monthly_tds || 0));
  const basis = {
    financialYear: inputs.financialYear,
    regime: profile?.regime ?? "new",
    declarationOnFile: Boolean(input?.declaration),
    ytdGross: round2(Number(ytd.gross)),
    ytdTdsDeducted: round2(Number(ytd.tds)),
    exitMonthGross: monthGross,
    taxableLumpSums: args.taxableLumpSums,
    projectedAnnualGross: round2(withLumps.projectedAnnualGross),
    annualTax: withLumps.annualTaxResult.totalAnnualTax,
  };
  if (flat > 0) {
    const without = project(0);
    const marginal = Math.max(
      0,
      withLumps.annualTaxResult.totalAnnualTax -
        without.annualTaxResult.totalAnnualTax,
    );
    // The exit month's flat TDS is due only when the settlement pays that month's wages.
    const monthPart = exitMonthSlip ? flat : 0;
    return {
      tds: round2(monthPart + marginal),
      source: "flat_monthly_plus_engine",
      basis: {
        ...basis,
        flatMonthlyTds: flat,
        marginalTaxOnLumpSums: marginal,
      },
    };
  }
  return {
    tds: round2(Math.max(0, withLumps.monthlyTds)),
    source: "tax_engine",
    basis,
  };
}

/**
 * REM-019 review 3: the TDS a saved draft carries, as an override for the
 * preview. `settlement_tds` is NOT NULL in the schema, so the stored figure is
 * always a number and is read back as the override the draft was saved with.
 */
function tdsOverrideFromRow(stored: unknown): number | undefined {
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
    .select("settlement_tds, gross_settlement, net_settlement")
    .eq("id", settlementId)
    .single();
  if (setErr) throw dbError(setErr, "Could not load F&F settlements.");
  // Wave 4 item 2: a draft never saved (all figures still the 0 defaults) has no TDS of its own
  // yet, so the preview shows the tax engine's figure instead of a silent 0.
  const neverSaved =
    Number(settlement?.settlement_tds ?? 0) === 0 &&
    Number(settlement?.gross_settlement ?? 0) === 0 &&
    Number(settlement?.net_settlement ?? 0) === 0;
  return calculateFnfDraftCore(db, settlementId, {
    settlementTds: neverSaved
      ? undefined
      : tdsOverrideFromRow(settlement?.settlement_tds),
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
    label: "Notice Buyout",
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
type SeparationPayslipDraft = Pick<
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
> &
  Partial<Pick<FnfDraft, "one_time_credits" | "one_time_deductions">>;

/** Payslip columns added by migration 0127. Before it runs they do not exist. */
const SEPARATION_PAYSLIP_0127_COLUMNS = [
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
 * Amounts are taken in computeFnfSettlement's order: the exit month's employee PF, ESI and PT,
 * then TDS, then recoveries (notice, assets, one-time deduction lines). When they exceed the
 * earnings, the slip shows what was taken and the rest stays on the settlement as its recovery
 * demand.
 *
 * Wave 4 item 2: deduction_pf, deduction_esi and deduction_pt are now withheld by the settlement
 * and are part of total_deductions, so the slip, the ECR and the settlement net all agree.
 * One-time credit lines paid in the settlement are added to gross_pay (they are taxable salary
 * paid with the exit month); one-time deduction lines are in deduction_other.
 */
export function buildSeparationPayslip(args: {
  settlementId: string;
  employeeId: string;
  employeeName: string;
  baseSalary: number;
  draft: SeparationPayslipDraft;
}) {
  const { draft } = args;
  const slip: Partial<ExitMonthSlip> = draft.exit_month_payslip ?? {};
  const monthKey = draft.last_working_day.slice(0, 7);
  const num = (v: unknown) => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };

  const oneTimeCredits = round2(num(draft.one_time_credits));
  const proratedPay = round2(
    num(draft.prorated_salary_amount ?? slip.gross_pay),
  );
  const grossPay = round2(proratedPay + oneTimeCredits);
  const leaveEncashment = round2(num(draft.leave_encashment_amount));
  const gratuity = round2(num(draft.gratuity_amount));
  const earnings = round2(grossPay + leaveEncashment + gratuity);
  const netPay = round2(num(draft.net_settlement));

  // Statutory deductions in order PF, ESI, PT, each up to what the earnings allow.
  let room = earnings;
  const takeUpTo = (amount: number) => {
    const t = round2(Math.max(0, Math.min(room, amount)));
    room = round2(room - t);
    return t;
  };
  const pfTaken = takeUpTo(num(slip.deduction_pf));
  const esiTaken = takeUpTo(num(slip.deduction_esi));
  const ptTaken = takeUpTo(num(slip.deduction_pt));
  const statutoryTaken = round2(pfTaken + esiTaken + ptTaken);

  const taken = Math.max(0, round2(earnings - netPay));
  const tdsTaken = round2(
    Math.max(
      0,
      Math.min(num(draft.settlement_tds), round2(taken - statutoryTaken)),
    ),
  );
  const recoveriesTaken = Math.max(
    0,
    round2(taken - statutoryTaken - tdsTaken),
  );
  const noticeTaken = round2(
    Math.min(num(draft.notice_recovery_amount), recoveriesTaken),
  );
  const assetTaken = round2(
    Math.min(
      num(draft.asset_recovery_amount),
      Math.max(0, recoveriesTaken - noticeTaken),
    ),
  );
  const otherTaken = round2(
    Math.max(0, recoveriesTaken - noticeTaken - assetTaken),
  );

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
    // Approved exit-month overtime is in gross_pay; shown on its own line, as on a run's payslip.
    overtime_hours: num(slip.overtime_hours),
    overtime_allowance: num(slip.overtime_allowance),
    deduction_pf: pfTaken,
    deduction_esi: esiTaken,
    deduction_pt: ptTaken,
    deduction_tds: tdsTaken,
    deduction_other: otherTaken,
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

type SeparationPayslip = ReturnType<typeof buildSeparationPayslip>;

/**
 * Before migration 0127: the exit-month slip as it was written before, without the settlement
 * columns (which do not exist yet). Its net is the exit month's own net, not the settlement net.
 */
function preMigrationSeparationPayslip(
  full: SeparationPayslip,
  draft: SeparationPayslipDraft,
  settlementTds: number,
) {
  const slip: Partial<ExitMonthSlip> = draft.exit_month_payslip ?? {};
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
const FNF_SELF_CONFIRM_REFUSED =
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

export const FNF_OWN_SETTLEMENT_REFUSED =
  "You cannot prepare or confirm your own full and final settlement. A different HR or Admin user must do it.";
export const FNF_PREPARED_BY_LEAVER =
  "This settlement was prepared by the employee who is leaving. Save the draft again, then a different HR user must prepare it before it can be confirmed.";

/**
 * Nobody works on their own exit: refuses when the acting user is the settlement's own employee
 * (employees.user_id), whatever their role, the Owner Override included. Migration 0140 makes the
 * database finalize function refuse the same; this check works before it is applied.
 */
export async function assertNotOwnSettlement(
  db: AdminClient,
  employeeId: string,
  actorUserId: string | null | undefined,
): Promise<void> {
  if (!actorUserId) return;
  const { data, error } = await db
    .from("employees")
    .select("user_id")
    .eq("id", employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  const own = data?.user_id;
  if (own && own === actorUserId) throw new Error(FNF_OWN_SETTLEMENT_REFUSED);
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
  const roles = (data ?? [])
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
  const { data, error } = await untypedClient(db)
    .from("payroll_owners")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    const code = error.code;
    const message = String(error.message ?? "");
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
  const { data: lockedRuns, error: runsErr } = await db
    .from("payroll_runs")
    .select("id")
    .lte("period_start", lastWorkingDay)
    .gte("period_end", lastWorkingDay)
    .in("status", ["finalized", "published"]);
  if (runsErr) throw dbError(runsErr, "Could not load payroll runs.");
  if (!lockedRuns || lockedRuns.length === 0) return false;
  const { data: slips, error: slipsErr } = await db
    .from("payslips")
    .select("id")
    .eq("employee_id", employeeId)
    .in(
      "payroll_run_id",
      lockedRuns.map((r) => r.id),
    );
  if (slipsErr) throw dbError(slipsErr, "Could not load payslips.");
  return (slips ?? []).length > 0;
}

async function separationSlipExists(
  db: AdminClient,
  employeeId: string,
  lastWorkingDay: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("payslips")
    .select("id")
    .eq("employee_id", employeeId)
    .eq("disbursement_channel", "off_cycle_settlement")
    .eq("period_start", isoDate(monthStart(lastWorkingDay.slice(0, 7))));
  if (error) throw dbError(error, "Could not load payslips.");
  return (data ?? []).length > 0;
}

/** A refusal raised inside the database function carries a plain-English message (code P0001). */
function rpcError(error: Parameters<typeof dbError>[0]): Error {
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

  // Nobody prepares or confirms their own exit (the Owner Override included).
  await assertNotOwnSettlement(db, settlement.employee_id, actorUserId);

  if (settlement.status === "settled") {
    if (!actorUserId) {
      throw new Error("Sign in to finalize a full and final settlement.");
    }
    return completeSettledFnf(db, settlement, actorUserId);
  }
  // Wave 4 item 6: a Notice Buyout above zero needs its approval line before finalising.
  const { assertNoticeBuyoutApproved } =
    await import("@/lib/offboarding.server");
  assertNoticeBuyoutApproved(settlement);

  const { data: employee, error: empErr } = await db
    .from("employees")
    .select(
      "id, name, offboarding_status, user_id, base_salary, pan, uan, esi_number",
    )
    .eq("id", settlement.employee_id)
    .single();
  if (empErr) throw dbError(empErr, "Could not load employee details.");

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
  const { data: clearances, error: clearancesErr } = await db
    .from("fnf_clearances")
    .select("id, checkpoint_name, status")
    .eq("settlement_id", settlement.id);
  if (clearancesErr)
    throw dbError(clearancesErr, "Could not load fnf clearances.");

  const pendingClearances = (clearances ?? []).filter(
    (c) => c.status === "pending",
  );
  if (pendingClearances.length > 0) {
    const names = pendingClearances.map((c) => c.checkpoint_name).join(", ");
    throw new Error(
      `Cannot finalize settlement: clearance checkpoints are still pending (${names}). All checkpoints must be cleared or waived first.`,
    );
  }

  // Block settle with pending leave on or before LWD
  const { data: pendingPreLwd, error: pendingPreLwdErr } = await db
    .from("leave_requests")
    .select("id, date")
    .eq("employee_id", settlement.employee_id)
    .lte("date", settlement.last_working_day)
    .eq("status", "pending");
  if (pendingPreLwdErr)
    throw dbError(pendingPreLwdErr, "Could not load leave requests.");

  if (pendingPreLwd && pendingPreLwd.length > 0) {
    const dates = pendingPreLwd.map((r) => r.date).join(", ");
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

  // Wave 4 item 2: exit-month attendance still awaiting approval would be priced as unpaid.
  if (recomputed.pending_attendance.length > 0) {
    throw new Error(fnfPendingAttendanceMessage(recomputed.pending_attendance));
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

  // A settlement the leaver prepared themselves (before this check existed) cannot be confirmed.
  if (
    employee?.user_id &&
    settlement.prepared_by_user_id === employee.user_id
  ) {
    throw new Error(FNF_PREPARED_BY_LEAVER);
  }

  // Same person confirming: only the Owner Override. Checked before anything is written.
  const selfConfirm = settlement.prepared_by_user_id === actorUserId;
  if (selfConfirm) {
    const isOwner = await readFnfOwnerFlag(db, actorUserId);
    if (isOwner !== true) throw new Error(FNF_SELF_CONFIRM_REFUSED);
  }

  // The Synthesized Separation Payslip is always written, even when a finalized run already paid
  // the exit month: leave encashment, gratuity and settlement TDS must sit on a payslip row for
  // Form 16 and 24Q to find. In that case the slip carries no wages (gross 0); it cannot join the
  // locked run (one slip per run and employee, and finalized runs refuse new slips), so the
  // database function stores it with no payroll run (off-cycle, period = the exit month).
  const payslip = buildSeparationPayslip({
    settlementId: settlement.id,
    employeeId: settlement.employee_id,
    employeeName: employee?.name || recomputed.employee_name || "",
    baseSalary: recomputed.base_salary,
    draft: recomputed,
  });

  const expected: Record<string, number | null> = {};
  for (const { column } of DRAFT_FIGURES) {
    expected[column] =
      settlement[column] == null ? null : Number(settlement[column]);
  }

  const { data: rpcData, error: rpcErr } = await untypedClient(db).rpc(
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
    await removeLeaverOneTimeLines(db, settlement, actorUserId);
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
    // Before 0127 the slip has no encashment or gratuity columns, so an exit month already paid
    // keeps the old behaviour (no separation slip).
    payslip: recomputed.exit_month_already_paid
      ? null
      : preMigrationSeparationPayslip(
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
  settlement: SettlementRow,
  actorUserId: string,
): Promise<FinalizeResult> {
  const settledAt = String(settlement.settled_at ?? new Date().toISOString());
  const { data: employee, error: empErr } = await db
    .from("employees")
    .select("id, name, offboarding_status, base_salary")
    .eq("id", settlement.employee_id)
    .single();
  if (empErr) throw dbError(empErr, "Could not load employee details.");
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
  const { data: futurePending, error: futureErr } = await db
    .from("leave_requests")
    .select("id")
    .eq("employee_id", settlement.employee_id)
    .gt("date", settlement.last_working_day)
    .eq("status", "pending");
  if (futureErr) throw dbError(futureErr, "Could not load leave requests.");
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
    // A retry finishes the one-time line clean-up if it did not run the first time.
    await removeLeaverOneTimeLines(db, settlement, actorUserId);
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
      baseSalary: recomputed.base_salary,
      draft: recomputed,
    });
  }

  const { data: rpcData, error: rpcErr } = await untypedClient(db).rpc(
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
    await removeLeaverOneTimeLines(db, settlement, actorUserId);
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
    settlement: SettlementRow;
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
    const draftRunIds = draftRuns.map((r) => r.id);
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
    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("pan, uan, esi_number")
      .eq("id", settlement.employee_id)
      .single();
    if (empErr) throw dbError(empErr, "Could not load employee details.");
    const { error: slipErr } = await db.from("payslips").insert({
      ...(args.payslip as TablesInsert<"payslips">),
      payroll_run_id: draftRuns?.[0]?.id ?? null,
      pan: emp?.pan ?? null,
      uan: emp?.uan ?? null,
      esi_number: emp?.esi_number ?? null,
      created_at: settledAt,
    });
    if (slipErr) throw dbError(slipErr, "Could not save payslips.");
  }

  // 4. Deactivate the employee and open the alumni window
  const { data: current, error: currentErr } = await db
    .from("employees")
    .select("offboarding_status")
    .eq("id", settlement.employee_id)
    .single();
  if (currentErr) throw dbError(currentErr, "Could not load employee details.");
  if (!isArchivedStatus(current?.offboarding_status)) {
    const { data: fnfSettings, error: fnfSettingsErr } = await db
      .from("fnf_settings")
      .select("alumni_portal_days")
      .eq("id", 1)
      .maybeSingle();
    if (fnfSettingsErr)
      throw dbError(fnfSettingsErr, "Could not load F&F settings.");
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
  const { data: pendingRequests, error: pendingErr } = await db
    .from("leave_requests")
    .select("id, employee_id, date")
    .eq("employee_id", settlement.employee_id)
    .gt("date", settlement.last_working_day)
    .eq("status", "pending");
  if (pendingErr) throw dbError(pendingErr, "Could not load leave requests.");

  if (pendingRequests && pendingRequests.length > 0) {
    const { syncRequest } = await import("@/lib/chain-flow.server");
    for (const req of pendingRequests) {
      const { error: eventErr } = await db.from("leave_request_events").insert({
        request_id: req.id,
        stage_order: null,
        action: "withdrawn",
        actor_employee_id: settlement.employee_id,
        comment: "Auto-withdrawn upon Full & Final settlement",
      });
      if (eventErr)
        throw dbError(eventErr, "Could not record the leave withdrawal.");
      await syncRequest(db, req.id, "withdrawn");
    }
    await notifyAfterLeaveWithdrawn(
      db,
      pendingRequests as { employee_id: string; date: string }[],
    );
  }

  // 6. The leaver's one-time lines were paid in the settlement: take them out of the draft run.
  await removeLeaverOneTimeLines(db, settlement, actorUserId);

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

/* ------------------------------------------------ pending attendance and the deadline alert */

/** Plain-English refusal listing exit-month days still awaiting approval. */
function fnfPendingAttendanceMessage(
  days: { date: string; code: string }[],
): string {
  const list = days
    .map((d) =>
      d.code ? `${formatIstDay(d.date)} (${d.code})` : formatIstDay(d.date),
    )
    .join(", ");
  return `Attendance in the exit month is still awaiting approval: ${list}. Approve or reject these days first, so they are not counted as unpaid days by mistake.`;
}

/** 2026-06-15 -> "15 Jun 2026" (an IST calendar date; no time zone conversion). */
export function formatIstDay(iso: string): string {
  const [y, m, d] = iso.split("-");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  if (!y || !m || !d) return iso;
  return `${Number(d)} ${months[Number(m) - 1] ?? m} ${y}`;
}

export const FNF_OVERDUE_NOTIFICATION = "fnf_overdue";

type OverdueSettlement = {
  settlementId: string;
  employeeId: string;
  employeeName: string;
  lastWorkingDay: string;
  finalDuesDeadline: string;
};

/**
 * Settlements past their Final Dues Deadline and not finalised yet, as of `todayIst` (YYYY-MM-DD,
 * IST). Nothing is blocked; this only reports.
 */
export async function listOverdueFnfSettlementsCore(
  db: AdminClient,
  todayIst: string,
): Promise<OverdueSettlement[]> {
  const { data: open, error } = await db
    .from("fnf_settlements")
    .select("*")
    .neq("status", "settled");
  if (error) throw dbError(error, "Could not load F&F settlements.");
  const rows: (SettlementRow & { final_dues_deadline?: string | null })[] =
    open ?? [];
  if (rows.length === 0) return [];
  const { data: emps, error: empErr } = await db
    .from("employees")
    .select("id, name, team_id, location_id")
    .in(
      "id",
      rows.map((r) => r.employee_id),
    );
  if (empErr) throw dbError(empErr, "Could not load employee details.");
  const empById = new Map((emps ?? []).map((e) => [e.id, e]));
  const out: OverdueSettlement[] = [];
  for (const s of rows) {
    const emp: {
      name?: string | null;
      team_id?: string | null;
      location_id?: string | null;
    } = empById.get(s.employee_id) ?? {};
    const deadline: string =
      s[FINAL_DUES_DEADLINE_COLUMN] ??
      (await finalDuesDeadlineFor(db, emp, s.last_working_day));
    if (!isFinalDuesOverdue(deadline, todayIst, s.status)) continue;
    out.push({
      settlementId: String(s.id),
      employeeId: String(s.employee_id),
      employeeName: String(emp.name ?? ""),
      lastWorkingDay: String(s.last_working_day),
      finalDuesDeadline: deadline,
    });
  }
  return out;
}

/** The IST calendar date of a timestamp. */
function istDateOf(timestamp: string): string {
  const ms = Date.parse(timestamp);
  if (Number.isNaN(ms)) return "";
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Alerts every HR and Admin user about each overdue settlement, at most once per settlement per
 * IST day. Meant for a daily scheduled job. Returns how many settlements were alerted.
 */
export async function alertOverdueFnfSettlementsCore(
  db: AdminClient,
  todayIst: string,
): Promise<number> {
  const overdue = await listOverdueFnfSettlementsCore(db, todayIst);
  if (overdue.length === 0) return 0;
  const { notify, usersWithRole } = await import("@/lib/notify.server");
  const recipients = [
    ...new Set([
      ...(await usersWithRole(db, "hr_admin")),
      ...(await usersWithRole(db, "admin")),
    ]),
  ];
  if (recipients.length === 0) return 0;
  let alerted = 0;
  for (const s of overdue) {
    const { data: sent, error: sentErr } = await db
      .from("notifications")
      .select("id, created_at")
      .eq("type", FNF_OVERDUE_NOTIFICATION)
      .eq("related_entity_id", s.settlementId);
    if (sentErr) throw dbError(sentErr, "Could not load notifications.");
    const sentToday = (sent ?? []).some(
      (n) => istDateOf(String(n.created_at ?? "")) === todayIst,
    );
    if (sentToday) continue;
    await notify(
      db,
      recipients.map((userId) => ({
        userId,
        type: FNF_OVERDUE_NOTIFICATION,
        entityType: "fnf_settlements",
        entityId: s.settlementId,
        message: `The full and final settlement for ${s.employeeName || "a leaver"} is overdue. It was due by ${formatIstDay(s.finalDuesDeadline)} (Exit Date ${formatIstDay(s.lastWorkingDay)} plus 2 working days).`,
      })),
    );
    alerted += 1;
  }
  return alerted;
}
