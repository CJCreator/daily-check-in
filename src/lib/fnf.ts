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

export type FnfStatus = "draft" | "approved" | "settled";

export type EncashmentWageBasis = "basic_only" | "gross_salary";
export type EncashmentDivisor =
  "standard_days" | "calendar_days" | "fixed_30_days";

export type FnfSettings = {
  id: number;
  encashment_wage_basis: EncashmentWageBasis;
  encashment_divisor: EncashmentDivisor;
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
 */
export function computeFnfSettlement({
  proratedSalary,
  leaveEncashment,
  gratuity,
  noticeRecovery,
  assetRecovery,
  settlementTds,
}: {
  proratedSalary: number;
  leaveEncashment: number;
  gratuity: number;
  noticeRecovery: number;
  assetRecovery: number;
  settlementTds: number;
}): {
  totalEarnings: number;
  totalRecoveries: number;
  grossSettlement: number;
  netSettlement: number;
  recoveryDemandAmount: number;
} {
  const totalEarnings = round2(proratedSalary + leaveEncashment + gratuity);
  const totalRecoveries = round2(noticeRecovery + assetRecovery);

  // If recoveries exceed total earnings, net settlement floors at ₹0.00
  // and the remaining deficit becomes a formal Recovery Demand.
  if (totalRecoveries > totalEarnings) {
    const recoveryDemandAmount = round2(totalRecoveries - totalEarnings);
    return {
      totalEarnings,
      totalRecoveries,
      grossSettlement: 0,
      netSettlement: 0,
      recoveryDemandAmount,
    };
  }

  const grossSettlement = round2(totalEarnings - totalRecoveries);
  const netSettlement = Math.max(0, round2(grossSettlement - settlementTds));

  return {
    totalEarnings,
    totalRecoveries,
    grossSettlement,
    netSettlement,
    recoveryDemandAmount: 0,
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
