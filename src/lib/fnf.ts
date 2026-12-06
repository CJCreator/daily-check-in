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
  /** Wave 4 item 3 (migration 0129): why the tenure rule was waived. */
  gratuity_waiver_reason?: string | null;
  /** Death or Disability Exit (0129). Null for every other exit. */
  exit_cause?: ExitCause | null;
  /** Who receives the gratuity on a Death or Disability Exit (0129). */
  nominee_name?: string | null;
  nominee_relationship?: string | null;
  /** Reason given when the preparer confirmed their own settlement as payroll owner (0129). */
  owner_confirm_reason?: string | null;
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
  const DAY = 86_400_000;
  const join = Date.parse(joinDateStr + "T00:00:00Z");
  const lwd = Date.parse(lwdStr + "T00:00:00Z");
  if (!Number.isFinite(join) || !Number.isFinite(lwd) || lwd < join)
    return { completedYears: 0, roundedYears: 0 };

  // Service counts both the start day and the Last Working Day, so it runs up to the day after the
  // LWD. A year is complete on its calendar anniversary: join 2020-01-01 with LWD 2024-12-31 is
  // exactly 5 years. Leap years are handled by the calendar, not by a 365.25-day average. A
  // 29 February start has its anniversary on 1 March in other years (Date.UTC rolls it over).
  const end = lwd + DAY;
  const [y, m, d] = joinDateStr.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const anniversary = (n: number) => Date.UTC(y + n, m - 1, d);
  let fullYears = 0;
  while (anniversary(fullYears + 1) <= end) fullYears += 1;

  // completedYears: exact tenure (whole years plus the part-year, never rounded up), for
  // eligibility. Exactly N years gives N.
  const yearStart = anniversary(fullYears);
  const remainingDays = Math.round((end - yearStart) / DAY);
  const yearLength = Math.round((anniversary(fullYears + 1) - yearStart) / DAY);
  const completedYears = fullYears + remainingDays / yearLength;
  // roundedYears: a final part-year of 182 days (6 months) or more counts as a full year, for the
  // amount. Owner's company policy (wave 4 item 3), more generous than the Act; pinned by
  // tests/unit/gratuity-rules.test.ts. Do not change without the owner. The part-year is counted
  // inclusively, the same as eligibility.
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
  exitCause = null,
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
  /** Death or Disability Exit: gratuity is payable whatever the tenure. */
  exitCause?: ExitCause | null;
}): number {
  if (
    completedYears < minYears &&
    !gratuityTenureSkipped({ gratuityWaived: forceWaiveTenure, exitCause })
  ) {
    return 0;
  }
  const raw =
    (daysMultiplier * basicWage * roundedYears) / Math.max(1, monthDivisor);
  return Math.min(statutoryCap, round2(raw));
}

/* ------------------------------------------------ gratuity rules (wave 4 item 3) */

/** CONTEXT.md: Death or Disability Exit. Every other exit has no cause recorded (null). */
export type ExitCause = "death" | "disability";

export const EXIT_CAUSES: readonly ExitCause[] = ["death", "disability"];

/** Reads the recorded exit cause; anything else (including before migration 0129) is null. */
export function exitCauseOf(value: unknown): ExitCause | null {
  return value === "death" || value === "disability" ? value : null;
}

/** Plain-English label for an exit cause. */
export function exitCauseLabel(cause: ExitCause | null | undefined): string {
  if (cause === "death") return "Death";
  if (cause === "disability") return "Disability";
  return "Any other exit";
}

/**
 * Whether the 5-year tenure rule is skipped: a Death or Disability Exit always skips it (Payment
 * of Gratuity Act, section 4(1) proviso), and HR may waive it for any other exit with a reason.
 */
export function gratuityTenureSkipped(args: {
  gratuityWaived: boolean;
  exitCause?: ExitCause | null;
}): boolean {
  return Boolean(args.gratuityWaived) || exitCauseOf(args.exitCause) !== null;
}

/**
 * Whether the gratuity is paid under the Payment of Gratuity Act (so tax-free up to the
 * section 10(10)(ii) limit): the tenure rule is met, or it is a Death or Disability Exit.
 * Gratuity paid only because HR waived the tenure rule is not under the Act.
 */
export function gratuityPaidUnderAct(args: {
  gratuity: number;
  completedYears: number;
  minYears: number;
  exitCause?: ExitCause | null;
}): boolean {
  if (!(args.gratuity > 0)) return false;
  return (
    exitCauseOf(args.exitCause) !== null || args.completedYears >= args.minYears
  );
}

/** Shortest reason accepted for a waiver or an owner self-confirm. */
export const MIN_REASON_LENGTH = 5;

/** A trimmed reason, or null when it is blank or too short to explain anything. */
export function cleanReason(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < MIN_REASON_LENGTH) return null;
  return text.slice(0, 1000);
}

export const NOTICE_WAIVER_REASON_REQUIRED =
  "Give a reason for waiving the Notice Buyout (at least 5 characters).";
export const GRATUITY_WAIVER_REASON_REQUIRED =
  "Give a reason for waiving the 5-year gratuity rule (at least 5 characters).";
export const NOMINEE_REQUIRED =
  "For a death or disability exit, enter the nominee or legal heir who receives the gratuity, and their relationship to the employee.";
export const OWNER_CONFIRM_REASON_REQUIRED =
  "You prepared this settlement. To confirm it yourself as the payroll owner, give a reason (at least 5 characters).";

/**
 * Checks the waiver and nominee inputs of a settlement draft and returns them cleaned.
 * Throws the plain-English problem when a waiver has no reason or a Death or Disability Exit has
 * no nominee. A Death or Disability Exit needs no gratuity waiver: the tenure rule never applies.
 */
export function validateGratuityInputs(input: {
  notice_waived?: unknown;
  notice_waiver_reason?: unknown;
  gratuity_waived?: unknown;
  gratuity_waiver_reason?: unknown;
  exit_cause?: unknown;
  nominee_name?: unknown;
  nominee_relationship?: unknown;
}): {
  notice_waived: boolean;
  notice_waiver_reason: string | null;
  gratuity_waived: boolean;
  gratuity_waiver_reason: string | null;
  exit_cause: ExitCause | null;
  nominee_name: string | null;
  nominee_relationship: string | null;
} {
  const exitCause = exitCauseOf(input.exit_cause);
  const noticeWaived = Boolean(input.notice_waived);
  const gratuityWaived = exitCause ? false : Boolean(input.gratuity_waived);
  const noticeReason = noticeWaived
    ? cleanReason(input.notice_waiver_reason)
    : null;
  if (noticeWaived && !noticeReason)
    throw new Error(NOTICE_WAIVER_REASON_REQUIRED);
  const gratuityReason = gratuityWaived
    ? cleanReason(input.gratuity_waiver_reason)
    : null;
  if (gratuityWaived && !gratuityReason)
    throw new Error(GRATUITY_WAIVER_REASON_REQUIRED);
  const text = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null;
  const nomineeName = exitCause ? text(input.nominee_name) : null;
  const nomineeRelationship = exitCause
    ? text(input.nominee_relationship)
    : null;
  if (exitCause && (!nomineeName || !nomineeRelationship))
    throw new Error(NOMINEE_REQUIRED);
  return {
    notice_waived: noticeWaived,
    notice_waiver_reason: noticeReason,
    gratuity_waived: gratuityWaived,
    gratuity_waiver_reason: gratuityReason,
    exit_cause: exitCause,
    nominee_name: nomineeName,
    nominee_relationship: nomineeRelationship,
  };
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
