/**
 * Single source of truth for payroll maths. Screens and server functions all
 * read the breakdown from here — the shape of the formula never changes, only
 * the parameters stored in `salary_rules`.
 *
 *   Loss of Pay days = unmarked / unapproved days
 *                    + Casual Leave beyond the accrued allowance
 *                    + floor(Late Arrivals / late_arrivals_per_lop)
 *
 *   Payable Days     = scopedDays - Loss of Pay days
 *                    = (Present + Paid Holiday + Week Off + OD/WFH + Comp-off + Allowed CL)
 *                      - Late LOP
 *
 *   Gross            = base_salary / standard_days_per_period * Payable Days
 *   Basic Wage       = Gross * (basic_percentage / 100)
 *   PF               = 12% of Basic Wage, capped at the PF wage ceiling (see epf-ceiling.ts:
 *                      ₹15,000 before 17 Sep 2026, ₹25,000 from then, so ₹1,800 / ₹3,000 a month)
 *   ESI              = 0.75% of Gross for an employee covered in the ESI Contribution Period
 *                      (contractual monthly wage <= ₹21,000 at the period's start)
 *   PT               = slab amount for Gross (pt_slabs), else pt_amount if Gross >= pt_threshold_gross
 *   TDS              = monthly tax deduction
 *   Net              = Gross - Total Deductions
 *
 * When deductions are more than the pay available, they are taken in this fixed order until the
 * pay runs out: PF, ESI, PT, TDS, other. The stored PF, ESI, PT and TDS are what was actually
 * taken (see capDeductionsInOrder).
 *
 * One-Time Earnings (migration 0122) sit outside Gross:
 *   Net              = Gross + one-time credits - one-time deductions - Total Deductions
 *                      (+ reimbursements, added by the server)
 * Credits are taxable (they raise the TDS projection) but are NOT PF, ESI or PT wages, so the
 * statutory bases above are unchanged by them. See computePayslip for the details.
 */

import {
  categoryOf,
  summarize,
  weightFor,
  type CodeTreatmentMap,
  type Summary,
} from "@/lib/attendance";
import { monthRange } from "@/lib/month";
import { formatNumberIn } from "@/lib/format";
import type { Json, Tables } from "@/integrations/supabase/types";
import { round2 } from "@/lib/fnf";
import { resolvePfWageCeiling } from "@/lib/epf-ceiling";
import {
  computeProfessionalTax,
  parsePtStateRules,
  type PtBasis,
  type PtSlab,
  type PtStateRules,
  type PtWorkLocation,
} from "@/lib/professional-tax";
import {
  calculateProjectedMonthlyTds,
  type TaxDeclarations,
  type TaxRegime,
} from "@/lib/tax";
import { computeOvertimeAndNightHours, type WorkSession } from "@/lib/worktime";

export type WeekOffPattern =
  "five_day" | "six_day" | "alternate_saturday" | "custom";

export type PayDivisorStrategy =
  "fixed_standard_days" | "actual_calendar_days" | "actual_working_days";

export type {
  PtSlab,
  PtSlabGenderExemption,
  PtSlabMonthOverride,
  PtStateRule,
  PtStateRules,
  PtWorkLocation,
  PtBasis,
} from "@/lib/professional-tax";
export { matchPtSlab } from "@/lib/professional-tax";

export type RuleParams = {
  standard_days_per_period: number;
  cl_monthly_allowance: number;
  late_arrivals_per_lop: number;
  basic_percentage: number;
  pt_amount: number;
  pt_threshold_gross: number;
  max_cl_carry_forward: number;
  pf_rate_percentage: number;
  pf_wage_ceiling: number;
  /**
   * Set by ruleFor on runs created after the 2026 EPF ceiling change (RuleSnapshot.pfCeilingByDate).
   * When true, a `pf_wage_ceiling` of 15,000 / 25,000 follows the statutory ceiling for the pay
   * period (resolvePfWageCeiling). Absent on older runs, whose frozen ceiling is used as it stands.
   */
  pf_ceiling_by_date?: boolean | undefined;
  esi_rate_percentage: number;
  esi_wage_ceiling: number;
  week_off_pattern: WeekOffPattern;
  custom_week_off_days: number[];
  payroll_cutoff_day: number;
  pay_divisor_strategy: PayDivisorStrategy;
  hra_percentage: number;
  pt_slabs: PtSlab[] | null;
  /**
   * PT slabs per state (migration 0125). Optional: missing before 0125 and on older run
   * snapshots, which means every employee gets the company default (today's behaviour).
   */
  pt_state_rules?: PtStateRules | null | undefined;
  ot_daily_threshold_hours: number;
  ot_weekly_threshold_hours: number;
  ot_multiplier: number;
  night_shift_start: string;
  night_shift_end: string;
  night_premium_multiplier: number;
  rounding_rule: string;
  rounding_threshold_minutes: number;
};

export type SalaryRule = {
  id: string;
  team_id: string | null;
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
  pay_divisor_strategy?: PayDivisorStrategy | string | null;
  hra_percentage?: number | null;
  pt_slabs?: PtSlab[] | Json | null;
  pt_state_rules?: PtStateRules | null | undefined;
  ot_daily_threshold_hours?: number | null;
  ot_weekly_threshold_hours?: number | null;
  ot_multiplier?: number | null;
  night_shift_start?: string | null;
  night_shift_end?: string | null;
  night_premium_multiplier?: number | null;
  rounding_rule?: string | null;
  rounding_threshold_minutes?: number | null;
};

export const DEFAULT_RULE: RuleParams = {
  standard_days_per_period: 30,
  cl_monthly_allowance: 1,
  late_arrivals_per_lop: 4,
  basic_percentage: 50,
  pt_amount: 200,
  pt_threshold_gross: 15000,
  max_cl_carry_forward: 3,
  pf_rate_percentage: 12.0,
  pf_wage_ceiling: 15000,
  esi_rate_percentage: 0.75,
  esi_wage_ceiling: 21000,
  week_off_pattern: "five_day",
  custom_week_off_days: [0, 6],
  payroll_cutoff_day: 0,
  pay_divisor_strategy: "fixed_standard_days",
  hra_percentage: 40,
  pt_slabs: null,
  ot_daily_threshold_hours: 9.0,
  ot_weekly_threshold_hours: 48.0,
  ot_multiplier: 2.0,
  night_shift_start: "22:00:00",
  night_shift_end: "06:00:00",
  night_premium_multiplier: 1.25,
  rounding_rule: "quarter_nearest",
  rounding_threshold_minutes: 15,
};

/** Attendance-code Payroll Treatment, snapshotted at run creation. */
type SnapshotCodeTreatment = {
  codeId: string;
  shortCode: string;
  treatment: string;
  weight: number | null;
};

/** The `leave_rules` row shape needed to reproduce a run's leave math. */
type SnapshotLeaveRule = {
  codeId: string;
  teamId: string | null;
  monthlyAllowance: number;
  annualQuota: number | null;
  maxCarryForward: number;
};

/**
 * Company profile fields the payslip PDF renders, snapshotted at run
 * creation so a later Settings edit (e.g. a relabeled deduction) never
 * changes an already-created run's payslips.
 */
type SnapshotCompanyProfile = {
  legal_name: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  cin: string | null;
  gstin: string | null;
  pan: string | null;
  payslip_title: string | null;
  show_late_arrivals: boolean | null;
  show_comp_off: boolean | null;
  other_deductions_label: string | null;
  signatory_name: string | null;
  signatory_designation: string | null;
  payslip_disclaimer: string | null;
  logo_url: string | null;
  logo_pdf_url: string | null;
};

export type RuleSnapshot = {
  org: RuleParams;
  teams: Record<string, RuleParams>;
  /**
   * True on runs created once the PF wage ceiling became date-effective (S.O. 5109(E), 2026).
   * Older snapshots leave it out, so their PF keeps the ceiling they were calculated with.
   */
  pfCeilingByDate?: boolean;
  /** Attendance-code treatments as configured when the run was created. */
  codeTreatments?: SnapshotCodeTreatment[];
  /** Leave rules (per code/team) as configured when the run was created. */
  leaveRules?: SnapshotLeaveRule[];
  /** Company profile fields the payslip PDF uses, as of run creation. */
  companyProfile?: SnapshotCompanyProfile | null;
};

/** `{ pt_state_rules }` when there are state rules, else nothing (the key is left out). */
function ptStateRulesField(rules: PtStateRules | null): {
  pt_state_rules?: PtStateRules;
} {
  return rules ? { pt_state_rules: rules } : {};
}

/**
 * Resolves rule parameters with sparse inheritance.
 * Unspecified fields fall back to `fallback` (which defaults to DEFAULT_RULE).
 */
export function toParams(
  rule: Partial<SalaryRule | RuleParams> | null | undefined,
  fallback: RuleParams = DEFAULT_RULE,
): RuleParams {
  return {
    standard_days_per_period: Number(
      rule?.standard_days_per_period ?? fallback.standard_days_per_period,
    ),
    cl_monthly_allowance: Number(
      rule?.cl_monthly_allowance ?? fallback.cl_monthly_allowance,
    ),
    late_arrivals_per_lop: Number(
      rule?.late_arrivals_per_lop ?? fallback.late_arrivals_per_lop,
    ),
    basic_percentage: Number(
      rule?.basic_percentage ?? fallback.basic_percentage,
    ),
    pt_amount: Number(rule?.pt_amount ?? fallback.pt_amount),
    pt_threshold_gross: Number(
      rule?.pt_threshold_gross ?? fallback.pt_threshold_gross,
    ),
    max_cl_carry_forward: Number(
      rule?.max_cl_carry_forward ?? fallback.max_cl_carry_forward,
    ),
    pf_rate_percentage: Number(
      rule?.pf_rate_percentage ?? fallback.pf_rate_percentage,
    ),
    pf_wage_ceiling: Number(rule?.pf_wage_ceiling ?? fallback.pf_wage_ceiling),
    // Kept only when set (by ruleFor), so rules from older runs keep exactly their old shape.
    ...((rule as Partial<RuleParams> | null | undefined)?.pf_ceiling_by_date ===
    true
      ? { pf_ceiling_by_date: true }
      : {}),
    esi_rate_percentage: Number(
      rule?.esi_rate_percentage ?? fallback.esi_rate_percentage,
    ),
    esi_wage_ceiling: Number(
      rule?.esi_wage_ceiling ?? fallback.esi_wage_ceiling,
    ),
    week_off_pattern: (rule?.week_off_pattern ??
      fallback.week_off_pattern) as WeekOffPattern,
    custom_week_off_days: Array.isArray(rule?.custom_week_off_days)
      ? rule.custom_week_off_days
      : fallback.custom_week_off_days,
    payroll_cutoff_day: Number(
      rule?.payroll_cutoff_day ?? fallback.payroll_cutoff_day ?? 0,
    ),
    pay_divisor_strategy: (rule?.pay_divisor_strategy ??
      fallback.pay_divisor_strategy ??
      "fixed_standard_days") as PayDivisorStrategy,
    hra_percentage: Number(
      rule?.hra_percentage ?? fallback.hra_percentage ?? 40,
    ),
    pt_slabs: Array.isArray(rule?.pt_slabs)
      ? (rule.pt_slabs as PtSlab[])
      : (fallback.pt_slabs ?? null),
    // Only present when set, so rules without state slabs keep exactly their old shape.
    ...ptStateRulesField(
      parsePtStateRules(rule?.pt_state_rules) ??
        parsePtStateRules(fallback.pt_state_rules),
    ),
    ot_daily_threshold_hours: Number(
      rule?.ot_daily_threshold_hours ??
        fallback.ot_daily_threshold_hours ??
        9.0,
    ),
    ot_weekly_threshold_hours: Number(
      rule?.ot_weekly_threshold_hours ??
        fallback.ot_weekly_threshold_hours ??
        48.0,
    ),
    ot_multiplier: Number(rule?.ot_multiplier ?? fallback.ot_multiplier ?? 2.0),
    night_shift_start: String(
      rule?.night_shift_start ?? fallback.night_shift_start ?? "22:00:00",
    ),
    night_shift_end: String(
      rule?.night_shift_end ?? fallback.night_shift_end ?? "06:00:00",
    ),
    night_premium_multiplier: Number(
      rule?.night_premium_multiplier ??
        fallback.night_premium_multiplier ??
        1.25,
    ),
    rounding_rule: String(
      rule?.rounding_rule ?? fallback.rounding_rule ?? "quarter_nearest",
    ),
    rounding_threshold_minutes: Number(
      rule?.rounding_threshold_minutes ??
        fallback.rounding_threshold_minutes ??
        15,
    ),
  };
}

/** Check if a date is a scheduled week-off based on week-off pattern */
export function isWeekOff(
  dateStr: string,
  pattern: WeekOffPattern = "five_day",
  customDays: number[] = [0, 6],
): boolean {
  const d = new Date(dateStr + "T00:00:00Z");
  const day = d.getUTCDay(); // 0 = Sunday, 6 = Saturday

  if (pattern === "five_day") {
    return day === 0 || day === 6;
  }
  if (pattern === "six_day") {
    return day === 0;
  }
  if (pattern === "alternate_saturday") {
    if (day === 0) return true;
    if (day === 6) {
      // 2nd and 4th Saturday off
      const dayOfMonth = d.getUTCDate();
      const weekIndex = Math.floor((dayOfMonth - 1) / 7) + 1;
      return weekIndex === 2 || weekIndex === 4;
    }
    return false;
  }
  if (pattern === "custom") {
    return customDays.includes(day);
  }
  return day === 0 || day === 6;
}

/** Build the snapshot stored on a payroll run at creation time using sparse inheritance. */
export function buildSnapshot(rules: SalaryRule[]): RuleSnapshot {
  const orgRow = rules.find((r) => r.team_id === null);
  const org = toParams(orgRow, DEFAULT_RULE);
  const teams: Record<string, RuleParams> = {};
  for (const rule of rules) {
    if (rule.team_id) {
      teams[rule.team_id] = toParams(rule, org);
    }
  }
  return { org, teams, pfCeilingByDate: true };
}

/** Build the code-treatments slice of `rule_snapshot` from `attendance_codes` rows. */
export function buildCodeTreatmentsSnapshot(
  rows: {
    id: string;
    short_code: string;
    payroll_treatment: string | null;
    day_weight: number | string | null;
  }[],
): SnapshotCodeTreatment[] {
  return rows.map((c) => ({
    codeId: c.id,
    shortCode: c.short_code,
    treatment: c.payroll_treatment ?? "unpaid_loss_of_pay",
    weight:
      c.day_weight !== null && c.day_weight !== undefined
        ? Number(c.day_weight)
        : null,
  }));
}

/** Build the leave-rules slice of `rule_snapshot` from `leave_rules` rows. */
export function buildLeaveRulesSnapshot(
  rows: {
    code_id: string;
    team_id: string | null;
    monthly_allowance: number | string | null;
    annual_quota: number | string | null;
    max_carry_forward: number | string | null;
  }[],
): SnapshotLeaveRule[] {
  return rows.map((r) => ({
    codeId: r.code_id,
    teamId: r.team_id ?? null,
    monthlyAllowance: Number(r.monthly_allowance ?? 0),
    annualQuota:
      r.annual_quota !== null && r.annual_quota !== undefined
        ? Number(r.annual_quota)
        : null,
    maxCarryForward: Number(r.max_carry_forward ?? 0),
  }));
}

/** Build the company-profile slice of `rule_snapshot` from a `company_profile` row. */
export function buildCompanyProfileSnapshot(
  row: Record<string, unknown> | null | undefined,
): SnapshotCompanyProfile | null {
  if (!row) return null;
  const cp = row as Partial<SnapshotCompanyProfile>;
  return {
    legal_name: cp.legal_name ?? null,
    address_line1: cp.address_line1 ?? null,
    address_line2: cp.address_line2 ?? null,
    city: cp.city ?? null,
    state: cp.state ?? null,
    pincode: cp.pincode ?? null,
    cin: cp.cin ?? null,
    gstin: cp.gstin ?? null,
    pan: cp.pan ?? null,
    payslip_title: cp.payslip_title ?? null,
    show_late_arrivals: cp.show_late_arrivals ?? null,
    show_comp_off: cp.show_comp_off ?? null,
    other_deductions_label: cp.other_deductions_label ?? null,
    signatory_name: cp.signatory_name ?? null,
    signatory_designation: cp.signatory_designation ?? null,
    payslip_disclaimer: cp.payslip_disclaimer ?? null,
    logo_url: cp.logo_url ?? null,
    logo_pdf_url: cp.logo_pdf_url ?? null,
  };
}

/**
 * The company profile a run's payslips are printed with: what the run froze, or today's profile
 * for a run that froze none. Runs frozen before the logo was kept take today's logo.
 */
export function payslipProfile<
  F extends Record<string, unknown>,
  L extends Record<string, unknown>,
>(
  frozen: F | null | undefined,
  live: L | null | undefined,
): F | L | null | undefined {
  if (frozen === undefined) return live;
  if (frozen === null || "logo_url" in frozen) return frozen;
  return {
    ...frozen,
    logo_url: live?.["logo_url"] ?? null,
    logo_pdf_url: live?.["logo_pdf_url"] ?? null,
  };
}

/** The rule that applies to one employee: their team's override, else the org default. */
export function ruleFor(
  snapshot: RuleSnapshot | null | undefined,
  teamId: string | null,
): RuleParams {
  if (!snapshot) return DEFAULT_RULE;
  const params =
    teamId && snapshot.teams?.[teamId]
      ? toParams(snapshot.teams[teamId], snapshot.org)
      : toParams(snapshot.org, DEFAULT_RULE);
  return snapshot.pfCeilingByDate
    ? { ...params, pf_ceiling_by_date: true }
    : params;
}

/**
 * Maps a raw `salary_rules` row to the sparse SalaryRule shape buildSnapshot takes. NULL stays
 * null so toParams inherits it. Every parameter the payroll maths reads is copied, including the
 * overtime, night-shift and rounding settings, so a run recalculates the same way later.
 */
export function salaryRuleFromRow(row: Record<string, unknown>): SalaryRule {
  const r = row as Partial<
    Tables<"salary_rules"> & { pt_state_rules: unknown }
  >;
  const num = (v: unknown) =>
    v === null || v === undefined || v === "" ? null : Number(v);
  const str = (v: unknown) =>
    v === null || v === undefined || v === "" ? null : String(v);
  return {
    id: r.id as string,
    team_id: r.team_id ?? null,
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
    pt_slabs: Array.isArray(r.pt_slabs) ? (r.pt_slabs as PtSlab[]) : null,
    // Absent before migration 0125: left out, so the company default applies.
    ...ptStateRulesField(parsePtStateRules(r.pt_state_rules)),
    ot_daily_threshold_hours: num(r.ot_daily_threshold_hours),
    ot_weekly_threshold_hours: num(r.ot_weekly_threshold_hours),
    ot_multiplier: num(r.ot_multiplier),
    night_shift_start: str(r.night_shift_start),
    night_shift_end: str(r.night_shift_end),
    night_premium_multiplier: num(r.night_premium_multiplier),
    rounding_rule: str(r.rounding_rule),
    rounding_threshold_minutes: num(r.rounding_threshold_minutes),
  };
}

/**
 * An ESI contribution (employee 0.75% or employer 3.25% of the month's wages), rounded UP to the
 * next whole rupee, as ESIC requires contributions to be rounded to the next higher rupee (rule
 * reference to be confirmed with the CA). The tiny tolerance keeps an exact rupee (for example 0.75% of 20,000
 * = 150) from becoming 151 through floating-point noise. The payslip and the ESIC working paper
 * both use this, so they always agree.
 */
export function esiContribution(wages: number, ratePercent: number): number {
  const raw =
    (Math.max(0, Number(wages) || 0) * Number(ratePercent || 0)) / 100;
  if (!(raw > 0)) return 0;
  return Math.ceil(raw - 1e-7);
}

/**
 * First day of the ESI Contribution Period that contains `dateIso` (yyyy-mm-dd):
 * 1 April for April-September, 1 October for October-March.
 */
export function esiContributionPeriodStart(dateIso: string): string {
  const year = parseInt(dateIso.slice(0, 4), 10);
  const month = parseInt(dateIso.slice(5, 7), 10);
  if (month >= 4 && month <= 9) return `${year}-04-01`;
  if (month >= 10) return `${year}-10-01`;
  return `${year - 1}-10-01`;
}

/** Monthly base salary in force on `dateIso`: the latest history row from on or before it, else the default. */
export function contractualWageOn(args: {
  dateIso: string;
  defaultBaseSalary: number;
  salaryHistory?: { effective_from: string; base_salary: number }[] | undefined;
}): number {
  let wage: number | null = null;
  let latest = "";
  for (const row of args.salaryHistory ?? []) {
    if (row.effective_from <= args.dateIso && row.effective_from >= latest) {
      latest = row.effective_from;
      wage = Number(row.base_salary);
    }
  }
  return round2(wage ?? args.defaultBaseSalary ?? 0);
}

/**
 * The contractual monthly wage that decides ESI coverage for the wage month ending `periodEnd`:
 * the wage in force at the start of its ESI Contribution Period, or on the joining date for an
 * employee who joined during that period. Coverage decided this way holds for the whole period.
 */
export function esiContractualWageFor(args: {
  periodEnd: string;
  joinDate?: string | null | undefined;
  defaultBaseSalary: number;
  salaryHistory?: { effective_from: string; base_salary: number }[] | undefined;
}): number {
  const periodStart = esiContributionPeriodStart(args.periodEnd);
  const decidedOn =
    args.joinDate && args.joinDate > periodStart ? args.joinDate : periodStart;
  return contractualWageOn({
    dateIso: decidedOn,
    defaultBaseSalary: args.defaultBaseSalary,
    salaryHistory: args.salaryHistory,
  });
}

const DEDUCTION_KEYS = ["pf", "esi", "pt", "tds", "other"] as const;

/**
 * What HR asked to deduct on a stored payslip, for a recalculation to start from. The
 * `deduction_*` columns hold what was actually taken, which low pay may have reduced, so the asked
 * amounts are kept in `manual_deductions.requested`. Older rows only have the columns; there an
 * itemised list still shows what was asked.
 */
export function requestedDeductions(
  payslip: Record<string, unknown>,
): DeductionsOverride {
  const marker = (payslip["manual_deductions"] ?? null) as
    | (Record<string, unknown> & {
        requested?: Record<string, number>;
        itemized_deductions?: CustomDeductionItem[];
      })
    | null;
  const out: DeductionsOverride = {};
  if (!marker) return out;
  const items = Array.isArray(marker.itemized_deductions)
    ? marker.itemized_deductions
    : undefined;
  const payRanOut =
    Number(payslip["total_deductions"] ?? 0) >=
    Number(payslip["gross_pay"] ?? 0) - 0.005;
  for (const key of DEDUCTION_KEYS) {
    const stored = payslip[`deduction_${key}`];
    if (!marker[key] || stored === null || stored === undefined) continue;
    const asked = marker.requested?.[key];
    if (asked !== undefined) out[key] = Number(asked);
    else if (key === "other" && items && payRanOut)
      // Cut only by low pay: with pay to spare, a lower figure is one HR chose.
      out[key] = Math.max(
        Number(stored),
        round2(items.reduce((sum, i) => sum + Number(i.amount || 0), 0)),
      );
    else out[key] = Number(stored);
  }
  if (items) out.itemized_deductions = items;
  return out;
}

/** Itemised deductions as actually taken: filled in order until `applied` runs out. */
export function appliedItemizedDeductions<T extends { amount: number }>(
  items: readonly T[],
  applied: number,
): T[] {
  let left = Math.max(0, round2(applied));
  return items.map((item) => {
    const amount = Math.min(Math.max(0, round2(Number(item.amount))), left);
    left = round2(left - amount);
    return { ...item, amount };
  });
}

/** The employed days in a period that are neither a week off nor a company holiday. */
export function workingDatesInScope(args: {
  periodDates: readonly string[];
  start: string;
  countUntil: string;
  holidayDates: ReadonlySet<string>;
  isWeekOff: (date: string) => boolean;
}): string[] {
  return args.periodDates.filter(
    (d) =>
      d >= args.start &&
      d <= args.countUntil &&
      !args.holidayDates.has(d) &&
      !args.isWeekOff(d),
  );
}

/**
 * Whether any day counts as worked or paid: work on any day, leave the balance covers, or a week
 * off or holiday marked on what would otherwise be a working day.
 */
function hasPaidDay(args: {
  dated: readonly { date: string; code: string }[];
  workingDates: ReadonlySet<string>;
  paidLeaveDays: number;
  treatmentMap: CodeTreatmentMap | undefined;
}): boolean {
  if (args.paidLeaveDays > 0) return true;
  return args.dated.some((entry) => {
    if (isUnpaidCode(entry.code, args.treatmentMap)) return false;
    if (weightFor(entry.code, args.treatmentMap) <= 0) return false;
    const kind = summarize([entry.code], args.treatmentMap);
    // Leave is judged from the balance above, not from the code.
    if (kind.casual_leave > 0) return false;
    if (kind.week_off > 0 || kind.paid_holiday > 0)
      return args.workingDates.has(entry.date);
    return true;
  });
}

/**
 * The most payable days, in whole days, still paid at payable / divisor in a period of `days`
 * days. Used as a floor just above that point, so that pay never drops as payable days rise
 * (in a 31-day month, 15.5 payable days would otherwise pay less than 15).
 */
function mostPaidByDays(days: number): number {
  return Math.ceil(days / 2) - 1;
}

/** Puts any difference between the part lines and the month's pay on the last parts. */
function makePartsAddUp(parts: SubPeriodProration[], total: number): void {
  let left = round2(total - parts.reduce((sum, sp) => sum + sp.grossPay, 0));
  for (let i = parts.length - 1; i >= 0 && left !== 0; i--) {
    const sp = parts[i]!;
    const gross = Math.max(0, round2(sp.grossPay + left));
    left = round2(left - (gross - sp.grossPay));
    sp.grossPay = gross;
    sp.lopDeduction = Math.max(0, round2(sp.nominalSalary - gross));
  }
}

/**
 * Takes deductions from the pay available in a fixed order: PF, ESI, PT, TDS, then other. Each is
 * reduced to what is left once the ones before it are taken, so the stored amounts equal what was
 * actually deducted and their sum never exceeds `available`.
 */
export function capDeductionsInOrder(
  available: number,
  wanted: { pf: number; esi: number; pt: number; tds: number; other: number },
): { pf: number; esi: number; pt: number; tds: number; other: number } {
  let left = Math.max(0, round2(available));
  const take = (amount: number) => {
    const t = Math.min(Math.max(0, round2(amount)), left);
    left = round2(left - t);
    return t;
  };
  const pf = take(wanted.pf);
  const esi = take(wanted.esi);
  const pt = take(wanted.pt);
  const tds = take(wanted.tds);
  const other = take(wanted.other);
  return { pf, esi, pt, tds, other };
}

type SubPeriodProration = {
  startDate: string;
  endDate: string;
  baseSalary: number;
  dailyRate: number;
  calendarDays: number;
  scopedDays: number;
  payableDays: number;
  lossOfPayDays: number;
  nominalSalary: number;
  lopDeduction: number;
  grossPay: number;
};

type SalarySubPeriod = {
  startDate: string;
  endDate: string;
  baseSalary: number;
};

export type PayslipBreakdown = {
  present_days: number;
  paid_holidays: number;
  week_offs: number;
  on_duty_wfh_days: number;
  comp_off_days: number;
  casual_leave_days: number;
  late_arrivals: number;
  loss_of_pay_days: number;
  payable_days: number;
  base_salary: number;
  gross_pay: number;
  basic_wage: number;
  hra: number;
  special_allowance: number;
  overtime_hours: number;
  overtime_allowance: number;
  deduction_pf: number;
  deduction_esi: number;
  deduction_pt: number;
  deduction_tds: number;
  deduction_other: number;
  total_deductions: number;
  deductions: number; // legacy alias for total_deductions
  net_pay: number;
  sub_periods?: SubPeriodProration[] | undefined;
  /** Sum of One-Time Earning credits in net_pay. Present only when the run has lines. */
  one_time_credits?: number | undefined;
  /** Sum of one-time deduction lines taken from net_pay. Present only when the run has lines. */
  one_time_deductions?: number | undefined;
  /** Deduction lines that did not fit in the pay left after statutory deductions (not taken). */
  one_time_deductions_unrecovered?: number | undefined;
  /** No day worked or on paid leave, so no salary. Absent otherwise. */
  absent_every_working_day?: boolean | undefined;
  /** What the pay was too low to take, per deduction. Absent when all was taken. */
  deductions_not_taken?:
    | { pf: number; esi: number; pt: number; tds: number; other: number }
    | undefined;
  /** How PT was worked out (state slabs, no-PT state, or the company default). */
  pt_basis?: PtBasis | undefined;
  /** Standard name of the work-location state PT followed; null when the default was used. */
  pt_state?: string | null | undefined;
  /** Set when the company default was used because the work state is missing or not set up. */
  pt_needs_fixing_reason?: string | null | undefined;
};

/** Kinds of One-Time Earning / Payroll Adjustment line. */
export const ONE_TIME_LINE_KINDS = [
  "bonus",
  "arrears",
  "incentive",
  "adjustment",
] as const;
export type OneTimeLineKind = (typeof ONE_TIME_LINE_KINDS)[number];
export type OneTimeLineDirection = "credit" | "deduction";

export const ONE_TIME_KIND_LABELS: Record<OneTimeLineKind, string> = {
  bonus: "Bonus",
  arrears: "Arrears",
  incentive: "Incentive",
  adjustment: "Payroll Adjustment",
};

export const ONE_TIME_REASON_MIN = 5;
export const ONE_TIME_REASON_MAX = 500;
const ONE_TIME_AMOUNT_MAX = 100_000_000;

/** One line as stored in payroll_one_time_lines (migration 0122). */
export type OneTimeLine = {
  id: string;
  employee_id: string;
  kind: OneTimeLineKind;
  direction: OneTimeLineDirection;
  amount: number;
  reason: string;
  /** The run it is paid or recovered in. Null while a Payroll Adjustment is pending. */
  payroll_run_id: string | null;
  /** The published run a Payroll Adjustment was raised against. */
  source_run_id: string | null;
  claimed_at: string | null;
  created_by: string;
  created_at: string;
};

/**
 * Checks and cleans what HR typed for a line. Throws a plain-English message.
 * Amount is INR, above zero, at most two decimals.
 */
export function validateOneTimeLineInput(input: {
  kind: unknown;
  direction: unknown;
  amount: unknown;
  reason: unknown;
}): {
  kind: OneTimeLineKind;
  direction: OneTimeLineDirection;
  amount: number;
  reason: string;
} {
  const kind = String(input.kind ?? "") as OneTimeLineKind;
  if (!(ONE_TIME_LINE_KINDS as readonly string[]).includes(kind))
    throw new Error("Choose bonus, arrears, incentive or adjustment.");
  const direction = String(input.direction ?? "");
  if (direction !== "credit" && direction !== "deduction")
    throw new Error(
      "Choose whether the line is paid to or recovered from the employee.",
    );
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    throw new Error("Enter an amount above zero.");
  if (amount > ONE_TIME_AMOUNT_MAX) throw new Error("Enter a smaller amount.");
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6)
    throw new Error("Enter the amount in rupees with at most two decimals.");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < ONE_TIME_REASON_MIN)
    throw new Error(
      `Give a reason for this line (at least ${ONE_TIME_REASON_MIN} characters).`,
    );
  if (reason.length > ONE_TIME_REASON_MAX)
    throw new Error(`Keep the reason under ${ONE_TIME_REASON_MAX} characters.`);
  return {
    kind,
    direction,
    amount: Math.round(amount * 100) / 100,
    reason,
  };
}

/** Credits and deductions of a set of lines (one employee's lines in one run). */
export function sumOneTimeLines(
  lines: readonly { direction: string; amount: number | string }[],
): { credits: number; deductions: number } {
  let credits = 0;
  let deductions = 0;
  for (const line of lines) {
    const amount = Number(line.amount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    if (line.direction === "credit") credits += amount;
    else if (line.direction === "deduction") deductions += amount;
  }
  return { credits: round2(credits), deductions: round2(deductions) };
}

export function dayCount(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86_400_000) + 1;
}

/**
 * Resolves salary sub-periods for an employee within a payroll run period.
 * Identifies mid-period salary revisions from salary history and splits the period.
 */
export function resolveSalarySubPeriods(args: {
  periodStart: string;
  periodEnd: string;
  defaultBaseSalary: number;
  salaryHistory?:
    | {
        effective_from: string;
        effective_to?: string | null | undefined;
        base_salary: number;
      }[]
    | undefined;
}): SalarySubPeriod[] {
  const { periodStart, periodEnd, defaultBaseSalary, salaryHistory } = args;
  if (!salaryHistory || salaryHistory.length === 0) {
    return [
      {
        startDate: periodStart,
        endDate: periodEnd,
        baseSalary: defaultBaseSalary,
      },
    ];
  }

  const validRecords = salaryHistory
    .filter((r) => r.effective_from <= periodEnd)
    .sort((a, b) => a.effective_from.localeCompare(b.effective_from));

  if (validRecords.length === 0) {
    return [
      {
        startDate: periodStart,
        endDate: periodEnd,
        baseSalary: defaultBaseSalary,
      },
    ];
  }

  const atStartRecords = validRecords.filter(
    (r) => r.effective_from <= periodStart,
  );
  const lastAtStart = atStartRecords[atStartRecords.length - 1];
  const initialSalary = lastAtStart
    ? Number(lastAtStart.base_salary)
    : defaultBaseSalary;

  const midRevisions = validRecords.filter(
    (r) => r.effective_from > periodStart && r.effective_from <= periodEnd,
  );

  if (midRevisions.length === 0) {
    return [
      {
        startDate: periodStart,
        endDate: periodEnd,
        baseSalary: initialSalary,
      },
    ];
  }

  const prevDay = (isoDate: string): string => {
    const d = new Date(isoDate + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };

  const subPeriods: SalarySubPeriod[] = [];
  let currentStart = periodStart;
  let currentSalary = initialSalary;

  for (const rev of midRevisions) {
    const revDate = rev.effective_from;
    const subEnd = prevDay(revDate);
    if (subEnd >= currentStart) {
      subPeriods.push({
        startDate: currentStart,
        endDate: subEnd,
        baseSalary: currentSalary,
      });
    }
    currentStart = revDate;
    currentSalary = Number(rev.base_salary);
  }

  if (currentStart <= periodEnd) {
    subPeriods.push({
      startDate: currentStart,
      endDate: periodEnd,
      baseSalary: currentSalary,
    });
  }

  return subPeriods;
}

export type CustomDeductionItem = {
  id: string;
  name: string;
  amount: number;
};

type DeductionsOverride = {
  pf?: number;
  esi?: number;
  pt?: number;
  tds?: number;
  other?: number;
  itemized_deductions?: CustomDeductionItem[];
};

/**
 * Leave charged against the allowance per code, from the dated attendance slots: a
 * half-day slot weighs at most 0.5, the same rule as leaveSlotWeight in leave-balance.server.ts
 * and the day-weight sums below. Entries that are not leave (present, PH, WO) weigh nothing.
 */
export function casualWeightByCodeFromSlots(
  datedAttendance: readonly { code: string; slot?: string | null }[],
  treatmentMap?: CodeTreatmentMap,
): Map<string, number> {
  const codeWeight = new Map<string, number>();
  const used = new Map<string, number>();
  for (const entry of datedAttendance) {
    let w = codeWeight.get(entry.code);
    if (w === undefined) {
      w = summarize([entry.code], treatmentMap).casual_leave;
      codeWeight.set(entry.code, w);
    }
    if (!(w > 0)) continue;
    const weighted =
      entry.slot && entry.slot !== "full_day" ? Math.min(0.5, w) : w;
    used.set(entry.code, round2((used.get(entry.code) ?? 0) + weighted));
  }
  return used;
}

/**
 * Whether a marked code is unpaid (the "other" category), decided the same way summarize does:
 * the configured Payroll Treatment first, the built-in short-code table only for codes without
 * one. Reading the built-in table alone priced every configured leave code it does not list
 * (PL, SL, EL, ...) as Loss of Pay whenever dated attendance was given.
 */
function isUnpaidCode(code: string, treatmentMap?: CodeTreatmentMap): boolean {
  if (!treatmentMap?.[code]) return categoryOf(code) === "other";
  return summarize([code], treatmentMap).other > 0;
}

function casualWeightByCode(
  approvedCodes: string[],
  treatmentMap?: CodeTreatmentMap,
): Map<string, number> {
  const weights = new Map<string, number>();
  for (const code of approvedCodes) {
    if (weights.has(code)) continue;
    weights.set(code, summarize([code], treatmentMap).casual_leave);
  }
  const used = new Map<string, number>();
  for (const code of approvedCodes) {
    const w = weights.get(code) ?? 0;
    if (w > 0) used.set(code, (used.get(code) ?? 0) + w);
  }
  return used;
}

/**
 * The pay period the PF wage ceiling is read for: the given dates, else the span of the salary
 * sub-periods (resolveSalarySubPeriods covers the run's period), else the calendar month of
 * periodYear/periodMonth. Null when none is known (the configured ceiling is then used as is).
 */
function pfPeriodOf(input: {
  periodStart?: string | undefined;
  periodEnd?: string | undefined;
  salarySubPeriods?: SalarySubPeriod[] | undefined;
  periodYear?: number | undefined;
  periodMonth?: number | undefined;
}): { start: string; end: string } | null {
  if (input.periodStart) {
    return {
      start: input.periodStart,
      end: input.periodEnd ?? input.periodStart,
    };
  }
  const subs = input.salarySubPeriods;
  if (
    subs &&
    subs.length > 0 &&
    subs[0]!.startDate &&
    subs[subs.length - 1]!.endDate
  ) {
    return { start: subs[0]!.startDate, end: subs[subs.length - 1]!.endDate };
  }
  const y = Number(input.periodYear);
  const m = Number(input.periodMonth);
  if (
    Number.isInteger(y) &&
    Number.isInteger(m) &&
    m >= 1 &&
    m <= 12 &&
    y > 1900
  ) {
    const { from, to } = monthRange(`${y}-${String(m).padStart(2, "0")}`);
    return { start: from, end: to };
  }
  return null;
}

export function computePayslip(input: {
  /** Short codes of every *approved* attendance entry in the period. */
  approvedCodes: string[];
  /** Calendar days of the period the employee was on the payroll for. */
  scopedDays: number;
  baseSalary: number;
  rule: RuleParams;
  /** Balance going into the period, used for codes without their own entry below. */
  availableLeaveBalance?: number;
  /**
   * Balance going into the period per leave code (short code). When given, each leave
   * code is checked against its own balance, not the Casual Leave pool.
   */
  leaveAvailableByCode?: Record<string, number>;
  isPfEligible?: boolean;
  pfCapped?: boolean;
  /**
   * The pay period (yyyy-mm-dd), used for the date-effective PF wage ceiling. When left out it is
   * taken from `salarySubPeriods` (which span the run's period), else from periodYear/periodMonth.
   */
  periodStart?: string | undefined;
  periodEnd?: string | undefined;
  isEsiEligible?: boolean;
  /**
   * Contractual monthly wage at the start of the ESI Contribution Period (see
   * esiContractualWageFor). When given, it alone decides ESI coverage for the month, so a covered
   * employee stays covered even if this month's gross goes above the ceiling. When omitted, the
   * month's gross decides (older callers and tests).
   */
  esiContractualWage?: number | undefined;
  monthlyTds?: number;
  manualDeductions?: DeductionsOverride;
  deductions?: number;
  /** Configured Payroll Treatment (category + day weight) per short code. */
  codeTreatmentMap?: CodeTreatmentMap;
  /**
   * Whether the employee's scope covers the full calendar length of the
   * period (no mid-period join/exit). When true, a full-attendance month
   * always pays the full base salary regardless of the period's length
   * (28–31 days). When omitted, inferred from scopedDays vs.
   * the configured standard days (kept for callers/tests that don't pass it).
   */
  fullPeriod?: boolean;
  /** Calendar days in the full period (e.g. 28-31 for actual_calendar_days divisor) */
  calendarDaysInPeriod?: number;
  /** Working days in the full period (e.g. excluding week-offs and holidays) */
  workingDaysInPeriod?: number;
  /** Optional tax profile for dynamic Section 192 TDS computation */
  taxProfile?: {
    regime: TaxRegime;
    ytdGross?: number;
    ytdTdsDeducted?: number;
    /** Basic and HRA paid earlier this financial year; projected the same way as gross. */
    ytdBasic?: number;
    ytdHra?: number;
    /** Months of the year paid by this employer; limits the rent counted for HRA. */
    monthsPaidHere?: number;
    monthsCompleted?: number;
    declarations?: Partial<TaxDeclarations>;
    employerNpsMonthly?: number;
    /**
     * Professional Tax already deducted this financial year. When given, PT (year to date plus
     * this month's PT for the months remaining) reduces taxable income under the old regime.
     */
    ytdPt?: number;
    cutoffDate?: string;
    isPostCutoff?: boolean;
    currentDate?: string;
  };
  /** Optional mid-period salary sub-periods if revision(s) exist */
  salarySubPeriods?: SalarySubPeriod[];
  /** Optional attendance entries with specific dates for date-anchored LOP docking */
  datedAttendance?: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[];
  /** Optional explicit LOP days per sub-period (index => LOP days) for unit tests */
  subPeriodLop?: Record<number, number>;
  /** Optional employee scoped period within the run */
  scopedPeriod?: { start: string; end: string };
  /**
   * The working days (no week off or holiday) in the employed part of the period. When there is
   * at least one and no day is worked or paid leave, the salary is 0 (ADR 0031).
   */
  workingDates?: readonly string[];
  /**
   * For someone employed for part of an "actual working days" period: pay only the working days,
   * because the day rate is salary over working days and paid week offs would be on top of that.
   */
  payWorkingDaysOnly?: boolean | undefined;
  /** Work sessions in the period from which approved overtime hours are calculated. */
  workSessions?: WorkSession[];
  /** Directly passed overtime hours (overrides workSessions computation if provided). */
  overtimeHours?: number;
  /** Alias for approved overtime hours. */
  approvedOtHours?: number;
  /** Calendar month of the run period (1-12) for month-specific overrides (e.g. Feb = 2) */
  periodMonth?: number | undefined;
  /** Calendar year of the run period's wage month; used with periodMonth when no dates are given. */
  periodYear?: number | undefined;
  /** Employee gender for demographic exemptions (e.g. 'female') */
  gender?: string | null | undefined;
  /**
   * The employee's work location, for Professional Tax by state. `null` = no location set;
   * `{ state: "" }` = location with no state. Omit it to use the company default PT (older
   * callers). See computeProfessionalTax.
   */
  workLocation?: PtWorkLocation | undefined;
  /**
   * One-Time Earning credits (bonus, arrears, incentive, adjustment credit) for this run.
   * Paid on top of gross and taxable, but not PF, ESI or PT wages. See the TDS step below.
   */
  oneTimeCredits?: number | undefined;
  /** One-time deduction lines for this run, recovered from net pay. Not tax-deductible. */
  oneTimeDeductions?: number | undefined;
}): PayslipBreakdown & { summary: Summary } {
  const rule = toParams(input.rule);
  const summary = summarize(input.approvedCodes, input.codeTreatmentMap);
  // With dated slots, a half-day leave counts 0.5 against the allowance, not 1.
  const hasDatedSlots = Boolean(
    input.datedAttendance && input.datedAttendance.length > 0,
  );
  const casualUsedByCode = hasDatedSlots
    ? casualWeightByCodeFromSlots(
        input.datedAttendance!,
        input.codeTreatmentMap,
      )
    : casualWeightByCode(input.approvedCodes, input.codeTreatmentMap);
  const casualUsedTotal = hasDatedSlots
    ? round2([...casualUsedByCode.values()].reduce((t, w) => t + w, 0))
    : summary.casual_leave;

  let divisor: number;
  if (rule.pay_divisor_strategy === "actual_calendar_days") {
    divisor =
      input.calendarDaysInPeriod && input.calendarDaysInPeriod > 0
        ? input.calendarDaysInPeriod
        : input.scopedDays;
  } else if (rule.pay_divisor_strategy === "actual_working_days") {
    divisor =
      input.workingDaysInPeriod && input.workingDaysInPeriod > 0
        ? input.workingDaysInPeriod
        : Math.max(1, rule.standard_days_per_period);
  } else {
    divisor = Math.max(1, rule.standard_days_per_period);
  }

  // A full calendar month always pays the full base salary,
  // whatever its length (28–31 days). Proration only applies when the
  // employee's scope within the period is shorter than the period's own
  // calendar length — i.e. a mid-period joiner or leaver.
  const isFullPeriod =
    input.fullPeriod !== undefined
      ? input.fullPeriod
      : input.scopedDays >= rule.standard_days_per_period;
  // Mostly absent on a fixed divisor (ADR 0031): deducting unpaid days from a month that is not
  // that long would leave too much or nothing, so the payable days are paid instead.
  const fixedDivisorFullPeriod =
    isFullPeriod &&
    rule.standard_days_per_period === 30 &&
    rule.pay_divisor_strategy !== "actual_calendar_days" &&
    rule.pay_divisor_strategy !== "actual_working_days";
  const byWorkingDays =
    !isFullPeriod &&
    rule.pay_divisor_strategy === "actual_working_days" &&
    input.payWorkingDaysOnly === true &&
    input.workingDates !== undefined;
  /** The days paid for between `from` and `to`: all payable ones, or just the working days. */
  const paidDays = (payableDays: number, lost: number, from = "", to = "9") => {
    if (!byWorkingDays) return payableDays;
    const working = input.workingDates!.filter((d) => d >= from && d <= to);
    return Math.max(0, Math.min(payableDays, round2(working.length - lost)));
  };
  let earnedBaseSalary: number;
  let baseSalary: number;
  let lossOfPay: number;
  let payable: number;
  let subPeriodsBreakdown: SubPeriodProration[] | undefined;
  // Leave the balance did not cover, which is Loss of Pay.
  let unpaidLeave = 0;

  if (input.salarySubPeriods && input.salarySubPeriods.length > 1) {
    const totalCalendarDays =
      input.calendarDaysInPeriod && input.calendarDaysInPeriod > 0
        ? input.calendarDaysInPeriod
        : Math.max(1, rule.standard_days_per_period);

    const weightedBaseSalary = round2(
      input.salarySubPeriods.reduce((acc, sp) => {
        const calDays = dayCount(sp.startDate, sp.endDate);
        return acc + sp.baseSalary * (calDays / totalCalendarDays);
      }, 0),
    );

    const clAllowance =
      input.availableLeaveBalance !== undefined
        ? input.availableLeaveBalance
        : rule.cl_monthly_allowance;

    const casualEntries = (input.datedAttendance ?? [])
      .filter(
        (e) => summarize([e.code], input.codeTreatmentMap).casual_leave > 0,
      )
      .sort((a, b) => a.date.localeCompare(b.date));

    const excessCasualDates = new Map<string, number>();
    if (input.leaveAvailableByCode) {
      const usedByCode = new Map<string, number>();
      for (const entry of casualEntries) {
        const baseW = weightFor(entry.code, input.codeTreatmentMap);
        const w =
          entry.slot && entry.slot !== "full_day"
            ? Math.min(0.5, baseW)
            : baseW;
        const prevUsed = usedByCode.get(entry.code) ?? 0;
        const allowance = input.leaveAvailableByCode[entry.code] ?? clAllowance;
        const newUsed = prevUsed + w;
        usedByCode.set(entry.code, newUsed);
        if (newUsed > allowance) {
          const excess = Math.min(w, newUsed - allowance);
          excessCasualDates.set(
            entry.date,
            (excessCasualDates.get(entry.date) ?? 0) + excess,
          );
        }
      }
    } else {
      let used = 0;
      for (const entry of casualEntries) {
        const baseW = weightFor(entry.code, input.codeTreatmentMap);
        const w =
          entry.slot && entry.slot !== "full_day"
            ? Math.min(0.5, baseW)
            : baseW;
        used += w;
        if (used > clAllowance) {
          const excess = Math.min(w, used - clAllowance);
          excessCasualDates.set(
            entry.date,
            (excessCasualDates.get(entry.date) ?? 0) + excess,
          );
        }
      }
    }

    const lateThreshold = Math.max(1, rule.late_arrivals_per_lop);
    const lateEntries = (input.datedAttendance ?? [])
      .filter((e) => summarize([e.code], input.codeTreatmentMap).late > 0)
      .sort((a, b) => a.date.localeCompare(b.date));

    const lateLopDates = new Map<string, number>();
    let lateCount = 0;
    for (const entry of lateEntries) {
      lateCount += 1;
      if (lateCount % lateThreshold === 0) {
        lateLopDates.set(entry.date, (lateLopDates.get(entry.date) ?? 0) + 1);
      }
    }

    unpaidLeave = [...excessCasualDates.values()].reduce((t, w) => t + w, 0);

    subPeriodsBreakdown = [];
    let allocatedNominalSum = 0;

    for (let i = 0; i < input.salarySubPeriods.length; i++) {
      const sp = input.salarySubPeriods[i];
      if (!sp) continue;
      const isLast = i === input.salarySubPeriods.length - 1;
      const calDays = dayCount(sp.startDate, sp.endDate);
      const nominal = isLast
        ? round2(weightedBaseSalary - allocatedNominalSum)
        : round2(sp.baseSalary * (calDays / totalCalendarDays));
      allocatedNominalSum += nominal;

      const subScopedStart = input.scopedPeriod
        ? sp.startDate < input.scopedPeriod.start
          ? input.scopedPeriod.start
          : sp.startDate
        : sp.startDate;
      const subScopedEnd = input.scopedPeriod
        ? sp.endDate > input.scopedPeriod.end
          ? input.scopedPeriod.end
          : sp.endDate
        : sp.endDate;
      const subScopedDays =
        subScopedStart > subScopedEnd
          ? 0
          : dayCount(subScopedStart, subScopedEnd);

      let spLopDays = 0;
      // An empty dated list is someone with no day marked at all: every day is unpaid.
      if (
        input.datedAttendance &&
        (input.datedAttendance.length > 0 ||
          input.subPeriodLop?.[i] === undefined)
      ) {
        const subDated = input.datedAttendance.filter(
          (e) => e.date >= sp.startDate && e.date <= sp.endDate,
        );
        const subCodes = subDated.map((e) => e.code);
        summarize(subCodes, input.codeTreatmentMap);
        const subMarkedWeight = subDated.reduce((tot, e) => {
          const baseW = weightFor(e.code, input.codeTreatmentMap);
          return (
            tot +
            (e.slot && e.slot !== "full_day" ? Math.min(0.5, baseW) : baseW)
          );
        }, 0);
        const subOtherWeight = subDated
          .filter((e) => isUnpaidCode(e.code, input.codeTreatmentMap))
          .reduce((tot, e) => {
            const baseW = weightFor(e.code, input.codeTreatmentMap);
            return (
              tot +
              (e.slot && e.slot !== "full_day" ? Math.min(0.5, baseW) : baseW)
            );
          }, 0);
        const absentDays = Math.max(
          0,
          round2(subScopedDays - subMarkedWeight + subOtherWeight),
        );

        let excessCasual = 0;
        for (const [d, w] of excessCasualDates.entries()) {
          if (d >= sp.startDate && d <= sp.endDate) excessCasual += w;
        }
        let lateLop = 0;
        for (const [d, l] of lateLopDates.entries()) {
          if (d >= sp.startDate && d <= sp.endDate) lateLop += l;
        }
        spLopDays = round2(absentDays + excessCasual + lateLop);
      } else if (input.subPeriodLop?.[i] !== undefined) {
        spLopDays = round2(Number(input.subPeriodLop[i]));
      }

      const spPayable = paidDays(
        Math.max(0, round2(subScopedDays - spLopDays)),
        spLopDays,
        sp.startDate,
        sp.endDate,
      );
      const dailyRate = round2(sp.baseSalary / Math.max(1, divisor));
      const lopDeduction = round2(spLopDays * dailyRate);

      let spGross: number;
      if (!isFullPeriod) {
        spGross = round2(dailyRate * spPayable);
      } else if (spLopDays === 0) {
        spGross = nominal;
      } else {
        spGross = Math.max(0, round2(nominal - lopDeduction));
      }

      subPeriodsBreakdown.push({
        startDate: sp.startDate,
        endDate: sp.endDate,
        baseSalary: round2(sp.baseSalary),
        dailyRate,
        calendarDays: calDays,
        scopedDays: subScopedDays,
        payableDays: spPayable,
        lossOfPayDays: spLopDays,
        nominalSalary: nominal,
        lopDeduction,
        grossPay: spGross,
      });
    }

    baseSalary = weightedBaseSalary;
    earnedBaseSalary = round2(
      subPeriodsBreakdown.reduce((sum, sp) => sum + sp.grossPay, 0),
    );
    lossOfPay = round2(
      subPeriodsBreakdown.reduce((sum, sp) => sum + sp.lossOfPayDays, 0),
    );
    payable = round2(
      subPeriodsBreakdown.reduce((sum, sp) => sum + sp.payableDays, 0),
    );
    if (fixedDivisorFullPeriod && lossOfPay > 0) {
      // The same rule as below, with each part of the month at its own day rate.
      const paidByDays = subPeriodsBreakdown.map((sp) =>
        round2(sp.dailyRate * sp.payableDays),
      );
      const byDays = round2(paidByDays.reduce((sum, v) => sum + v, 0));
      if (lossOfPay > payable) {
        subPeriodsBreakdown.forEach((sp, i) => {
          sp.grossPay = paidByDays[i]!;
          sp.lopDeduction = Math.max(0, round2(sp.nominalSalary - sp.grossPay));
        });
        earnedBaseSalary = byDays;
      } else {
        const cap = mostPaidByDays(input.scopedDays);
        // Payable days past the cap are taken off at the lowest day rate, so an extra day
        // worked at either salary never lowers the floor.
        const lowest = Math.min(
          ...subPeriodsBreakdown.map((sp) => sp.dailyRate),
        );
        earnedBaseSalary = Math.max(
          earnedBaseSalary,
          round2(byDays - Math.max(0, payable - cap) * lowest),
        );
        makePartsAddUp(subPeriodsBreakdown, earnedBaseSalary);
      }
    }
  } else {
    // Sum of day weights across every marked code, including codes treated as
    // Unpaid Loss of Pay ("other" category) — those still occupy a calendar
    // day but must not count as worked. summary.other holds exactly that
    // marked-but-unpaid weight, so subtracting it back out of the marked total
    // converts "marked" into "marked and payable" without double-counting.
    let markedWeight = 0;
    let otherWeight = summary.other;

    if (input.datedAttendance && input.datedAttendance.length > 0) {
      markedWeight = input.datedAttendance.reduce((total, entry) => {
        const baseW = weightFor(entry.code, input.codeTreatmentMap);
        const w =
          entry.slot && entry.slot !== "full_day"
            ? Math.min(0.5, baseW)
            : baseW;
        return total + w;
      }, 0);

      otherWeight = input.datedAttendance
        .filter((e) => isUnpaidCode(e.code, input.codeTreatmentMap))
        .reduce((tot, e) => {
          const baseW = weightFor(e.code, input.codeTreatmentMap);
          return (
            tot +
            (e.slot && e.slot !== "full_day" ? Math.min(0.5, baseW) : baseW)
          );
        }, 0);
    } else {
      markedWeight = input.approvedCodes.reduce(
        (total, code) => total + weightFor(code, input.codeTreatmentMap),
        0,
      );
    }

    const absentDays = Math.max(
      0,
      round2(input.scopedDays - markedWeight + otherWeight),
    );

    const clAllowance =
      input.availableLeaveBalance !== undefined
        ? input.availableLeaveBalance
        : rule.cl_monthly_allowance;
    let casualExcess: number;
    if (input.leaveAvailableByCode) {
      // Each leave code is charged only against its own balance.
      let excess = 0;
      for (const [code, used] of casualUsedByCode) {
        const allowance = input.leaveAvailableByCode[code] ?? clAllowance;
        excess += Math.max(0, used - allowance);
      }
      casualExcess = round2(excess);
    } else {
      casualExcess = Math.max(0, round2(casualUsedTotal - clAllowance));
    }
    unpaidLeave = casualExcess;
    const lateLop = Math.floor(
      summary.late / Math.max(1, rule.late_arrivals_per_lop),
    );

    lossOfPay = round2(absentDays + casualExcess + lateLop);
    payable = paidDays(
      Math.max(0, round2(input.scopedDays - lossOfPay)),
      lossOfPay,
    );

    baseSalary = round2(input.baseSalary || 0);
    const perDay = baseSalary / Math.max(1, divisor);

    if (!isFullPeriod) {
      earnedBaseSalary = round2(perDay * payable);
    } else if (lossOfPay === 0) {
      earnedBaseSalary = baseSalary;
    } else if (fixedDivisorFullPeriod && lossOfPay > payable) {
      earnedBaseSalary = round2(perDay * payable);
    } else {
      earnedBaseSalary = Math.max(0, round2(baseSalary - perDay * lossOfPay));
      if (fixedDivisorFullPeriod) {
        const cap = mostPaidByDays(input.scopedDays);
        earnedBaseSalary = Math.max(
          earnedBaseSalary,
          round2(perDay * Math.min(payable, cap)),
        );
      }
    }
  }

  const absentEveryWorkingDay =
    Boolean(input.workingDates?.length) &&
    !hasPaidDay({
      dated: input.datedAttendance ?? [],
      workingDates: new Set(input.workingDates),
      paidLeaveDays: round2(casualUsedTotal - unpaidLeave),
      treatmentMap: input.codeTreatmentMap,
    });
  if (absentEveryWorkingDay) {
    earnedBaseSalary = 0;
    payable = 0;
    lossOfPay = input.scopedDays;
    for (const sp of subPeriodsBreakdown ?? []) {
      sp.payableDays = 0;
      sp.lossOfPayDays = sp.scopedDays;
      sp.lopDeduction = sp.nominalSalary;
      sp.grossPay = 0;
    }
  }

  // Approved overtime hours calculation from verified period work sessions
  let overtimeHours = 0;
  if (input.approvedOtHours !== undefined) {
    overtimeHours = Number(input.approvedOtHours);
  } else if (input.overtimeHours !== undefined) {
    overtimeHours = Number(input.overtimeHours);
  } else if (input.workSessions && input.workSessions.length > 0) {
    const otSummary = computeOvertimeAndNightHours(input.workSessions, rule);
    overtimeHours = otSummary.overtimeHours;
  }
  overtimeHours = Math.max(0, round2(overtimeHours));

  // Statutory Overtime Allowance: (Base Salary / 208 hours) * ot_multiplier * approved_ot_hours
  const otMultiplier = Number(rule.ot_multiplier ?? 2.0);
  const overtimeAllowance =
    overtimeHours > 0
      ? round2((baseSalary / 208) * otMultiplier * overtimeHours)
      : 0;

  const gross = round2(earnedBaseSalary + overtimeAllowance);

  // Statutory asymmetry: Overtime Allowance is excluded from Basic Wages for EPF calculations.
  // Basic wage is computed on the earned base salary (gross excluding overtime allowance).
  const basicWage = round2(
    (earnedBaseSalary * (rule.basic_percentage || 50)) / 100,
  );
  const hra = round2(basicWage * ((rule.hra_percentage ?? 0) / 100));
  const specialAllowance = Math.max(
    0,
    round2(earnedBaseSalary - basicWage - hra),
  );

  // 1. Statutory PF (Parameterized % of Basic Wage, wage ceiling)
  let autoPf = 0;
  if (input.isPfEligible !== false) {
    const period = pfPeriodOf(input);
    const pfCeiling = resolvePfWageCeiling({
      configured: rule.pf_wage_ceiling,
      byDate: rule.pf_ceiling_by_date === true,
      periodStart: period?.start,
      periodEnd: period?.end,
    }).epf;
    const pfWage =
      input.pfCapped !== false ? Math.min(basicWage, pfCeiling) : basicWage;
    autoPf = round2((pfWage * (rule.pf_rate_percentage ?? 12.0)) / 100);
  }

  // 2. Statutory ESI. Coverage is decided on the contractual monthly wage at the start of the
  //    ESI Contribution Period and holds for the whole period; the contribution is the employee
  //    rate on the month's full gross (overtime included), even if that is above the ceiling.
  let autoEsi = 0;
  const esiCoverageWage =
    input.esiContractualWage !== undefined &&
    input.esiContractualWage !== null &&
    Number.isFinite(Number(input.esiContractualWage))
      ? Number(input.esiContractualWage)
      : gross;
  if (
    input.isEsiEligible !== false &&
    esiCoverageWage <= (rule.esi_wage_ceiling ?? 21000)
  ) {
    autoEsi = esiContribution(gross, rule.esi_rate_percentage ?? 0.75);
  }

  // 3. Statutory Professional Tax (PT)
  let runMonth = input.periodMonth;
  if (!runMonth && input.scopedPeriod?.start) {
    runMonth = parseInt(input.scopedPeriod.start.slice(5, 7), 10);
  }

  // PT follows the state of the employee's work location; the company default (pt_slabs, else
  // the flat amount) applies when the location, its state, or the state's slabs are missing.
  const ptResult = computeProfessionalTax({
    gross,
    month: runMonth,
    gender: input.gender,
    ptSlabs: rule.pt_slabs,
    ptAmount: rule.pt_amount,
    ptThresholdGross: rule.pt_threshold_gross,
    ptStateRules: rule.pt_state_rules,
    workLocation: input.workLocation,
  });
  const autoPt = ptResult.amount;

  // One-Time Earnings. Statutory choice for this release, kept deliberately simple:
  //  * Credits are NOT PF wages (bonus, incentive and adjustments are excluded from EPF basic
  //    wages; arrears added here are treated the same way, since this line does not say which
  //    component they are arrears of). PF above stays on the earned basic wage only.
  //  * Credits do not change the ESI rule or base, nor PT; both stay on the monthly gross.
  //    ESI treatment is decided in a later item.
  //  * Credits ARE taxable salary. They are added once to the year's income through ytdGross,
  //    never to currentMonthGross, which the projection multiplies by the months remaining.
  //  * Deduction lines are recoveries from net pay. They do not reduce taxable income.
  //  * A flat monthly TDS set by HR (monthlyTds, no taxProfile) or a per-payslip TDS override
  //    still wins as is; credits do not change it.
  const oneTimeCredits = Math.max(0, round2(input.oneTimeCredits ?? 0));
  const oneTimeDeductions = Math.max(0, round2(input.oneTimeDeductions ?? 0));
  const hasOneTimeLines = oneTimeCredits > 0 || oneTimeDeductions > 0;

  // PT actually charged this month (an HR override wins) feeds the old-regime TDS projection.
  const ptForTax =
    input.manualDeductions?.pt !== undefined
      ? round2(input.manualDeductions.pt)
      : autoPt;

  // 4. TDS (Income Tax)
  let autoTds = round2(input.monthlyTds ?? 0);
  if (input.taxProfile) {
    const fallbackDate =
      input.periodMonth && input.periodYear
        ? `${input.periodYear}-${String(input.periodMonth).padStart(2, "0")}-28`
        : undefined;
    const projected = calculateProjectedMonthlyTds({
      ytdGross: (input.taxProfile.ytdGross ?? 0) + oneTimeCredits,
      ytdTdsDeducted: input.taxProfile.ytdTdsDeducted ?? 0,
      currentMonthGross: gross,
      monthsCompleted: input.taxProfile.monthsCompleted ?? 0,
      regime: input.taxProfile.regime,
      declarations: input.taxProfile.declarations,
      basicWageMonthly: basicWage,
      hraMonthly: hra,
      ytdBasic: input.taxProfile.ytdBasic,
      ytdHra: input.taxProfile.ytdHra,
      monthsPaidHere: input.taxProfile.monthsPaidHere,
      employerNpsMonthly: input.taxProfile.employerNpsMonthly ?? 0,
      ...(input.taxProfile.ytdPt !== undefined
        ? { ytdPt: Number(input.taxProfile.ytdPt) || 0, ptMonthly: ptForTax }
        : {}),
      currentDate:
        input.taxProfile.currentDate ?? input.scopedPeriod?.end ?? fallbackDate,
      cutoffDate: input.taxProfile.cutoffDate,
      isPostCutoff: input.taxProfile.isPostCutoff,
    });
    autoTds = round2(projected.monthlyTds);
  }

  // Apply explicit overrides or fallback to legacy deductions
  const pf =
    input.manualDeductions?.pf !== undefined
      ? round2(input.manualDeductions.pf)
      : autoPf;
  const esi =
    input.manualDeductions?.esi !== undefined
      ? round2(input.manualDeductions.esi)
      : autoEsi;
  const pt = ptForTax;
  const tds =
    input.manualDeductions?.tds !== undefined
      ? round2(input.manualDeductions.tds)
      : autoTds;
  let other =
    input.manualDeductions?.other !== undefined
      ? round2(input.manualDeductions.other)
      : 0;

  const itemizedList = input.manualDeductions?.itemized_deductions;
  if (Array.isArray(itemizedList) && itemizedList.length > 0) {
    const itemizedSum = itemizedList.reduce(
      (sum, item) => sum + round2(Number(item.amount || 0)),
      0,
    );
    if (input.manualDeductions?.other === undefined) {
      other = round2(itemizedSum);
    }
  }

  if (input.deductions !== undefined && input.manualDeductions === undefined) {
    // If only legacy flat deductions number was passed, allocate remainder to other
    const standardSum = pf + esi + pt + tds;
    if (input.deductions > standardSum) {
      other = round2(input.deductions - standardSum);
    }
  }

  // Net pay may not go negative. Clamp total deductions to gross as a
  // last line of defence; the primary guard rejects an over-gross deduction
  // at the point it is entered (setPayslipDeduction).
  // With One-Time Earnings the ceiling is gross plus credits (TDS on a large bonus can be above
  // the month's salary). With no lines this is exactly the old rule.
  // When the deductions are more than that, each is cut in the fixed order PF, ESI, PT, TDS,
  // other (capDeductionsInOrder), so the stored components are what was actually deducted.
  const capped = capDeductionsInOrder(round2(gross + oneTimeCredits), {
    pf,
    esi,
    pt,
    tds,
    other,
  });
  const totalDeductions = round2(
    capped.pf + capped.esi + capped.pt + capped.tds + capped.other,
  );
  const notTaken = {
    pf: round2(pf - capped.pf),
    esi: round2(esi - capped.esi),
    pt: round2(pt - capped.pt),
    tds: round2(tds - capped.tds),
    other: round2(other - capped.other),
  };
  // Deduction lines are taken only from what is left; anything that does not fit is reported
  // (one_time_deductions_unrecovered) so the server can flag it, never a negative net pay.
  const roomForLines = Math.max(
    0,
    round2(gross + oneTimeCredits - totalDeductions),
  );
  const takenOneTimeDeductions = Math.min(oneTimeDeductions, roomForLines);
  const netPay = round2(
    gross + oneTimeCredits - takenOneTimeDeductions - totalDeductions,
  );

  return {
    summary,
    present_days: summary.present,
    paid_holidays: summary.paid_holiday,
    week_offs: summary.week_off,
    on_duty_wfh_days: summary.on_duty,
    comp_off_days: summary.comp_leave,
    casual_leave_days: casualUsedTotal,
    late_arrivals: summary.late,
    loss_of_pay_days: lossOfPay,
    payable_days: payable,
    base_salary: baseSalary,
    gross_pay: gross,
    basic_wage: basicWage,
    hra,
    special_allowance: specialAllowance,
    overtime_hours: overtimeHours,
    overtime_allowance: overtimeAllowance,
    deduction_pf: capped.pf,
    deduction_esi: capped.esi,
    deduction_pt: capped.pt,
    deduction_tds: capped.tds,
    deduction_other: capped.other,
    total_deductions: totalDeductions,
    deductions: totalDeductions,
    net_pay: netPay,
    ...(absentEveryWorkingDay ? { absent_every_working_day: true } : {}),
    // Only when the pay was too low, so other callers see the same shape.
    ...(Object.values(notTaken).some((amount) => amount > 0)
      ? { deductions_not_taken: notTaken }
      : {}),
    ...(subPeriodsBreakdown ? { sub_periods: subPeriodsBreakdown } : {}),
    ...(hasOneTimeLines
      ? {
          one_time_credits: oneTimeCredits,
          one_time_deductions: takenOneTimeDeductions,
          one_time_deductions_unrecovered: round2(
            oneTimeDeductions - takenOneTimeDeductions,
          ),
        }
      : {}),
    // Only when the caller said where the employee works, so older callers see the same shape.
    ...(input.workLocation !== undefined
      ? {
          pt_basis: ptResult.basis,
          pt_state: ptResult.state,
          pt_needs_fixing_reason: ptResult.reason,
        }
      : {}),
  };
}

export type Payslip = PayslipBreakdown & {
  id: string;
  payroll_run_id: string | null;
  employee_id: string;
  employee_name: string;
  period_start: string;
  period_end: string;
  pan: string | null;
  uan: string | null;
  esi_number: string | null;
  pdf_url: string | null;
  created_at: string;
  manual_deductions?: Record<string, unknown> | null;
  /** Approved claims paid on top of gross; already included in net_pay. */
  reimbursements?: number;
  reimbursement_items?: Array<{
    claim_id: string;
    amount: number;
    expense_date: string;
    category: string;
    description: string;
  }>;
  disbursement_channel?: string | null;
  /** Separation-slip lines (0127). Absent before that migration; treat as 0. */
  leave_encashment?: number | null;
  gratuity?: number | null;
  notice_recovery?: number | null;
  asset_recovery?: number | null;
};

/**
 * The 0127 settlement lines of a separation payslip, each as a number (absent or bad value is 0).
 * Earnings are leave encashment and gratuity; recoveries are notice and asset recovery.
 */
export function payslipSettlementLines(p: {
  leave_encashment?: unknown;
  gratuity?: unknown;
  notice_recovery?: unknown;
  asset_recovery?: unknown;
}) {
  const n = (v: unknown) => {
    const x = Number(v ?? 0);
    return Number.isFinite(x) ? x : 0;
  };
  return {
    leaveEncashment: n(p.leave_encashment),
    gratuity: n(p.gratuity),
    noticeRecovery: n(p.notice_recovery),
    assetRecovery: n(p.asset_recovery),
  };
}

export type PayrollRun = {
  id: string;
  period_start: string;
  period_end: string;
  team_id: string | null;
  status: "draft" | "finalized" | "published";
  rule_snapshot: RuleSnapshot;
  created_at: string;
  calculated_at?: string | null;
  finalized_at: string | null;
  published_at: string | null;
  /** Set by 0134 when attendance changed after a draft run was calculated; absent before it. */
  needs_recalc?: boolean | null;
  items_requiring_attention?: Array<{
    kind: string;
    codeId?: string;
    shortCode?: string;
    /** Set for `missing_tax_declaration`. */
    employeeId?: string;
    employeeName?: string;
    message?: string;
    /** Set for `reimbursement_receipt_archived`. */
    claimId?: string;
    /** Set for `unconfirmed_day`. */
    date?: string;
  }> | null;
};

export const PAYSLIP_DAY_COLUMNS: {
  key: keyof PayslipBreakdown;
  label: string;
}[] = [
  { key: "present_days", label: "Present" },
  { key: "paid_holidays", label: "Paid Holiday" },
  { key: "week_offs", label: "Week Off" },
  { key: "on_duty_wfh_days", label: "OD / WFH" },
  { key: "comp_off_days", label: "Comp-off" },
  { key: "casual_leave_days", label: "Casual Leave" },
  { key: "late_arrivals", label: "Late Arrivals" },
  { key: "loss_of_pay_days", label: "Loss of Pay" },
  { key: "payable_days", label: "Payable Days" },
];

/** Amount with en-IN grouping and 2 decimals, no rupee sign (for table columns). */
export function formatMoney(value: number): string {
  return formatNumberIn(Number(value ?? 0), { decimals: 2 });
}

/**
 * The Casual Leave balance a run should charge excess against is the
 * balance "as of the run's period end" — opening + accrual, minus
 * consumption dated on or before `period_end` — never the employee's
 * whole-year `used_days` total, which also includes leave approved for a
 * *later* month and would wrongly shrink this month's balance.
 *
 * The caller is responsible for computing `usedAsOfPeriodEnd` from actual
 * approved-request dates (<= period_end only); this function just derives
 * the balance available going into the current period from that figure and
 * the current period's own CL usage (already included in
 * `usedAsOfPeriodEnd` since its dates fall within the period).
 */
export function computeAvailableLeaveBalance(params: {
  totalEarned: number;
  usedAsOfPeriodEnd: number;
  currentPeriodUsed: number;
}): number {
  const priorUsed = Math.max(
    0,
    params.usedAsOfPeriodEnd - params.currentPeriodUsed,
  );
  return Math.max(0, params.totalEarned - priorUsed);
}

export function computePeriodForMonth(
  month: string,
  cutoffDay?: number | null,
): { from: string; to: string } {
  if (!cutoffDay || cutoffDay <= 0 || cutoffDay > 28) {
    return monthRange(month);
  }
  const parts = month.split("-");
  const year = parseInt(parts[0] ?? "0", 10);
  const monthIdx = parseInt(parts[1] ?? "1", 10) - 1; // 0-based for target month

  const toDate = new Date(Date.UTC(year, monthIdx, cutoffDay));
  const to = toDate.toISOString().slice(0, 10);

  const prevMonthDate = new Date(Date.UTC(year, monthIdx - 1, cutoffDay + 1));
  const from = prevMonthDate.toISOString().slice(0, 10);

  return { from, to };
}
