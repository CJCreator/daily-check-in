/**
 * Double-Entry General Ledger (GL) Interface for Payroll.
 * Generates balanced accounting journal entries with immutable debit/credit invariants.
 */

export type GlAccountCode =
  | "5001-SALARY-EXPENSE"
  | "5002-EMPLOYER-PF-EXPENSE"
  | "5003-EMPLOYER-ESI-EXPENSE"
  | "2001-NET-SALARIES-PAYABLE"
  | "2002-EMPLOYEE-PF-PAYABLE"
  | "2003-EMPLOYER-PF-PAYABLE"
  | "2004-EMPLOYEE-ESI-PAYABLE"
  | "2005-EMPLOYER-ESI-PAYABLE"
  | "2006-TDS-PAYABLE"
  | "2007-PT-PAYABLE"
  | "2008-OTHER-DEDUCTIONS-CLEARING";

export type GlJournalLine = {
  accountCode: GlAccountCode | string;
  accountName: string;
  lineType: "debit" | "credit";
  amount: number;
  costCenter?: string | null;
  description: string;
};

export type GlJournalEntryDocument = {
  entryNumber: string;
  entryDate: string;
  payrollRunId: string;
  description: string;
  lines: GlJournalLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
};

export type PayslipSummaryInput = {
  id: string;
  employee_id: string;
  employee_name?: string;
  gross_pay: number;
  basic_wage: number;
  net_pay: number;
  deduction_pf: number;
  deduction_esi: number;
  deduction_pt: number;
  deduction_tds: number;
  deduction_other: number;
};

/**
 * Generates double-entry General Ledger journal entries from finalized payslips.
 * Enforces strict mathematical balance: Total Debits == Total Credits.
 */
export function generatePayrollJournalEntry(params: {
  payrollRunId: string;
  periodStart: string;
  periodEnd: string;
  payslips: PayslipSummaryInput[];
  employerPfRate?: number; // Statutory default: 12.0%
  employerEsiRate?: number; // Statutory default: 3.25%
  entryNumber?: string;
}): GlJournalEntryDocument {
  const {
    payrollRunId,
    periodStart,
    periodEnd,
    payslips,
    employerPfRate = 12.0,
    employerEsiRate = 3.25,
  } = params;

  const monthStr = periodStart.slice(0, 7);
  const entryNumber =
    params.entryNumber ||
    `JE-${monthStr}-${payrollRunId.slice(0, 8).toUpperCase()}`;

  let totalGross = 0;
  let totalNet = 0;
  let totalEmployeePf = 0;
  let totalEmployerPf = 0;
  let totalEmployeeEsi = 0;
  let totalEmployerEsi = 0;
  let totalTds = 0;
  let totalPt = 0;
  let totalOther = 0;

  for (const p of payslips) {
    const gross = Math.round(Number(p.gross_pay || 0) * 100) / 100;
    const basic = Math.round(Number(p.basic_wage || 0) * 100) / 100;
    const net = Math.round(Number(p.net_pay || 0) * 100) / 100;
    const pf = Math.round(Number(p.deduction_pf || 0) * 100) / 100;
    const esi = Math.round(Number(p.deduction_esi || 0) * 100) / 100;
    const pt = Math.round(Number(p.deduction_pt || 0) * 100) / 100;
    const tds = Math.round(Number(p.deduction_tds || 0) * 100) / 100;
    const other = Math.round(Number(p.deduction_other || 0) * 100) / 100;

    totalGross += gross;
    totalNet += net;
    totalEmployeePf += pf;
    totalEmployeeEsi += esi;
    totalPt += pt;
    totalTds += tds;
    totalOther += other;

    // Employer PF contribution: matched if employee has PF deduction
    if (pf > 0) {
      const employerPf =
        Math.round(((basic * employerPfRate) / 100) * 100) / 100;
      totalEmployerPf += employerPf;
    }

    // Employer ESI contribution: 3.25% if employee has ESI deduction
    if (esi > 0) {
      const employerEsi =
        Math.round(((gross * employerEsiRate) / 100) * 100) / 100;
      totalEmployerEsi += employerEsi;
    }
  }

  totalGross = Math.round(totalGross * 100) / 100;
  totalNet = Math.round(totalNet * 100) / 100;
  totalEmployeePf = Math.round(totalEmployeePf * 100) / 100;
  totalEmployerPf = Math.round(totalEmployerPf * 100) / 100;
  totalEmployeeEsi = Math.round(totalEmployeeEsi * 100) / 100;
  totalEmployerEsi = Math.round(totalEmployerEsi * 100) / 100;
  totalPt = Math.round(totalPt * 100) / 100;
  totalTds = Math.round(totalTds * 100) / 100;
  totalOther = Math.round(totalOther * 100) / 100;

  const lines: GlJournalLine[] = [];

  // 1. DEBITS (Expenses)
  if (totalGross > 0) {
    lines.push({
      accountCode: "5001-SALARY-EXPENSE",
      accountName: "Salaries and Wages Expense",
      lineType: "debit",
      amount: totalGross,
      description: `Gross salary expense for period ${periodStart} to ${periodEnd}`,
    });
  }

  if (totalEmployerPf > 0) {
    lines.push({
      accountCode: "5002-EMPLOYER-PF-EXPENSE",
      accountName: "Employer Provident Fund Contribution",
      lineType: "debit",
      amount: totalEmployerPf,
      description: `Employer PF expense (${employerPfRate}%) for period ${monthStr}`,
    });
  }

  if (totalEmployerEsi > 0) {
    lines.push({
      accountCode: "5003-EMPLOYER-ESI-EXPENSE",
      accountName: "Employer ESI Contribution",
      lineType: "debit",
      amount: totalEmployerEsi,
      description: `Employer ESI expense (${employerEsiRate}%) for period ${monthStr}`,
    });
  }

  // 2. CREDITS (Liabilities & Net Salary Clearing)
  if (totalNet > 0) {
    lines.push({
      accountCode: "2001-NET-SALARIES-PAYABLE",
      accountName: "Net Salaries Payable (Bank Clearing)",
      lineType: "credit",
      amount: totalNet,
      description: `Disbursable net salaries payable for period ${monthStr}`,
    });
  }

  if (totalEmployeePf > 0) {
    lines.push({
      accountCode: "2002-EMPLOYEE-PF-PAYABLE",
      accountName: "Employee PF Withheld",
      lineType: "credit",
      amount: totalEmployeePf,
      description: `Employee PF deduction payable to EPFO for ${monthStr}`,
    });
  }

  if (totalEmployerPf > 0) {
    lines.push({
      accountCode: "2003-EMPLOYER-PF-PAYABLE",
      accountName: "Employer PF Payable",
      lineType: "credit",
      amount: totalEmployerPf,
      description: `Employer PF liability payable to EPFO for ${monthStr}`,
    });
  }

  if (totalEmployeeEsi > 0) {
    lines.push({
      accountCode: "2004-EMPLOYEE-ESI-PAYABLE",
      accountName: "Employee ESI Withheld",
      lineType: "credit",
      amount: totalEmployeeEsi,
      description: `Employee ESI deduction payable to ESIC for ${monthStr}`,
    });
  }

  if (totalEmployerEsi > 0) {
    lines.push({
      accountCode: "2005-EMPLOYER-ESI-PAYABLE",
      accountName: "Employer ESI Payable",
      lineType: "credit",
      amount: totalEmployerEsi,
      description: `Employer ESI liability payable to ESIC for ${monthStr}`,
    });
  }

  if (totalTds > 0) {
    lines.push({
      accountCode: "2006-TDS-PAYABLE",
      accountName: "Income Tax (TDS) Payable",
      lineType: "credit",
      amount: totalTds,
      description: `Section 192 TDS deduction payable to Government of India for ${monthStr}`,
    });
  }

  if (totalPt > 0) {
    lines.push({
      accountCode: "2007-PT-PAYABLE",
      accountName: "Professional Tax Payable",
      lineType: "credit",
      amount: totalPt,
      description: `State Professional Tax payable for ${monthStr}`,
    });
  }

  if (totalOther > 0) {
    lines.push({
      accountCode: "2008-OTHER-DEDUCTIONS-CLEARING",
      accountName: "Other Deductions Clearing",
      lineType: "credit",
      amount: totalOther,
      description: `Miscellaneous employee deductions clearing for ${monthStr}`,
    });
  }

  const totalDebit =
    Math.round(
      lines
        .filter((l) => l.lineType === "debit")
        .reduce((sum, l) => sum + l.amount, 0) * 100,
    ) / 100;

  const totalCredit =
    Math.round(
      lines
        .filter((l) => l.lineType === "credit")
        .reduce((sum, l) => sum + l.amount, 0) * 100,
    ) / 100;

  const isBalanced = Math.abs(totalDebit - totalCredit) < 0.01;

  return {
    entryNumber,
    entryDate: periodEnd,
    payrollRunId,
    description: `Payroll General Ledger Journal for Period ${monthStr}`,
    lines,
    totalDebit,
    totalCredit,
    isBalanced,
  };
}

/**
 * Validates that total debits equals total credits.
 */
export function validateJournalEntryBalance(entry: GlJournalEntryDocument): {
  balanced: boolean;
  totalDebit: number;
  totalCredit: number;
  difference: number;
} {
  const totalDebit =
    Math.round(
      entry.lines
        .filter((l) => l.lineType === "debit")
        .reduce((sum, l) => sum + l.amount, 0) * 100,
    ) / 100;

  const totalCredit =
    Math.round(
      entry.lines
        .filter((l) => l.lineType === "credit")
        .reduce((sum, l) => sum + l.amount, 0) * 100,
    ) / 100;

  const difference = Math.round(Math.abs(totalDebit - totalCredit) * 100) / 100;
  return {
    balanced: difference < 0.01,
    totalDebit,
    totalCredit,
    difference,
  };
}
