/**
 * Pure Form 16 (Part B summary) builder using the same TDS engine as payroll
 * (`calculateProjectedMonthlyTds`). `gross_pay` must already include one-time credits.
 * Form 12B previous-employer figures are kept separate from Part A and the month table.
 */
import { formatMoney } from "@/lib/payroll";
import {
  calculateProjectedMonthlyTds,
  generateForm16Data,
  taxTableWarning,
  type Form16Document,
  type Form16EmployerDetails,
  type TaxDeclarations,
  type ProjectedTdsResult,
  type TaxRegime,
} from "@/lib/tax";
import {
  assessmentYearOf,
  financialYearBounds,
  sumYtd,
  type YtdPayslip,
} from "@/lib/tax-declarations";
import type { PdfLine } from "@/lib/pdf.server";

type Form16Payslip = YtdPayslip & { period_end: string };

type Form16PreviousEmployer = {
  previousGross: number;
  previousTds: number;
  employerName?: string | null;
};

export type Form16Input = {
  financialYear: string;
  employer: Form16EmployerDetails;
  employee: {
    name: string;
    pan: string;
    employeeCode: string;
  };
  regime: TaxRegime;
  declared: boolean;
  declarations: Partial<TaxDeclarations> | undefined;
  payslips: Form16Payslip[];
  /** Company proof cutoff, "MM-DD" (company_profile.tax_verification_cutoff_date). Default 15 Feb. */
  cutoffDate?: string;
  previousEmployer?: Form16PreviousEmployer | null;
  /**
   * Employer NPS contribution (section 80CCD(2)) actually paid in the year, INR. Default 0: no
   * salary set-up field holds it yet. The TDS engine caps it by regime.
   */
  employerNpsForYear?: number;
};

type Form16MonthRow = {
  month: string;
  gross: number;
  tds: number;
};

type Form16Result = {
  document: Form16Document;
  months: Form16MonthRow[];
  monthsPaid: number;
  provisional: boolean;
  ownSalary: number;
  ownTds: number;
  previousEmployer: {
    gross: number;
    tds: number;
    employerName: string | null;
  } | null;
  verifiedAmountsOnly: boolean;
  /**
   * True when the per-section Chapter VI-A rows would show declared amounts that were not allowed
   * (verified amounts differ), so only the allowed total is shown.
   */
  chapterViaTotalOnly: boolean;
  /** Positive: more tax due; negative: over-deducted. */
  balanceTax: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The boxes that make up the Chapter VI-A, home loan and other-exemption figures. */
const CHAPTER_VIA_KEYS = [
  "section_80c",
  "section_80d",
  "section_80ccd_1b",
  "section_80e",
  "section_80g",
  "section_80tta",
  "section_24b",
  "other_exemptions",
] as const;

/** The TDS engine's year-end tax on these totals. `isPostCutoff` undefined lets the engine decide. */
function yearEndTax(params: {
  gross: number;
  basic: number;
  hra: number;
  pt: number;
  tds: number;
  monthsPaidHere: number;
  regime: TaxRegime;
  declarations: Partial<TaxDeclarations> | undefined;
  lastPeriodEnd: string | undefined;
  cutoffDate: string;
  isPostCutoff?: boolean;
  employerNpsForYear?: number;
  financialYear: string;
}): ProjectedTdsResult {
  return calculateProjectedMonthlyTds({
    financialYear: params.financialYear,
    ytdGross: params.gross,
    ytdTdsDeducted: params.tds,
    currentMonthGross: 0,
    monthsCompleted: 11,
    regime: params.regime,
    declarations: params.declarations,
    basicWageMonthly: params.basic / 12,
    hraMonthly: params.hra / 12,
    monthsPaidHere: params.monthsPaidHere,
    ytdPt: params.pt,
    ptMonthly: 0,
    // The engine annualises the monthly figure (x 12), so the year's actual total / 12.
    employerNpsMonthly:
      Math.max(0, Number(params.employerNpsForYear ?? 0)) / 12,
    currentDate: params.lastPeriodEnd,
    cutoffDate: params.cutoffDate,
    isPostCutoff: params.isPostCutoff,
  });
}

export function buildForm16(input: Form16Input): Form16Result {
  const bounds = financialYearBounds(input.financialYear);
  const ordered = [...input.payslips].sort((a, b) =>
    a.period_end.localeCompare(b.period_end),
  );
  const own = sumYtd(ordered);
  const prev = input.previousEmployer;
  const prevGross = prev ? round2(Math.max(0, Number(prev.previousGross))) : 0;
  const prevTds = prev ? round2(Math.max(0, Number(prev.previousTds))) : 0;
  const hasPrevious = Boolean(prev) && (prevGross > 0 || prevTds > 0);
  const totals = {
    ...own,
    gross: round2(own.gross + prevGross),
    tds: round2(own.tds + prevTds),
  };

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
    monthsPaidHere: totals.monthsWithBasic,
    declarations: input.declarations,
    employerNps: Math.max(0, Number(input.employerNpsForYear ?? 0)),
  });
  document.partA.summaryOfTaxDeducted = {
    totalSalaryPaid: own.gross,
    totalTaxDeducted: own.tds,
    totalTaxDeposited: own.tds,
  };

  const common = {
    financialYear: input.financialYear,
    gross: totals.gross,
    basic: totals.basic,
    hra: totals.hra,
    pt: totals.pt,
    tds: totals.tds,
    monthsPaidHere: totals.monthsWithBasic,
    regime: input.regime,
    declarations: input.declarations,
    lastPeriodEnd: ordered.at(-1)?.period_end,
    cutoffDate: input.cutoffDate || "02-15",
    employerNpsForYear: input.employerNpsForYear ?? 0,
  };
  const { annualTaxResult: tax, declarationsUsed } = yearEndTax(common);
  // The figures as claimed, to tell whether HR's check or the cut-off removed anything.
  const asDeclared = yearEndTax({
    ...common,
    declarations: input.declarations && {
      ...input.declarations,
      verification_status: "pending",
    },
    isPostCutoff: false,
  }).annualTaxResult;
  // Section by section: an amount approved under another box leaves the total unchanged.
  const chapterViaTotalOnly =
    input.regime === "old" &&
    CHAPTER_VIA_KEYS.some(
      (key) =>
        Number(declarationsUsed?.[key] ?? 0) !==
        Number(input.declarations?.[key] ?? 0),
    );
  const verifiedAmountsOnly =
    chapterViaTotalOnly ||
    tax.hraExemption !== asDeclared.hraExemption ||
    tax.totalAnnualTax !== asDeclared.totalAnnualTax;

  const b = document.partB;
  b.allowancesExemptUnderSection10 = {
    hraSection10_13A: tax.hraExemption,
    otherExemptions: 0,
    totalExempt: tax.hraExemption,
  };
  b.balanceAfterSection10 = round2(totals.gross - tax.hraExemption);
  b.deductionsUnderSection16 = {
    standardDeduction: tax.standardDeduction,
    entertainmentAllowance: 0,
    professionalTax: tax.professionalTax,
    totalSection16: tax.standardDeduction + tax.professionalTax,
  };
  b.incomeChargeableUnderSalaries = Math.max(
    0,
    round2(
      totals.gross -
        tax.hraExemption -
        tax.standardDeduction -
        tax.professionalTax,
    ),
  );
  if (chapterViaTotalOnly) {
    b.deductionsUnderChapterVIA = {
      section80C: 0,
      section80D: 0,
      section80CCD_1B: 0,
      section80CCD_2: tax.employerNpsDeduction,
      section80E: 0,
      section80G: 0,
      section80TTA: 0,
      totalChapterVIA: 0,
    };
    // Only approved amounts count here. The engine's total holds these two, so print them
    // on their own lines and take them out of it.
    const homeLoan = Math.round(
      Math.min(200000, Number(input.declarations?.section_24b_verified ?? 0)),
    );
    const other = Math.round(
      Number(input.declarations?.other_exemptions_verified ?? 0),
    );
    b.deductionsUnderChapterVIA.totalChapterVIA =
      tax.chapterViADeductions - homeLoan - other + tax.employerNpsDeduction;
    b.otherDeductions = {
      homeLoanInterestSection24b: homeLoan,
      otherExemptions: other,
    };
  }
  b.totalTaxableIncome = tax.netTaxableIncome;
  b.taxOnTotalIncome = tax.slabTax;
  b.rebateUnderSection87A = tax.rebate87A;
  b.taxAfterRebate = tax.taxAfterRebate;
  b.surcharge = tax.surcharge;
  b.healthAndEducationCess = tax.cess;
  b.taxPayable = tax.totalAnnualTax;
  b.netTaxPayable = tax.totalAnnualTax;
  b.totalTaxDeductedAtSource = totals.tds;

  const months = ordered.map((p) => ({
    month: p.period_end.slice(0, 7),
    gross: round2(Number(p.gross_pay ?? 0)),
    tds: round2(Number(p.deduction_tds ?? 0)),
  }));

  return {
    document,
    months,
    monthsPaid: own.monthsProcessed,
    provisional: own.monthsProcessed < 12,
    ownSalary: own.gross,
    ownTds: own.tds,
    previousEmployer: hasPrevious
      ? {
          gross: prevGross,
          tds: prevTds,
          employerName: prev?.employerName ?? null,
        }
      : null,
    verifiedAmountsOnly,
    chapterViaTotalOnly,
    balanceTax: round2(tax.totalAnnualTax - totals.tds),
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
  const tableWarning = taxTableWarning(input.financialYear);
  if (tableWarning) {
    lines.push({ kind: "text", text: tableWarning, size: 9 });
  }
  if (result.verifiedAmountsOnly) {
    lines.push({
      kind: "text",
      text:
        (input.declarations?.verification_status ?? "pending") === "pending"
          ? "The proof cutoff has passed, so deductions use only the amounts HR verified."
          : "HR has checked the proofs, so deductions use only the amounts HR approved.",
      size: 9,
    });
  }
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
  if (result.previousEmployer) {
    lines.push(row("Salary from this employer", result.ownSalary));
    lines.push(
      row("Salary from previous employer (12B)", result.previousEmployer.gross),
    );
  }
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
  if (result.chapterViaTotalOnly) {
    lines.push(row("Chapter VI-A allowed (verified)", via.totalChapterVIA));
    lines.push({
      kind: "text",
      text: "Declared amounts that HR has not approved are not counted.",
      size: 9,
      indent: 8,
    });
  } else if (via.totalChapterVIA > 0) {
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

  const { homeLoanInterestSection24b, otherExemptions } = b.otherDeductions;
  if (homeLoanInterestSection24b > 0) {
    lines.push(
      row(
        "Less: home loan interest, section 24(b)",
        homeLoanInterestSection24b,
      ),
    );
  }
  if (otherExemptions > 0) {
    lines.push(row("Less: other exemptions", otherExemptions));
  }

  lines.push({ kind: "gap", height: 4 });
  lines.push({ kind: "text", text: "Tax", size: 11, bold: true });
  lines.push(row("Total taxable income", b.totalTaxableIncome));
  lines.push(row("Tax on total income", b.taxOnTotalIncome));
  lines.push(row("Less: rebate under section 87A", b.rebateUnderSection87A));
  lines.push(row("Surcharge", b.surcharge));
  lines.push(row("Health and education cess", b.healthAndEducationCess));
  lines.push(row("Tax payable for the year", b.netTaxPayable));
  if (result.previousEmployer) {
    lines.push(row("TDS by this employer", result.ownTds));
    lines.push(
      row("TDS by previous employer (12B)", result.previousEmployer.tds),
    );
  }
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
    text: "TDS deducted each month by this employer",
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
