/**
 * Single source of truth for payroll maths. Screens and server functions all
 * read the breakdown from here — the shape of the formula never changes, only
 * the parameters stored in `salary_rules`.
 *
 *   Loss of Pay days = unmarked / unapproved days
 *                    + Casual Leave beyond the monthly allowance
 *                    + floor(Late Arrivals / late_arrivals_per_lop)
 *
 *   Payable Days     = Present + Paid Holiday + Week Off + OD/WFH + Comp-off
 *                    - Loss of Pay days
 *
 *   Gross            = base_salary / standard_days_per_period * Payable Days
 *   Net              = Gross - deductions
 */

import { summarize, weightOf, type Summary } from "@/lib/attendance";

export type RuleParams = {
  standard_days_per_period: number;
  cl_monthly_allowance: number;
  late_arrivals_per_lop: number;
};

export type SalaryRule = RuleParams & {
  id: string;
  team_id: string | null;
};

export const DEFAULT_RULE: RuleParams = {
  standard_days_per_period: 30,
  cl_monthly_allowance: 1,
  late_arrivals_per_lop: 4,
};

export type RuleSnapshot = {
  org: RuleParams;
  teams: Record<string, RuleParams>;
};

export function toParams(rule: Partial<RuleParams> | null | undefined): RuleParams {
  return {
    standard_days_per_period: Number(rule?.standard_days_per_period ?? DEFAULT_RULE.standard_days_per_period),
    cl_monthly_allowance: Number(rule?.cl_monthly_allowance ?? DEFAULT_RULE.cl_monthly_allowance),
    late_arrivals_per_lop: Number(rule?.late_arrivals_per_lop ?? DEFAULT_RULE.late_arrivals_per_lop),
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
export function ruleFor(snapshot: RuleSnapshot | null | undefined, teamId: string | null): RuleParams {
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
  deductions: number;
  net_pay: number;
};

export function round2(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function computePayslip(input: {
  /** Short codes of every *approved* attendance entry in the period. */
  approvedCodes: string[];
  /** Calendar days of the period the employee was on the payroll for. */
  scopedDays: number;
  baseSalary: number;
  deductions?: number;
  rule: RuleParams;
}): PayslipBreakdown & { summary: Summary } {
  const rule = toParams(input.rule);
  const summary = summarize(input.approvedCodes);

  const markedDays = input.approvedCodes.reduce((total, code) => total + weightOf(code), 0);
  const absentDays = Math.max(0, round2(input.scopedDays - markedDays));
  const casualExcess = Math.max(0, round2(summary.casual_leave - rule.cl_monthly_allowance));
  const lateLop = Math.floor(summary.late / Math.max(1, rule.late_arrivals_per_lop));

  const lossOfPay = round2(absentDays + casualExcess + lateLop);
  const payable = Math.max(0, round2(summary.payable - lossOfPay));

  const baseSalary = round2(input.baseSalary || 0);
  const perDay = baseSalary / Math.max(1, rule.standard_days_per_period);
  const gross = round2(perDay * payable);
  const deductions = round2(input.deductions ?? 0);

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
    deductions,
    net_pay: round2(gross - deductions),
  };
}

export type Payslip = PayslipBreakdown & {
  id: string;
  payroll_run_id: string;
  employee_id: string;
  employee_name: string;
  period_start: string;
  period_end: string;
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
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number(value ?? 0),
  );
}
