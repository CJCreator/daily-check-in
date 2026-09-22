/**
 * Core Full & Final (F&F) Settlement & Employee Offboarding Calculation Engine.
 * Implements ADR 0022, 0023, 0024, and 0025.
 */

export type OffboardingStatus =
  | "active"
  | "notice_period"
  | "clearance_pending"
  | "settlement_drafted"
  | "settled_and_archived";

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
 * Calculates continuous tenure years per the Payment of Gratuity Act 1972 convention.
 * Continuous service exceeding 6 months (> 180 days) in the final year is rounded up to a full year.
 */
export function computeCompletedYears(
  joinDateStr: string,
  lwdStr: string,
): number {
  const join = new Date(joinDateStr + "T00:00:00Z");
  const lwd = new Date(lwdStr + "T00:00:00Z");
  const diffTime = lwd.getTime() - join.getTime();
  if (diffTime <= 0) return 0;

  const totalDays = diffTime / (1000 * 60 * 60 * 24);
  const fullYears = Math.floor(totalDays / 365.25);
  const remainingDays = totalDays % 365.25;

  return remainingDays > 180 ? fullYears + 1 : fullYears;
}

/**
 * Calculates statutory gratuity.
 * Formula: (daysMultiplier * lastBasic * completedYears) / monthDivisor
 */
export function computeGratuity({
  basicWage,
  completedYears,
  minYears = 5.0,
  statutoryCap = 2000000,
  daysMultiplier = 15,
  monthDivisor = 26,
  forceWaiveTenure = false,
}: {
  basicWage: number;
  completedYears: number;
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
    (daysMultiplier * basicWage * completedYears) / Math.max(1, monthDivisor);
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
