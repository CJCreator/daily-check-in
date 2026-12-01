/**
 * Core Full & Final (F&F) Settlement & Employee Offboarding Calculation Engine.
 * Implements ADR 0022, 0023, 0024, and 0025.
 */

export type OffboardingStatus =
  | "active"
  | "notice_period"
  | "clearance_pending"
  | "settlement_drafted"
  | "alumni"
  | "settled_and_archived";

/**
 * Employees past their final settlement. `alumni` is the 90-day self-service
 * window (D6); `settled_and_archived` is the state after that window closes.
 */
export function isArchivedStatus(status: string | null | undefined): boolean {
  return status === "alumni" || status === "settled_and_archived";
}

/** The end of the alumni window: settlement time plus the configured days. */
export function alumniAccessUntil(
  settledAtIso: string,
  allowedDays: number = DEFAULT_FNF_SETTINGS.alumni_portal_days,
): string {
  const days = Math.max(1, Math.floor(allowedDays));
  return new Date(
    Date.parse(settledAtIso) + days * 24 * 60 * 60 * 1000,
  ).toISOString();
}

export type FnfStatus = "draft" | "settled";

export type EncashmentWageBasis = "basic_only" | "gross_salary";
export type EncashmentDivisor =
  "standard_days" | "calendar_days" | "fixed_30_days";

export type FnfSettings = {
  id: number;
  encashment_wage_basis: EncashmentWageBasis;
  encashment_divisor: EncashmentDivisor;
  /**
   * Divisor for the notice-pay recovery, a setting of its own (migration 0128). Absent or null
   * (before 0128, or never set) means "same as encashment_divisor", the behaviour until now.
   */
  notice_divisor?: EncashmentDivisor | null;
  default_notice_days: number;
  gratuity_min_years: number;
  gratuity_statutory_cap: number;
  gratuity_days_multiplier: number;
  gratuity_month_divisor: number;
  alumni_portal_days: number;
  updated_at: string;
};

export const DEFAULT_FNF_SETTINGS: FnfSettings = {
  id: 1,
  encashment_wage_basis: "basic_only",
  encashment_divisor: "standard_days",
  default_notice_days: 60,
  gratuity_min_years: 5.0,
  gratuity_statutory_cap: 2000000.0, // 20 Lakhs statutory cap
  gratuity_days_multiplier: 15,
  gratuity_month_divisor: 26,
  alumni_portal_days: 90,
  updated_at: new Date().toISOString(),
};

export type ClearanceStatus = "pending" | "cleared" | "waived";

export type ClearanceCheckpointCatalog = {
  id: string;
  title: string;
  department: string;
  description: string | null;
  sort_order: number;
  created_at: string;
};

export type FnfClearance = {
  id: string;
  settlement_id: string;
  checkpoint_name: string;
  department: string;
  status: ClearanceStatus;
  recovery_amount: number;
  cleared_by: string | null;
  notes: string | null;
  updated_at: string;
  /** Set when this checkpoint is "Return <asset>": cleared only by the return or a recorded recovery. */
  asset_assignment_id?: string | null;
};

export type FnfSettlement = {
  id: string;
  employee_id: string;
  status: FnfStatus;
  resignation_date: string;
  last_working_day: string;
  exit_reason: string | null;
  notice_required_days: number;
  notice_served_days: number;
  notice_shortfall_days: number;
  notice_recovery_amount: number;
  notice_waived: boolean;
  notice_waiver_reason: string | null;
  /** Notice Buyout approval line (wave 4 item 6, migration 0131). */
  notice_buyout_approved_by?: string | null;
  notice_buyout_approved_at?: string | null;
  notice_buyout_reason?: string | null;
  notice_buyout_approved_amount?: number | null;
  /** Final Dues Deadline, stored after migration 0128. */
  final_dues_deadline?: string | null;
  prorated_salary_amount: number;
  prorated_payable_days: number;
  encashed_days: number;
  leave_encashment_amount: number;
  gratuity_amount: number;
  gratuity_years: number;
  gratuity_waived: boolean;
  asset_recovery_amount: number;
  gross_settlement: number;
  settlement_tds: number;
  net_settlement: number;
  recovery_demand_amount: number;
  notes: string | null;
  approved_by: string | null;
  settled_at: string | null;
  created_at: string;
  updated_at: string;
};

export function round2(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

/**
 * F32 (Decision D11): Gratuity tenure calculation.
 *
 * Returns both the raw completed years (used for eligibility, never rounded
 * up — 4 years 7 months is 4.something, not 5) and the rounded years (used
 * for the amount calculation, where the Gratuity Act rounds up a remainder
 * of > 6 months / 180 days to the next full year).
 *
 * Use `completedYears` to check eligibility (>= minYears).
 * Use `roundedYears` to compute the monetary amount.
 */
export function computeCompletedYears(
  joinDateStr: string,
  lwdStr: string,
): { completedYears: number; roundedYears: number } {
  const join = new Date(joinDateStr + "T00:00:00Z");
  const lwd = new Date(lwdStr + "T00:00:00Z");
  const diffTime = lwd.getTime() - join.getTime();
  if (diffTime <= 0) return { completedYears: 0, roundedYears: 0 };

  const totalDays = diffTime / (1000 * 60 * 60 * 24);
  const fullYears = Math.floor(totalDays / 365.25);
  const remainingDays = totalDays % 365.25;

  // completedYears: exact tenure (fractional, never rounded up) — for eligibility
  const completedYears = totalDays / 365.25;
  // roundedYears: rounded per the Gratuity Act convention (>= 182 days / 6 months rounds up) — for amount
  const roundedYears = remainingDays >= 182 ? fullYears + 1 : fullYears;

  return { completedYears, roundedYears };
}

/**
 * Calculates statutory gratuity.
 * Formula: (daysMultiplier * lastBasic * completedYears) / monthDivisor
 */
export function computeGratuity({
  basicWage,
  completedYears,
  roundedYears,
  minYears = 5.0,
  statutoryCap = 2000000,
  daysMultiplier = 15,
  monthDivisor = 26,
  forceWaiveTenure = false,
}: {
  basicWage: number;
  /** F32/D11: exact, unrounded tenure — decides eligibility (>= minYears). */
  completedYears: number;
  /** F32/D11: Gratuity Act-rounded tenure — used for the amount only. */
  roundedYears: number;
  minYears?: number;
  statutoryCap?: number;
  daysMultiplier?: number;
  monthDivisor?: number;
  forceWaiveTenure?: boolean;
}): number {
  if (completedYears < minYears && !forceWaiveTenure) {
    return 0;
  }
  const raw =
    (daysMultiplier * basicWage * roundedYears) / Math.max(1, monthDivisor);
  return Math.min(statutoryCap, round2(raw));
}

/**
 * Resolves the effective day divisor for leave encashment and notice period recovery.
 */
export function resolveDivisor({
  divisorType,
  standardDays = 30,
  calendarDaysInMonth = 30,
}: {
  divisorType: EncashmentDivisor;
  standardDays?: number;
  calendarDaysInMonth?: number;
}): number {
  if (divisorType === "calendar_days") return calendarDaysInMonth;
  if (divisorType === "fixed_30_days") return 30;
  return standardDays || 30;
}

/** The divisor type used for notice pay: its own setting, else the encashment divisor. */
export function noticeDivisorType(settings: {
  encashment_divisor: EncashmentDivisor | string;
  notice_divisor?: EncashmentDivisor | string | null;
}): EncashmentDivisor {
  const valid = ["standard_days", "calendar_days", "fixed_30_days"];
  const own = settings.notice_divisor;
  if (own && valid.includes(own)) return own as EncashmentDivisor;
  return (
    valid.includes(settings.encashment_divisor)
      ? settings.encashment_divisor
      : "standard_days"
  ) as EncashmentDivisor;
}

/**
 * Whether a leave balance is paid out at exit (CONTEXT.md: Encashable Leave Type).
 *
 * After migration 0128 every attendance code carries is_encashable (true or false) and only true
 * is paid. A code without the flag at all (before 0128) keeps the old rule: every leave balance
 * except Comp-Off is paid. Comp-Off is never paid, whatever the flag says.
 */
export function isEncashableCode(code: {
  short_code?: string | null;
  is_comp_off_credit_target?: boolean | null;
  is_encashable?: boolean | null;
}): boolean {
  if (code.is_comp_off_credit_target || code.short_code === "CCL") return false;
  if (typeof code.is_encashable === "boolean") return code.is_encashable;
  return true;
}

/** Section 10(10AA)(ii) ceiling on tax-free leave encashment at exit (non-government), INR. */
export const LEAVE_ENCASHMENT_EXEMPTION_LIMIT = 2500000;
/** Section 10(10)(ii) ceiling on tax-free gratuity, INR. */
export const GRATUITY_EXEMPTION_LIMIT = 2000000;

/**
 * The taxable part of the settlement's lump sums, for the settlement TDS.
 *
 * Assumptions to confirm with the CA (kept simple on purpose):
 *  - Leave encashment (section 10(10AA)(ii)): exempt up to the least of the amount paid,
 *    INR 25 lakh and 10 months of basic pay (basic is taken as "salary"; DA is not modelled).
 *    Exemptions used with earlier employers are not known, so they are not deducted.
 *  - Gratuity (section 10(10)(ii)): exempt up to INR 20 lakh when it is paid under the Payment of
 *    Gratuity Act, that is when the tenure rule is met. Gratuity paid only because HR waived the
 *    tenure rule is ex gratia and fully taxable.
 * Both exemptions apply under the old and the new regime.
 */
export function settlementTaxableLumpSums(args: {
  leaveEncashment: number;
  gratuity: number;
  monthlyBasic: number;
  gratuityUnderAct: boolean;
}): {
  encashmentExempt: number;
  gratuityExempt: number;
  taxableEncashment: number;
  taxableGratuity: number;
} {
  const encash = Math.max(0, round2(args.leaveEncashment));
  const gratuity = Math.max(0, round2(args.gratuity));
  const encashmentExempt = round2(
    Math.min(
      encash,
      LEAVE_ENCASHMENT_EXEMPTION_LIMIT,
      Math.max(0, 10 * args.monthlyBasic),
    ),
  );
  const gratuityExempt = args.gratuityUnderAct
    ? round2(Math.min(gratuity, GRATUITY_EXEMPTION_LIMIT))
    : 0;
  return {
    encashmentExempt,
    gratuityExempt,
    taxableEncashment: round2(encash - encashmentExempt),
    taxableGratuity: round2(gratuity - gratuityExempt),
  };
}

/** Adds days to a YYYY-MM-DD date (calendar arithmetic, no time zone involved). */
export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Final Dues Deadline (CONTEXT.md): the Exit Date plus two working days. Holidays and week-offs
 * are skipped; the caller says which dates are not working days for this employee. Dates are IST
 * calendar dates (YYYY-MM-DD), so no time zone conversion happens here.
 */
export function finalDuesDeadline(
  exitDate: string,
  isNonWorkingDay: (isoDate: string) => boolean,
  workingDays: number = 2,
): string {
  let date = exitDate;
  let counted = 0;
  // A year of non-working days in a row is impossible; the cap only guards a bad calendar.
  for (let guard = 0; counted < workingDays && guard < 366; guard += 1) {
    date = addDaysIso(date, 1);
    if (!isNonWorkingDay(date)) counted += 1;
  }
  return date;
}

/**
 * Overdue: today (IST) is after the Final Dues Deadline and the settlement is not finalised yet.
 * Nothing is blocked by this; it only flags the settlement and alerts HR.
 */
export function isFinalDuesOverdue(
  deadline: string | null | undefined,
  todayIst: string,
  status: string | null | undefined,
): boolean {
  if (!deadline || status === "settled") return false;
  return todayIst > deadline;
}

/**
 * Calculates leave encashment payout.
 */
export function computeLeaveEncashment({
  encashedDays,
  wageBasisAmount,
  divisor,
}: {
  encashedDays: number;
  wageBasisAmount: number;
  divisor: number;
}): number {
  if (encashedDays <= 0 || wageBasisAmount <= 0) return 0;
  const perDay = wageBasisAmount / Math.max(1, divisor);
  return round2(encashedDays * perDay);
}

/**
 * Computes notice shortfall days.
 */
export function computeNoticeShortfall(
  requiredDays: number,
  servedDays: number,
): number {
  return Math.max(0, requiredDays - servedDays);
}

/**
 * Computes notice shortfall recovery amount.
 */
export function computeNoticeRecovery({
  grossSalary,
  shortfallDays,
  divisor,
  waived = false,
}: {
  grossSalary: number;
  shortfallDays: number;
  divisor: number;
  waived?: boolean;
}): number {
  if (waived || shortfallDays <= 0 || grossSalary <= 0) return 0;
  const perDay = grossSalary / Math.max(1, divisor);
  return round2(perDay * shortfallDays);
}

/**
 * Comprehensive F&F Settlement calculation reconciling earnings, recoveries, taxes, and deficit.
 *
 * Order in which amounts are taken from the earnings (wave 4 item 2):
 *   1. the exit month's statutory deductions (employee PF, ESI, PT), the same figures the
 *      Synthesized Separation Payslip and the ECR show;
 *   2. TDS, so a TDS shortfall is never dropped;
 *   3. recoveries: notice, then assets, then one-time deduction lines.
 * Whatever cannot be taken (normally only recoveries) becomes the Recovery Demand. A part of TDS or
 * statutory deductions that could not be withheld is reported as tdsShortfall/statutoryShortfall
 * and is also added to the Recovery Demand, so it is never lost.
 *
 * With no statutory deductions and no one-time lines (all default to 0) the results are the same
 * as before whenever TDS fits in the payout.
 */
export function computeFnfSettlement({
  proratedSalary,
  leaveEncashment,
  gratuity,
  noticeRecovery,
  assetRecovery,
  settlementTds,
  statutoryDeductions = 0,
  oneTimeCredits = 0,
  oneTimeDeductions = 0,
}: {
  proratedSalary: number;
  leaveEncashment: number;
  gratuity: number;
  noticeRecovery: number;
  assetRecovery: number;
  settlementTds: number;
  /** Exit-month employee PF + ESI + PT. 0 when the exit month was paid in a regular run. */
  statutoryDeductions?: number;
  /** One-time credit lines (bonus, arrears...) the leaver had in the exit month's draft run. */
  oneTimeCredits?: number;
  /** One-time deduction lines the leaver had in the exit month's draft run. */
  oneTimeDeductions?: number;
}): {
  totalEarnings: number;
  totalRecoveries: number;
  grossSettlement: number;
  netSettlement: number;
  recoveryDemandAmount: number;
  statutoryTaken: number;
  statutoryShortfall: number;
  tdsTaken: number;
  tdsShortfall: number;
  recoveriesTaken: number;
} {
  const pos = (v: number) => Math.max(0, round2(Number(v) || 0));
  const totalEarnings = round2(
    pos(proratedSalary) +
      pos(leaveEncashment) +
      pos(gratuity) +
      pos(oneTimeCredits),
  );
  const totalRecoveries = round2(
    pos(noticeRecovery) + pos(assetRecovery) + pos(oneTimeDeductions),
  );
  const statutory = pos(statutoryDeductions);
  const tds = pos(settlementTds);

  const statutoryTaken = round2(Math.min(totalEarnings, statutory));
  const afterStatutory = round2(totalEarnings - statutoryTaken);
  const tdsTaken = round2(Math.min(afterStatutory, tds));
  const available = round2(afterStatutory - tdsTaken);
  const recoveriesTaken = round2(Math.min(available, totalRecoveries));
  const netSettlement = round2(available - recoveriesTaken);
  const statutoryShortfall = round2(statutory - statutoryTaken);
  const tdsShortfall = round2(tds - tdsTaken);
  const recoveryDemandAmount = round2(
    totalRecoveries - recoveriesTaken + tdsShortfall + statutoryShortfall,
  );

  return {
    totalEarnings,
    totalRecoveries,
    // Earnings less recoveries, before statutory deductions and TDS (floors at 0).
    grossSettlement: Math.max(0, round2(totalEarnings - totalRecoveries)),
    netSettlement: netSettlement + 0,
    recoveryDemandAmount: recoveryDemandAmount + 0,
    statutoryTaken,
    statutoryShortfall,
    tdsTaken,
    tdsShortfall,
    recoveriesTaken,
  };
}

/**
 * Validates whether an employee's alumni portal access window is active.
 * Defaults to 90 days from last_working_day.
 */
export function isAlumniAccessActive(
  lastWorkingDay: string | null | undefined,
  allowedDays: number = DEFAULT_FNF_SETTINGS.alumni_portal_days,
  nowMs: number = Date.now(),
): boolean {
  if (!lastWorkingDay) return false;
  const lwdDate = new Date(lastWorkingDay + "T00:00:00Z");
  if (Number.isNaN(lwdDate.getTime())) return false;
  const windowMs = allowedDays * 24 * 60 * 60 * 1000;
  return nowMs <= lwdDate.getTime() + windowMs;
}

/**
 * Whether an archived employee can still use the alumni portal. An `alumni`
 * row runs to alumni_access_until (set at settlement). A legacy
 * `settled_and_archived` row keeps the last-working-day rule.
 */
export function alumniWindowOpen(
  employee: {
    offboarding_status?: string | null;
    alumni_access_until?: string | null;
    last_working_day?: string | null;
    exit_date?: string | null;
  },
  allowedDays: number = DEFAULT_FNF_SETTINGS.alumni_portal_days,
  nowMs: number = Date.now(),
): boolean {
  if (employee.offboarding_status === "alumni") {
    if (!employee.alumni_access_until) return false;
    const until = Date.parse(employee.alumni_access_until);
    return !Number.isNaN(until) && nowMs <= until;
  }
  return isAlumniAccessActive(
    employee.last_working_day || employee.exit_date,
    allowedDays,
    nowMs,
  );
}
