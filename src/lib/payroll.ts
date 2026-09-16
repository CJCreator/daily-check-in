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
 *   PF               = 12% of Basic Wage (capped at ₹1,800 if capped)
 *   ESI              = 0.75% of Gross if Gross <= ₹21,000
 *   PT               = pt_amount if Gross >= pt_threshold_gross
 *   TDS              = monthly tax deduction
 *   Net              = Gross - Total Deductions
 */

import { summarize, weightOf, type Summary } from "@/lib/attendance";

export type RuleParams = {
  standard_days_per_period: number;
  cl_monthly_allowance: number;
  late_arrivals_per_lop: number;
  basic_percentage: number;
  pt_amount: number;
  pt_threshold_gross: number;
  max_cl_carry_forward: number;
};

export type SalaryRule = RuleParams & {
  id: string;
  team_id: string | null;
};

export const DEFAULT_RULE: RuleParams = {
  standard_days_per_period: 30,
  cl_monthly_allowance: 1,
  late_arrivals_per_lop: 4,
  basic_percentage: 50,
  pt_amount: 200,
  pt_threshold_gross: 15000,
  max_cl_carry_forward: 3,
};

export type RuleSnapshot = {
  org: RuleParams;
  teams: Record<string, RuleParams>;
};

export function toParams(rule: Partial<RuleParams> | null | undefined): RuleParams {
  return {
    standard_days_per_period: Number(
      rule?.standard_days_per_period ?? DEFAULT_RULE.standard_days_per_period,
    ),
    cl_monthly_allowance: Number(rule?.cl_monthly_allowance ?? DEFAULT_RULE.cl_monthly_allowance),
    late_arrivals_per_lop: Number(
      rule?.late_arrivals_per_lop ?? DEFAULT_RULE.late_arrivals_per_lop,
    ),
    basic_percentage: Number(rule?.basic_percentage ?? DEFAULT_RULE.basic_percentage),
    pt_amount: Number(rule?.pt_amount ?? DEFAULT_RULE.pt_amount),
    pt_threshold_gross: Number(rule?.pt_threshold_gross ?? DEFAULT_RULE.pt_threshold_gross),
    max_cl_carry_forward: Number(rule?.max_cl_carry_forward ?? DEFAULT_RULE.max_cl_carry_forward),
  };
}

/** Build the snapshot stored on a payroll run at creation time. */
export function buildSnapshot(rules: SalaryRule[]): RuleSnapshot {
  const org = rules.find((r) => r.team_id === null);
  const teams: Record<string, RuleParams> = {};
  for (const rule of rules) {
    if (rule.team_id) teams[rule.team_id] = toParams(rule);
  }
  return { org: toParams(org), teams };
}

/** The rule that applies to one employee: their team's override, else the org default. */
export function ruleFor(
  snapshot: RuleSnapshot | null | undefined,
  teamId: string | null,
): RuleParams {
  if (!snapshot) return DEFAULT_RULE;
  if (teamId && snapshot.teams?.[teamId]) return toParams(snapshot.teams[teamId]);
  return toParams(snapshot.org);
}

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
  deduction_pf: number;
  deduction_esi: number;
  deduction_pt: number;
  deduction_tds: number;
  deduction_other: number;
  total_deductions: number;
  deductions: number; // legacy alias for total_deductions
  net_pay: number;
};

export function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export type DeductionsOverride = {
  pf?: number;
  esi?: number;
  pt?: number;
  tds?: number;
  other?: number;
};

export function computePayslip(input: {
  /** Short codes of every *approved* attendance entry in the period. */
  approvedCodes: string[];
  /** Calendar days of the period the employee was on the payroll for. */
  scopedDays: number;
  baseSalary: number;
  rule: RuleParams;
  availableLeaveBalance?: number;
  isPfEligible?: boolean;
  pfCapped?: boolean;
  isEsiEligible?: boolean;
  monthlyTds?: number;
  manualDeductions?: DeductionsOverride;
  deductions?: number;
}): PayslipBreakdown & { summary: Summary } {
  const rule = toParams(input.rule);
  const summary = summarize(input.approvedCodes);

  const markedDays = input.approvedCodes.reduce((total, code) => total + weightOf(code), 0);
  const absentDays = Math.max(0, round2(input.scopedDays - markedDays));

  // Use cumulative leave balance if available, otherwise monthly rule allowance
  const clAllowance =
    input.availableLeaveBalance !== undefined
      ? input.availableLeaveBalance
      : rule.cl_monthly_allowance;
  const casualExcess = Math.max(0, round2(summary.casual_leave - clAllowance));
  const lateLop = Math.floor(summary.late / Math.max(1, rule.late_arrivals_per_lop));

  const lossOfPay = round2(absentDays + casualExcess + lateLop);
  const payable = Math.max(0, round2(input.scopedDays - lossOfPay));

  const baseSalary = round2(input.baseSalary || 0);
  const perDay = baseSalary / Math.max(1, rule.standard_days_per_period);
  const gross = round2(perDay * payable);
  const basicWage = round2((gross * (rule.basic_percentage || 50)) / 100);

  // 1. Statutory PF (12% of Basic Wage, standard ceiling ₹15,000 => ₹1,800/month)
  let autoPf = 0;
  if (input.isPfEligible !== false) {
    const pfWage = input.pfCapped !== false ? Math.min(basicWage, 15000) : basicWage;
    autoPf = round2(pfWage * 0.12);
  }

  // 2. Statutory ESI (0.75% of Gross Pay if Gross <= ₹21,000/month)
  let autoEsi = 0;
  if (input.isEsiEligible !== false && gross <= 21000) {
    autoEsi = round2(gross * 0.0075);
  }

  // 3. Statutory Professional Tax (PT)
  let autoPt = 0;
  if (gross >= rule.pt_threshold_gross) {
    autoPt = round2(rule.pt_amount);
  }

  // 4. TDS (Income Tax)
  const autoTds = round2(input.monthlyTds ?? 0);

  // Apply explicit overrides or fallback to legacy deductions
  const pf = input.manualDeductions?.pf !== undefined ? round2(input.manualDeductions.pf) : autoPf;
  const esi =
    input.manualDeductions?.esi !== undefined ? round2(input.manualDeductions.esi) : autoEsi;
  const pt = input.manualDeductions?.pt !== undefined ? round2(input.manualDeductions.pt) : autoPt;
  const tds =
    input.manualDeductions?.tds !== undefined ? round2(input.manualDeductions.tds) : autoTds;
  let other =
    input.manualDeductions?.other !== undefined ? round2(input.manualDeductions.other) : 0;

  if (input.deductions !== undefined && input.manualDeductions === undefined) {
    // If only legacy flat deductions number was passed, allocate remainder to other
    const standardSum = pf + esi + pt + tds;
    if (input.deductions > standardSum) {
      other = round2(input.deductions - standardSum);
    }
  }

  const totalDeductions = round2(pf + esi + pt + tds + other);
  const netPay = round2(gross - totalDeductions);

  return {
    summary,
    present_days: summary.present,
    paid_holidays: summary.paid_holiday,
    week_offs: summary.week_off,
    on_duty_wfh_days: summary.on_duty,
    comp_off_days: summary.comp_leave,
    casual_leave_days: summary.casual_leave,
    late_arrivals: summary.late,
    loss_of_pay_days: lossOfPay,
    payable_days: payable,
    base_salary: baseSalary,
    gross_pay: gross,
    basic_wage: basicWage,
    deduction_pf: pf,
    deduction_esi: esi,
    deduction_pt: pt,
    deduction_tds: tds,
    deduction_other: other,
    total_deductions: totalDeductions,
    deductions: totalDeductions,
    net_pay: netPay,
  };
}

export type Payslip = PayslipBreakdown & {
  id: string;
  payroll_run_id: string;
  employee_id: string;
  employee_name: string;
  period_start: string;
  period_end: string;
  pan: string | null;
  uan: string | null;
  esi_number: string | null;
  pdf_url: string | null;
  created_at: string;
};

export type PayrollRun = {
  id: string;
  period_start: string;
  period_end: string;
  team_id: string | null;
  status: "draft" | "finalized" | "published";
  rule_snapshot: RuleSnapshot;
  created_at: string;
  finalized_at: string | null;
  published_at: string | null;
};

export const PAYSLIP_DAY_COLUMNS: { key: keyof PayslipBreakdown; label: string }[] = [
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

export const RUN_STATUS_LABEL: Record<PayrollRun["status"], string> = {
  draft: "Draft",
  finalized: "Finalized",
  published: "Published",
};

export function formatMoney(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value ?? 0));
}
