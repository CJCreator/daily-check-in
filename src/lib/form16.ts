/**
 * Form 16 (Part B style summary) for one employee and financial year, built from published payslips.
 * Pure: takes rows, returns the figures and the PDF lines. The loader is in form16.server.ts.
 */
import { formatMoney } from "@/lib/payroll";
import {
  generateForm16Data,
  type Form16Document,
  type Form16EmployerDetails,
  type TaxDeclarations,
  type TaxRegime,
} from "@/lib/tax";
import {
  assessmentYearOf,
  financialYearBounds,
  sumYtd,
  type YtdPayslip,
} from "@/lib/tax-declarations";
import type { PdfLine } from "@/lib/pdf.server";

export type Form16Payslip = YtdPayslip & { period_end: string };

export type Form16Input = {
  financialYear: string;
  employer: Form16EmployerDetails;
  employee: {
    name: string;
    pan: string;
    employeeCode: string;
  };
  regime: TaxRegime;
  /** False when the employee never filed one: new regime, no investments. */
  declared: boolean;
  declarations: Partial<TaxDeclarations> | undefined;
  payslips: Form16Payslip[];
};

export type Form16MonthRow = {
  month: string; // yyyy-mm
  gross: number;
  tds: number;
};

export type Form16Result = {
  document: Form16Document;
  months: Form16MonthRow[];
  monthsPaid: number;
  provisional: boolean;
  /** Tax payable for the year minus tax deducted. Positive: more is due. Negative: over-deducted. */
  balanceTax: number;
};

export function buildForm16(input: Form16Input): Form16Result {
  const bounds = financialYearBounds(input.financialYear);
  const ordered = [...input.payslips].sort((a, b) =>
    a.period_end.localeCompare(b.period_end),
  );
  const totals = sumYtd(ordered);

  const document = generateForm16Data({
    employer: input.employer,
    employee: {
      name: input.employee.name,
      pan: input.employee.pan,
      employeeCode: input.employee.employeeCode,
      financialYear: input.financialYear,
      assessmentYear: assessmentYearOf(input.financialYear),
      periodFrom: bounds.start,
      periodTo: bounds.end,
      regime: input.regime,
    },
    ytdGross: totals.gross,
    ytdBasic: totals.basic,
    ytdHra: totals.hra,
    // Section 16(iii): Professional Tax paid in the year. Deducted from taxable income under the
    // old regime only; under the new regime the engine ignores it and it is shown for information.
    ytdPt: totals.pt,
    ytdTds: totals.tds,
    declarations: input.declarations,
  });

  const months = ordered.map((p) => ({
    month: p.period_end.slice(0, 7),
    gross: Math.round(Number(p.gross_pay ?? 0) * 100) / 100,
    tds: Math.round(Number(p.deduction_tds ?? 0) * 100) / 100,
  }));

  return {
    document,
    months,
    monthsPaid: totals.monthsProcessed,
    provisional: totals.monthsProcessed < 12,
    balanceTax: document.partB.netTaxPayable - totals.tds,
  };
}

const MONTH_NAMES = [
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

function monthName(yyyyMm: string): string {
  return `${MONTH_NAMES[Number(yyyyMm.slice(5, 7)) - 1]} ${yyyyMm.slice(0, 4)}`;
}

function row(label: string, value: number): PdfLine {
  return {
    kind: "text",
    text: `${label.padEnd(38, ".")} ₹ ${formatMoney(value)}`,
    size: 10,
    indent: 8,
  };
}

/** The Form 16 document as PDF lines. */
export function form16Lines(
  input: Form16Input,
  result: Form16Result,
  professionalTax: number,
): PdfLine[] {
  const { document: doc } = result;
  const e = doc.partA.employer;
  const emp = doc.partA.employee;
  const b = doc.partB;
  const lines: PdfLine[] = [];

  lines.push({
    kind: "text",
    text: e.legalName || "Company",
    size: 15,
    bold: true,
  });
  const address = [
    e.address,
    e.city,
    [e.state, e.pincode].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", ");
  if (address) lines.push({ kind: "text", text: address, size: 9 });
  lines.push({
    kind: "text",
    text: `Employer PAN: ${e.pan || "Not recorded"}  |  TAN: ${e.tan || "Not recorded"}`,
    size: 9,
  });
  lines.push({ kind: "gap", height: 4 });
  lines.push({
    kind: "text",
    text: "FORM 16 - PART B (summary of salary and tax)",
    size: 13,
    bold: true,
  });
  lines.push({
    kind: "text",
    text: `Financial year ${input.financialYear}  |  Assessment year ${emp.assessmentYear}`,
    size: 10,
  });
  if (result.provisional) {
    lines.push({
      kind: "text",
      text: `Provisional: payslips are published for ${result.monthsPaid} of 12 months. Figures cover those months only.`,
      size: 9,
    });
  }
  lines.push({ kind: "rule" });
  lines.push({ kind: "text", text: emp.name, size: 12, bold: true });
  lines.push({
    kind: "text",
    text: `Employee code: ${emp.employeeCode || "Not recorded"}  |  PAN: ${emp.pan || "Not recorded"}`,
    size: 9,
  });
  lines.push({
    kind: "text",
    text: `Tax regime: ${emp.regime === "old" ? "Old regime" : "New regime (section 115BAC)"}${input.declared ? "" : " - no declaration on file, assumed"}`,
    size: 9,
  });

  lines.push({ kind: "gap", height: 6 });
  lines.push({
    kind: "text",
    text: "Gross salary and exemptions",
    size: 11,
    bold: true,
  });
  lines.push(row("Gross salary", b.grossSalary.totalGross));
  lines.push(
    row(
      "Less: HRA exempt under section 10(13A)",
      b.allowancesExemptUnderSection10.hraSection10_13A,
    ),
  );
  lines.push(row("Balance after section 10", b.balanceAfterSection10));

  lines.push({ kind: "gap", height: 4 });
  lines.push({ kind: "text", text: "Deductions", size: 11, bold: true });
  lines.push(
    row(
      "Standard deduction, section 16(ia)",
      b.deductionsUnderSection16.standardDeduction,
    ),
  );
  if (b.deductionsUnderSection16.professionalTax > 0) {
    lines.push(
      row(
        "Professional tax, section 16(iii)",
        b.deductionsUnderSection16.professionalTax,
      ),
    );
  }
  lines.push(
    row("Income chargeable under salaries", b.incomeChargeableUnderSalaries),
  );
  const via = b.deductionsUnderChapterVIA;
  if (via.totalChapterVIA > 0) {
    lines.push(row("Section 80C", via.section80C));
    lines.push(row("Section 80D", via.section80D));
    lines.push(row("Section 80CCD(1B)", via.section80CCD_1B));
    if (via.section80CCD_2 > 0)
      lines.push(row("Section 80CCD(2), employer NPS", via.section80CCD_2));
    lines.push(row("Section 80E", via.section80E));
    lines.push(row("Section 80G", via.section80G));
    lines.push(row("Section 80TTA", via.section80TTA));
    lines.push(row("Total Chapter VI-A", via.totalChapterVIA));
  } else {
    lines.push({
      kind: "text",
      text: "No Chapter VI-A deductions claimed.",
      size: 10,
      indent: 8,
    });
  }

  lines.push({ kind: "gap", height: 4 });
  lines.push({ kind: "text", text: "Tax", size: 11, bold: true });
  lines.push(row("Total taxable income", b.totalTaxableIncome));
  lines.push(row("Tax on total income", b.taxOnTotalIncome));
  lines.push(row("Less: rebate under section 87A", b.rebateUnderSection87A));
  lines.push(row("Surcharge", b.surcharge));
  lines.push(row("Health and education cess", b.healthAndEducationCess));
  lines.push(row("Tax payable for the year", b.netTaxPayable));
  lines.push(row("Tax deducted at source (TDS)", b.totalTaxDeductedAtSource));
  lines.push({
    kind: "text",
    text: `${(result.balanceTax >= 0 ? "Balance tax payable" : "Tax deducted in excess").padEnd(38, ".")} ₹ ${formatMoney(Math.abs(result.balanceTax))}`,
    size: 10,
    indent: 8,
    bold: true,
  });
  if (
    professionalTax > 0 &&
    doc.partB.deductionsUnderSection16.professionalTax === 0
  ) {
    lines.push({
      kind: "text",
      text: `Professional tax deducted (for information, not deductible under the new regime): ₹ ${formatMoney(professionalTax)}`,
      size: 9,
      indent: 8,
    });
  }

  lines.push({ kind: "rule" });
  lines.push({
    kind: "text",
    text: "TDS deducted each month",
    size: 11,
    bold: true,
  });
  for (const m of result.months) {
    lines.push({
      kind: "text",
      text: `${monthName(m.month).padEnd(12)} Gross ₹ ${formatMoney(m.gross).padStart(14)}    TDS ₹ ${formatMoney(m.tds).padStart(12)}`,
      size: 10,
      indent: 8,
    });
  }

  if (e.signatoryName) {
    lines.push({ kind: "gap", height: 12 });
    lines.push({
      kind: "text",
      text: `Authorized signatory: ${e.signatoryName}${e.signatoryDesignation ? ` (${e.signatoryDesignation})` : ""}`,
      size: 9,
    });
  }
  lines.push({ kind: "gap", height: 6 });
  lines.push({
    kind: "text",
    text: "Computer generated summary built from published payslips. It is not the TRACES certificate.",
    size: 8,
  });
  return lines;
}
