/**
 * Payroll Reporting & Analytics Engine.
 * Generates audit-grade finalized payroll summaries, Indian statutory compliance reports
 * (EPF ECR, ESIC Return, PT Form 5, Form 24Q Annexure-II), and deterministic variance analysis.
 */

import { sanitizeCsvField } from "@/lib/csv";

export type PayrollRunSummaryReport = {
  payrollRunId: string;
  periodStart: string;
  periodEnd: string;
  financialYear: string;
  status: string;
  finalizedAt: string | null;
  totalEmployees: number;
  totalGrossPay: number;
  totalBasicWage: number;
  totalHra: number;
  totalSpecialAllowance: number;
  totalNetPay: number;
  /** Non-taxable reimbursements paid in the run; included in totalNetPay, not in totalGrossPay. */
  totalReimbursements: number;
  totalDeductionPf: number;
  totalDeductionEsi: number;
  totalDeductionPt: number;
  totalDeductionTds: number;
  totalDeductionOther: number;
  /** One-Time Earning credits (taxable, paid outside gross); included in totalNetPay and CTC. */
  totalOneTimeCredits: number;
  /** One-time deduction lines recovered from net pay; already taken out of totalNetPay. */
  totalOneTimeDeductions: number;
  totalEmployerPf: number;
  totalEmployerEsi: number;
  totalCostToCompany: number;
};

/* ----------------------------------------------- one-time earnings */

/** A One-Time Earning line as the reports need it (payroll_one_time_lines, migration 0122). */
export type OneTimeReportLine = {
  employee_id: string;
  payroll_run_id?: string | null;
  kind: string;
  direction: string;
  amount: number | string;
  reason: string;
};

export type OneTimeEmployeeTotals = {
  credits: number;
  deductions: number;
  /** "Bonus 5,000.00 (Diwali bonus); Adjustment -1,200.00 (Excess paid in Oct)" */
  details: string;
};

const ONE_TIME_REPORT_LABELS: Record<string, string> = {
  bonus: "Bonus",
  arrears: "Arrears",
  incentive: "Incentive",
  adjustment: "Payroll Adjustment",
};

const round2 = (val: number) => Math.round(val * 100) / 100;

function amountEnIn(value: number): string {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Credits, deductions and a readable list of lines per employee for one run. */
export function oneTimeTotalsByEmployee(
  lines: readonly OneTimeReportLine[],
): Map<string, OneTimeEmployeeTotals> {
  const out = new Map<string, OneTimeEmployeeTotals>();
  for (const line of lines) {
    const amount = Number(line.amount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const totals = out.get(line.employee_id) ?? {
      credits: 0,
      deductions: 0,
      details: "",
    };
    const label = ONE_TIME_REPORT_LABELS[line.kind] ?? line.kind;
    const signed = line.direction === "deduction" ? -amount : amount;
    if (line.direction === "deduction")
      totals.deductions = round2(totals.deductions + amount);
    else totals.credits = round2(totals.credits + amount);
    const piece = `${label} ${amountEnIn(signed)} (${line.reason})`;
    totals.details = totals.details ? `${totals.details}; ${piece}` : piece;
    out.set(line.employee_id, totals);
  }
  return out;
}

/** Credits keyed "<run id>|<employee id>", for adding to that payslip's taxable gross. */
export function creditsByRunAndEmployee(
  lines: readonly OneTimeReportLine[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of lines) {
    if (line.direction !== "credit" || !line.payroll_run_id) continue;
    const amount = Number(line.amount ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const key = `${line.payroll_run_id}|${line.employee_id}`;
    out.set(key, round2((out.get(key) ?? 0) + amount));
  }
  return out;
}

/** Payroll register columns for One-Time Earnings, placed before Net Pay. */
export const REGISTER_ONE_TIME_HEADERS = [
  "One-time Earnings (taxable)",
  "One-time Recoveries",
  "One-time Details",
] as const;

/** The three register cells for one employee. Zeros and an empty text when there are no lines. */
export function registerOneTimeCells(
  totals: OneTimeEmployeeTotals | undefined,
): [number, number, string] {
  return [totals?.credits ?? 0, totals?.deductions ?? 0, totals?.details ?? ""];
}

export type PayrollVarianceAnalysis = {
  currentPeriod: string;
  priorPeriod: string;
  grossPayVariance: number;
  grossPayPercentageChange: number;
  netPayVariance: number;
  netPayPercentageChange: number;
  headcountVariance: number;
  headcountPercentageChange: number;
  pfVariance: number;
  tdsVariance: number;
  anomalies: string[];
};

export type EpfEcrRecord = {
  uan: string;
  memberName: string;
  grossWages: number;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  eeShare: number; // 12% employee
  erShare: number; // 3.67% employer EPF
  epsShare: number; // 8.33% employer EPS
  ncpDays: number; // Non-contributing periods (Loss of pay days)
  refundOfAdvances: number;
};

export type EsicReturnRecord = {
  ipNumber: string; // 17-digit insurance number
  ipName: string;
  paidDays: number;
  totalMonthlyWages: number;
  employeeContribution: number; // 0.75%
  employerContribution: number; // 3.25%
  reasonForZeroWorkingDays?: string | undefined;
};

export type PtReturnRecord = {
  slabRange: string;
  employeeCount: number;
  ptRate: number;
  totalPt: number;
};

export type Form24QRecord = {
  pan: string;
  employeeName: string;
  grossSalary: number;
  section16Deductions: number;
  chapterViaDeductions: number;
  taxableIncome: number;
  tdsDeducted: number;
};

/**
 * The wage the employer's PF share is worked out on. It follows the same wage ceiling as the
 * employee's deduction: with an explicit ceiling, min(basic, ceiling) unless the employee is on
 * uncapped PF; otherwise the wage the stored deduction implies (deduction / employee rate), never
 * above basic.
 */
export function employerPfWage(args: {
  basic: number;
  pf: number;
  employeePfRate?: number | undefined;
  pfWageCeiling?: number | undefined;
  pfCapped?: boolean | undefined;
}): number {
  const basic = Math.max(0, Number(args.basic || 0));
  if (args.pfWageCeiling !== undefined && args.pfWageCeiling !== null) {
    const ceiling = Number(args.pfWageCeiling);
    if (args.pfCapped === false || !(ceiling > 0)) return basic;
    return Math.min(basic, ceiling);
  }
  const rate = Number(args.employeePfRate ?? 12);
  if (!(rate > 0)) return basic;
  const implied = (Math.max(0, Number(args.pf || 0)) * 100) / rate;
  return Math.min(basic, implied);
}

/**
 * Computes comprehensive audit summary of a finalized payroll run.
 */
export function generatePayrollRunSummary(params: {
  payrollRunId: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  finalizedAt?: string | null;
  payslips: Array<{
    gross_pay: number;
    basic_wage: number;
    hra: number;
    special_allowance?: number;
    net_pay: number;
    reimbursements?: number;
    deduction_pf: number;
    deduction_esi: number;
    deduction_pt: number;
    deduction_tds: number;
    deduction_other: number;
    /** One-Time Earning credits for this payslip (outside gross_pay). */
    one_time_credits?: number;
    /** One-time deduction lines for this payslip. */
    one_time_deductions?: number;
    /**
     * False when the employee contributes PF on the full basic (no wage ceiling). Only read when
     * `pfWageCeiling` is given.
     */
    pf_capped?: boolean;
  }>;
  employerPfRate?: number; // default 12%
  employerEsiRate?: number; // default 3.25%
  /** Employee PF rate used to work back the PF wage from the stored deduction (default 12%). */
  employeePfRate?: number;
  /**
   * The run's PF wage ceiling (salary_rules.pf_wage_ceiling; 0 = no ceiling). When given, employer
   * PF = employerPfRate x min(basic, ceiling), or the full basic for a payslip with pf_capped false.
   * When not given, the PF wage is worked back from the stored employee PF deduction, so the
   * ceiling that applied to the deduction applies to the employer share too.
   */
  pfWageCeiling?: number;
}): PayrollRunSummaryReport {
  const {
    payrollRunId,
    periodStart,
    periodEnd,
    status,
    finalizedAt = null,
    payslips,
    employerPfRate = 12.0,
    employerEsiRate = 3.25,
    employeePfRate = 12.0,
    pfWageCeiling,
  } = params;

  let totalGross = 0;
  let totalBasic = 0;
  let totalHra = 0;
  let totalSpecial = 0;
  let totalNet = 0;
  let totalReimbursements = 0;
  let totalPf = 0;
  let totalEsi = 0;
  let totalPt = 0;
  let totalTds = 0;
  let totalOther = 0;
  let totalOneTimeCredits = 0;
  let totalOneTimeDeductions = 0;
  let totalEmployerPf = 0;
  let totalEmployerEsi = 0;

  for (const p of payslips) {
    const gross = Number(p.gross_pay || 0);
    const basic = Number(p.basic_wage || 0);
    const hra = Number(p.hra || 0);
    const special = Number(p.special_allowance || 0);
    const net = Number(p.net_pay || 0);
    const pf = Number(p.deduction_pf || 0);
    const esi = Number(p.deduction_esi || 0);
    const pt = Number(p.deduction_pt || 0);
    const tds = Number(p.deduction_tds || 0);
    const other = Number(p.deduction_other || 0);

    totalGross += gross;
    totalBasic += basic;
    totalHra += hra;
    totalSpecial += special;
    totalNet += net;
    totalReimbursements += Number(p.reimbursements || 0);
    totalPf += pf;
    totalEsi += esi;
    totalPt += pt;
    totalTds += tds;
    totalOther += other;
    totalOneTimeCredits += Number(p.one_time_credits || 0);
    totalOneTimeDeductions += Number(p.one_time_deductions || 0);

    if (pf > 0) {
      totalEmployerPf +=
        (employerPfWage({
          basic,
          pf,
          employeePfRate,
          pfWageCeiling,
          pfCapped: p.pf_capped,
        }) *
          employerPfRate) /
        100;
    }
    if (esi > 0) {
      totalEmployerEsi += (gross * employerEsiRate) / 100;
    }
  }

  // Derive Indian FY (e.g. 2026-04 -> "2026-2027")
  const year = parseInt(periodStart.slice(0, 4), 10);
  const month = parseInt(periodStart.slice(5, 7), 10);
  const fyStart = month >= 4 ? year : year - 1;
  const financialYear = `${fyStart}-${fyStart + 1}`;

  const round = (val: number) => Math.round(val * 100) / 100;

  // One-time credits are paid by the company on top of gross, so they are part of the cost.
  const totalCostToCompany = round(
    totalGross + totalOneTimeCredits + totalEmployerPf + totalEmployerEsi,
  );

  return {
    payrollRunId,
    periodStart,
    periodEnd,
    financialYear,
    status,
    finalizedAt,
    totalEmployees: payslips.length,
    totalGrossPay: round(totalGross),
    totalBasicWage: round(totalBasic),
    totalHra: round(totalHra),
    totalSpecialAllowance: round(totalSpecial),
    totalNetPay: round(totalNet),
    totalReimbursements: round(totalReimbursements),
    totalDeductionPf: round(totalPf),
    totalDeductionEsi: round(totalEsi),
    totalDeductionPt: round(totalPt),
    totalDeductionTds: round(totalTds),
    totalDeductionOther: round(totalOther),
    totalOneTimeCredits: round(totalOneTimeCredits),
    totalOneTimeDeductions: round(totalOneTimeDeductions),
    totalEmployerPf: round(totalEmployerPf),
    totalEmployerEsi: round(totalEmployerEsi),
    totalCostToCompany,
  };
}

/**
 * Compares current period against prior period and flags deterministic variances and anomalies.
 */
export function calculatePayrollVariance(
  current: PayrollRunSummaryReport,
  prior: PayrollRunSummaryReport,
): PayrollVarianceAnalysis {
  const grossDiff = current.totalGrossPay - prior.totalGrossPay;
  const grossPct =
    prior.totalGrossPay > 0 ? (grossDiff / prior.totalGrossPay) * 100 : 0;

  const netDiff = current.totalNetPay - prior.totalNetPay;
  const netPct =
    prior.totalNetPay > 0 ? (netDiff / prior.totalNetPay) * 100 : 0;

  const hcDiff = current.totalEmployees - prior.totalEmployees;
  const hcPct =
    prior.totalEmployees > 0 ? (hcDiff / prior.totalEmployees) * 100 : 0;

  const pfDiff = current.totalDeductionPf - prior.totalDeductionPf;
  const tdsDiff = current.totalDeductionTds - prior.totalDeductionTds;

  const anomalies: string[] = [];
  if (Math.abs(grossPct) > 15) {
    anomalies.push(
      `Gross remuneration shifted by ${grossPct.toFixed(1)}% compared to prior month.`,
    );
  }
  if (Math.abs(hcDiff) > 5) {
    anomalies.push(
      `Headcount changed significantly by ${hcDiff > 0 ? "+" : ""}${hcDiff} employees.`,
    );
  }
  if (current.totalDeductionTds === 0 && current.totalGrossPay > 1000000) {
    anomalies.push(
      "Zero TDS recorded despite total gross pay exceeding ₹10,00,000.",
    );
  }

  const round = (val: number) => Math.round(val * 100) / 100;

  return {
    currentPeriod: current.periodStart.slice(0, 7),
    priorPeriod: prior.periodStart.slice(0, 7),
    grossPayVariance: round(grossDiff),
    grossPayPercentageChange: round(grossPct),
    netPayVariance: round(netDiff),
    netPayPercentageChange: round(netPct),
    headcountVariance: hcDiff,
    headcountPercentageChange: round(hcPct),
    pfVariance: round(pfDiff),
    tdsVariance: round(tdsDiff),
    anomalies,
  };
}

/**
 * Generates statutory EPFO Electronic Challan cum Return (ECR) raw text file.
 * Standard EPFO pipe-separated format:
 * UAN#~#MEMBER_NAME#~#GROSS#~#EPF#~#EPS#~#EDLI#~#EE_SHARE#~#EPS_SHARE#~#ER_SHARE#~#NCP#~#REFUND
 */
export function generateEpfEcrFile(records: EpfEcrRecord[]): string {
  const lines = records.map((r) => {
    return [
      r.uan,
      r.memberName.toUpperCase().replace(/[#~]/g, ""),
      Math.round(r.grossWages),
      Math.round(r.epfWages),
      Math.round(r.epsWages),
      Math.round(r.edliWages),
      Math.round(r.eeShare),
      Math.round(r.epsShare),
      Math.round(r.erShare),
      r.ncpDays,
      r.refundOfAdvances || 0,
    ].join("#~#");
  });

  return lines.join("\r\n");
}

/**
 * Generates statutory ESIC Monthly Contribution CSV Return format.
 */
export function generateEsicReturnCsv(records: EsicReturnRecord[]): string {
  const headers = [
    "IP Number (17-digit)",
    "IP Name",
    "No of Days for which wages paid",
    "Total Monthly Wages",
    "IP Contribution (0.75%)",
    "Employer Contribution (3.25%)",
    "Reason for Zero Working Days",
  ];

  const rows = records.map((r) => [
    sanitizeCsvField(r.ipNumber),
    sanitizeCsvField(r.ipName),
    r.paidDays,
    r.totalMonthlyWages.toFixed(2),
    r.employeeContribution.toFixed(2),
    r.employerContribution.toFixed(2),
    sanitizeCsvField(r.reasonForZeroWorkingDays || ""),
  ]);

  return [headers.join(","), ...rows.map((row) => row.join(","))].join("\r\n");
}

/**
 * Generates statutory State Professional Tax (PT) Form 5 Summary Return CSV.
 */
export function generatePtReturnCsv(
  monthStr: string,
  records: PtReturnRecord[],
): string {
  const headers = [
    "Month",
    "Gross Wage Slab Range",
    "Number of Employees",
    "Rate of Tax (INR)",
    "Total Tax Collected (INR)",
  ];

  const rows = records.map((r) => [
    sanitizeCsvField(monthStr),
    sanitizeCsvField(r.slabRange),
    r.employeeCount,
    r.ptRate.toFixed(2),
    r.totalPt.toFixed(2),
  ]);

  const totalTax = records.reduce((sum, r) => sum + r.totalPt, 0);
  const totalEmployees = records.reduce((sum, r) => sum + r.employeeCount, 0);

  const totalRow = ["TOTAL", "", totalEmployees, "", totalTax.toFixed(2)];

  return [
    headers.join(","),
    ...rows.map((r) => r.join(",")),
    totalRow.join(","),
  ].join("\r\n");
}

/**
 * Generates Section 192 Income Tax Form 24Q Annexure-II quarterly summary CSV.
 */
export function generateForm24QCsv(
  financialYear: string,
  quarter: string,
  records: Form24QRecord[],
): string {
  const headers = [
    "PAN of Employee",
    "Name of Employee",
    "Gross Salary (INR)",
    "Deductions u/s 16 (Standard + PT)",
    "Deductions under Chapter VI-A",
    "Total Taxable Income (INR)",
    "Total TDS Deducted (INR)",
  ];

  const rows = records.map((r) => [
    sanitizeCsvField(r.pan),
    sanitizeCsvField(r.employeeName),
    r.grossSalary.toFixed(2),
    r.section16Deductions.toFixed(2),
    r.chapterViaDeductions.toFixed(2),
    r.taxableIncome.toFixed(2),
    r.tdsDeducted.toFixed(2),
  ]);

  return [
    `# Form 24Q Annexure-II Report - FY ${financialYear} - Quarter ${quarter}`,
    headers.join(","),
    ...rows.map((r) => r.join(",")),
  ].join("\r\n");
}
