/**
 * Indian Income Tax (Section 192 / Section 115BAC), TDS Projection & Form 16 Engine.
 * New and old tax regimes with cumulative YTD projection, with a table for each tax year.
 */

import { financialYearOf } from "@/lib/tax-declarations";

export type TaxRegime = "old" | "new";

type TaxSlab = {
  min: number;
  max: number | null;
  rate: number; // percentage (e.g. 5, 10, 15)
};

export const NEW_REGIME_SLABS_FY2025_26: TaxSlab[] = [
  { min: 0, max: 400000, rate: 0 },
  { min: 400000, max: 800000, rate: 5 },
  { min: 800000, max: 1200000, rate: 10 },
  { min: 1200000, max: 1600000, rate: 15 },
  { min: 1600000, max: 2000000, rate: 20 },
  { min: 2000000, max: 2400000, rate: 25 },
  { min: 2400000, max: null, rate: 30 },
];

export const OLD_REGIME_SLABS_FY2025_26: TaxSlab[] = [
  { min: 0, max: 250000, rate: 0 },
  { min: 250000, max: 500000, rate: 5 },
  { min: 500000, max: 1000000, rate: 20 },
  { min: 1000000, max: null, rate: 30 },
];

export const STANDARD_DEDUCTION = {
  new: 75000, // Budget 2025: raised to ₹75,000 for New Regime
  old: 50000, // ₹50,000 for Old Regime
} as const;

export const SECTION_87A_LIMITS = {
  new: { maxTaxable: 1200000, maxRebate: 60000 },
  old: { maxTaxable: 500000, maxRebate: 12500 },
} as const;

export type TaxProofDocument = {
  id: string;
  section: string;
  fileName: string;
  fileUrl: string;
  uploadedAt: string;
  amount?: number | undefined;
};

export type TaxDeclarations = {
  regime: TaxRegime;
  section_80c: number; // Max 1,50,000
  section_80d: number; // Mediclaim (max 25k/50k/100k)
  section_80ccd_1b: number; // NPS additional (max 50,000)
  section_80e: number; // Education loan interest
  section_80g: number; // Donations
  section_80tta: number; // Savings interest (max 10,000)
  section_24b: number; // Home loan interest (max 2,00,000 loss)
  annual_rent_paid: number;
  metro_city: boolean;
  other_exemptions: number;
  // Two-tier verified amounts
  section_80c_verified?: number;
  section_80d_verified?: number;
  section_80ccd_1b_verified?: number;
  section_80e_verified?: number;
  section_80g_verified?: number;
  section_80tta_verified?: number;
  section_24b_verified?: number;
  annual_rent_paid_verified?: number;
  other_exemptions_verified?: number;
  proof_documents?: TaxProofDocument[];
  verification_status?:
    "pending" | "verified" | "rejected" | "partially_verified";
  /** HR's reason from the last proof check (update 0179). */
  verification_note?: string | null;
  /** The employee changed a claimed figure or choice after HR checked it. */
  changed_after_check?: boolean;
  /** The metro tick HR checked, on a checked form. Pay uses it over `metro_city`. */
  metro_city_verified?: boolean | null;
};

export type TaxComputationResult = {
  grossSalary: number;
  standardDeduction: number;
  /** Professional Tax allowed under section 16(iii). Always 0 under the new regime. */
  professionalTax: number;
  /** Employer NPS allowed under section 80CCD(2), after the 10% / 14% cap. */
  employerNpsDeduction: number;
  hraExemption: number;
  chapterViADeductions: number;
  totalDeductions: number;
  netTaxableIncome: number;
  slabTax: number;
  rebate87A: number;
  taxAfterRebate: number;
  surcharge: number;
  cess: number;
  totalAnnualTax: number;
};

export type ProjectedTdsResult = {
  monthlyTds: number;
  projectedAnnualGross: number;
  annualTaxResult: TaxComputationResult;
  ytdGrossActual: number;
  ytdTdsDeducted: number;
  monthsRemaining: number;
  remainingTaxToDeduct: number;
  /** The declaration the tax was worked out on: approved amounts where they apply. */
  declarationsUsed: Partial<TaxDeclarations> | undefined;
};

/**
 * Calculates HRA exemption under Section 10(13A) (Old Regime only).
 * Exemption is the minimum of:
 * 1. Actual HRA received
 * 2. Rent paid in excess of 10% of Basic salary
 * 3. 50% of Basic salary for metro cities, or 40% for non-metro cities.
 */
export function calculateHraExemption(params: {
  annualHra: number;
  annualBasic: number;
  annualRentPaid: number;
  isMetro?: boolean | undefined;
}): number {
  const { annualHra, annualBasic, annualRentPaid, isMetro = false } = params;
  if (annualRentPaid <= 0 || annualHra <= 0) return 0;

  const excessRent = Math.max(0, annualRentPaid - 0.1 * annualBasic);
  const salaryLimit = (isMetro ? 0.5 : 0.4) * annualBasic;

  return Math.min(annualHra, excessRent, salaryLimit);
}

/**
 * Surcharge brackets, ascending. A bracket applies to taxable income *above* its threshold. The new
 * regime caps the rate at 25%; the old regime adds 37% above ₹5Cr.
 */
const SURCHARGE_BRACKETS: Record<TaxRegime, { above: number; rate: number }[]> =
  {
    new: [
      { above: 5_000_000, rate: 0.1 },
      { above: 10_000_000, rate: 0.15 },
      { above: 20_000_000, rate: 0.25 },
    ],
    old: [
      { above: 5_000_000, rate: 0.1 },
      { above: 10_000_000, rate: 0.15 },
      { above: 20_000_000, rate: 0.25 },
      { above: 50_000_000, rate: 0.37 },
    ],
  };

type TaxTable = {
  newSlabs: TaxSlab[];
  oldSlabs: TaxSlab[];
  standardDeduction: Record<TaxRegime, number>;
  rebate87A: Record<TaxRegime, { maxTaxable: number; maxRebate: number }>;
  surcharge: typeof SURCHARGE_BRACKETS;
  /** Cities where the HRA exemption may be 50% of basic (40% elsewhere). */
  hraHalfCities: string[];
};

const TABLE_2025_26: TaxTable = {
  newSlabs: NEW_REGIME_SLABS_FY2025_26,
  oldSlabs: OLD_REGIME_SLABS_FY2025_26,
  standardDeduction: STANDARD_DEDUCTION,
  rebate87A: SECTION_87A_LIMITS,
  surcharge: SURCHARGE_BRACKETS,
  hraHalfCities: ["Delhi", "Mumbai", "Kolkata", "Chennai"],
};

/** Added by rule 279 of the Income-tax Rules, 2026. */
export const HRA_CITIES_ADDED_2026_27 = [
  "Bengaluru",
  "Hyderabad",
  "Pune",
  "Ahmedabad",
];

const TABLE_2026_27: TaxTable = {
  ...TABLE_2025_26,
  hraHalfCities: [...TABLE_2025_26.hraHalfCities, ...HRA_CITIES_ADDED_2026_27],
};

/**
 * One entry per tax year (April to March), in order. Add a year only from an official source.
 * 2026-27 rates: the Finance Bill 2026 (First Schedule, Part III) keeps the old-regime slabs, surcharge
 * and cess, and does not change the new-regime rates in section 202 of the Income-tax Act, 2025.
 */
const TAX_TABLES: Record<string, TaxTable> = {
  "2025-26": TABLE_2025_26,
  "2026-27": TABLE_2026_27,
};

const LATEST_TAX_YEAR = Object.keys(TAX_TABLES).at(-1)!;

/** A year with no table of its own is worked out on the latest one; show taxTableWarning. */
function taxTableFor(financialYear: string | undefined): TaxTable {
  return (
    TAX_TABLES[financialYear ?? LATEST_TAX_YEAR] ?? TAX_TABLES[LATEST_TAX_YEAR]!
  );
}

export function hraHalfCities(financialYear?: string): string[] {
  // A year before the first table must not pick up cities added later.
  if (financialYear && financialYear < "2025-26")
    return TABLE_2025_26.hraHalfCities;
  return taxTableFor(financialYear).hraHalfCities;
}

export function taxTableWarning(
  financialYear: string,
  forHr = false,
): string | null {
  if (financialYear in TAX_TABLES) return null;
  return `Tax rates for ${financialYear} have not been added yet. These figures use the ${LATEST_TAX_YEAR} rates. ${
    forHr
      ? "Ask your accountant to check them."
      : "Treat them as estimates and ask HR if you need to be sure."
  }`;
}

export function calculateProgressiveTax(
  taxableIncome: number,
  slabs: TaxSlab[],
): number {
  if (taxableIncome <= 0) return 0;

  let tax = 0;
  for (const slab of slabs) {
    if (taxableIncome > slab.min) {
      const slabMax = slab.max !== null ? slab.max : Infinity;
      const taxableInSlab = Math.min(taxableIncome, slabMax) - slab.min;
      if (taxableInSlab > 0 && slab.rate > 0) {
        tax += (taxableInSlab * slab.rate) / 100;
      }
    }
  }

  return Math.round(tax);
}

/**
 * Calculates Surcharge with marginal relief.
 *
 * Marginal relief: for income just over a bracket threshold, tax plus surcharge may not exceed the
 * tax plus surcharge payable at the threshold, plus the income earned above it. Without it, one extra
 * rupee of income could cost thousands in surcharge.
 */
export function calculateSurcharge(
  taxableIncome: number,
  tax: number,
  regime: TaxRegime,
  financialYear?: string,
): number {
  const table = taxTableFor(financialYear);
  const brackets = table.surcharge[regime];
  if (taxableIncome <= brackets[0]!.above || tax <= 0) {
    return 0;
  }

  let index = 0;
  for (let i = 0; i < brackets.length; i++) {
    if (taxableIncome > brackets[i]!.above) index = i;
  }
  const { above, rate } = brackets[index]!;
  const previousRate = index > 0 ? brackets[index - 1]!.rate : 0;

  // Above ₹50L no Section 87A rebate applies, so slab tax at the threshold is the tax there.
  const slabs = regime === "new" ? table.newSlabs : table.oldSlabs;
  const totalAtThreshold =
    calculateProgressiveTax(above, slabs) * (1 + previousRate);
  const cap = totalAtThreshold + (taxableIncome - above);

  const total = Math.min(tax * (1 + rate), cap);
  return Math.max(0, Math.round(total - tax));
}

/**
 * Section 80CCD(2) cap on the employer's NPS contribution, as a share of basic + DA:
 * 14% under the new regime (Finance Act 2024), 10% under the old regime (private employer).
 */
export function employerNpsCapRate(regime: TaxRegime): number {
  return regime === "new" ? 0.14 : 0.1;
}

/** Employer NPS allowed under section 80CCD(2): the contribution, capped at the regime's share of basic + DA. */
function cappedEmployerNpsDeduction(
  regime: TaxRegime,
  annualBasicWage: number,
  employerNps: number,
): number {
  return Math.max(
    0,
    Math.min(
      Math.max(0, annualBasicWage) * employerNpsCapRate(regime),
      Math.max(0, employerNps),
    ),
  );
}

/** Constitutional ceiling on Professional Tax per year (Article 276(2)). */
const PROFESSIONAL_TAX_ANNUAL_LIMIT = 2500;

/**
 * Professional Tax allowed under section 16(iii): the tax actually paid, capped at Rs 2,500, in the
 * old regime only. The new regime (section 115BAC) does not allow it.
 */
export function professionalTaxDeduction(
  regime: TaxRegime,
  professionalTaxPaid: number,
): number {
  if (regime !== "old") return 0;
  return Math.round(
    Math.min(PROFESSIONAL_TAX_ANNUAL_LIMIT, Math.max(0, professionalTaxPaid)),
  );
}

export function calculateAnnualIncomeTax(params: {
  grossSalary: number;
  regime: TaxRegime;
  declarations?: Partial<TaxDeclarations> | undefined;
  annualBasicWage?: number | undefined;
  annualHra?: number | undefined;
  /**
   * Months of the year paid by this employer (12 when left out). Basic and HRA cover only these
   * months, so only their share of the year's rent counts. HRA from an earlier employer is left
   * out: its exemption belongs in the earlier employer's own figures (Form 12B).
   */
  monthsPaidHere?: number | undefined;
  employerNps?: number | undefined; // Section 80CCD(2)
  /**
   * Professional Tax paid in the year. Deducted under section 16(iii) in the old regime only
   * (capped at the constitutional limit of Rs 2,500); ignored under the new regime.
   */
  professionalTax?: number | undefined;
  /** "2026-27". Picks the tax table; the latest one when left out. */
  financialYear?: string | undefined;
}): TaxComputationResult {
  const {
    grossSalary,
    regime,
    declarations,
    annualBasicWage = grossSalary * 0.5,
    annualHra = grossSalary * 0.2,
    monthsPaidHere = 12,
    employerNps = 0,
    professionalTax = 0,
    financialYear,
  } = params;

  const table = taxTableFor(financialYear);
  const stdDeduction = table.standardDeduction[regime];
  let hraExemption = 0;
  let chapterViA = 0;

  if (regime === "old") {
    // 1. HRA Exemption (§10(13A))
    if (declarations?.annual_rent_paid) {
      hraExemption = calculateHraExemption({
        annualHra,
        annualBasic: annualBasicWage,
        annualRentPaid:
          (declarations.annual_rent_paid *
            Math.min(12, Math.max(0, monthsPaidHere))) /
          12,
        isMetro: declarations.metro_city,
      });
    }

    // 2. Chapter VI-A Deductions
    const sec80C = Math.min(
      150000,
      Math.max(0, declarations?.section_80c ?? 0),
    );
    const sec80D = Math.min(
      100000,
      Math.max(0, declarations?.section_80d ?? 0),
    );
    const sec80Ccd1b = Math.min(
      50000,
      Math.max(0, declarations?.section_80ccd_1b ?? 0),
    );
    const sec80E = Math.max(0, declarations?.section_80e ?? 0);
    const sec80G = Math.max(0, declarations?.section_80g ?? 0);
    const sec80TTA = Math.min(
      10000,
      Math.max(0, declarations?.section_80tta ?? 0),
    );
    const sec24B = Math.min(
      200000,
      Math.max(0, declarations?.section_24b ?? 0),
    );
    const other = Math.max(0, declarations?.other_exemptions ?? 0);

    chapterViA =
      sec80C +
      sec80D +
      sec80Ccd1b +
      sec80E +
      sec80G +
      sec80TTA +
      sec24B +
      other;
  }

  // Employer NPS (§80CCD(2)) is available in both regimes, capped at a share of basic + DA.
  const cappedEmployerNps = cappedEmployerNpsDeduction(
    regime,
    annualBasicWage,
    employerNps,
  );
  const ptDeduction = professionalTaxDeduction(regime, professionalTax);
  const totalDeductions =
    stdDeduction + ptDeduction + hraExemption + chapterViA + cappedEmployerNps;
  const netTaxableIncome = Math.max(
    0,
    Math.round(grossSalary - totalDeductions),
  );

  const slabs = regime === "new" ? table.newSlabs : table.oldSlabs;
  const slabTax = calculateProgressiveTax(netTaxableIncome, slabs);

  // Section 87A Rebate & Marginal Relief
  let rebate87A = 0;
  const rebateConfig = table.rebate87A[regime];
  if (netTaxableIncome <= rebateConfig.maxTaxable) {
    rebate87A = Math.min(slabTax, rebateConfig.maxRebate);
  } else if (regime === "new") {
    // Marginal relief: tax payable cannot exceed the income above the rebate limit.
    const excessIncome = netTaxableIncome - rebateConfig.maxTaxable;
    if (slabTax > excessIncome) {
      rebate87A = slabTax - excessIncome;
    }
  }

  const taxAfterRebate = Math.max(0, slabTax - rebate87A);
  const surcharge = calculateSurcharge(
    netTaxableIncome,
    taxAfterRebate,
    regime,
    financialYear,
  );
  const cess = Math.round((taxAfterRebate + surcharge) * 0.04);
  const totalAnnualTax = taxAfterRebate + surcharge + cess;

  return {
    grossSalary,
    standardDeduction: stdDeduction,
    professionalTax: ptDeduction,
    employerNpsDeduction: Math.round(cappedEmployerNps),
    hraExemption: Math.round(hraExemption),
    chapterViADeductions: Math.round(chapterViA),
    totalDeductions: Math.round(totalDeductions),
    netTaxableIncome,
    slabTax,
    rebate87A: Math.round(rebate87A),
    taxAfterRebate: Math.round(taxAfterRebate),
    surcharge,
    cess,
    totalAnnualTax,
  };
}

/**
 * Projects monthly TDS deduction using Section 192 Cumulative YTD adjustment algorithm.
 */
export function calculateProjectedMonthlyTds(params: {
  ytdGross: number;
  ytdTdsDeducted: number;
  currentMonthGross: number;
  monthsCompleted: number; // 0 for April, 1 for May, ..., 11 for March
  regime: TaxRegime;
  declarations?: Partial<TaxDeclarations> | undefined;
  basicWageMonthly?: number | undefined;
  hraMonthly?: number | undefined;
  /**
   * Basic and HRA already paid this financial year (before this month). When given, the year's
   * basic and HRA are projected like gross: paid so far + this month's x months remaining.
   * When left out, the month's figure x 12 is used (year-end callers pass the year's total / 12).
   */
  ytdBasic?: number | undefined;
  ytdHra?: number | undefined;
  /** See calculateAnnualIncomeTax. */
  monthsPaidHere?: number | undefined;
  employerNpsMonthly?: number | undefined;
  /** Professional Tax already deducted this financial year (before this month). */
  ytdPt?: number | undefined;
  /** Professional Tax deducted this month; projected over the months remaining. */
  ptMonthly?: number | undefined;
  currentDate?: string | undefined;
  cutoffDate?: string | undefined; // e.g. "02-15" or "YYYY-02-15"
  isPostCutoff?: boolean | undefined;
  /** Picks the tax table; taken from currentDate when left out. */
  financialYear?: string | undefined;
}): ProjectedTdsResult {
  const {
    ytdGross,
    ytdTdsDeducted,
    currentMonthGross,
    monthsCompleted,
    regime,
    declarations,
    basicWageMonthly,
    hraMonthly,
    ytdBasic,
    ytdHra,
    monthsPaidHere,
    employerNpsMonthly = 0,
    ytdPt = 0,
    ptMonthly = 0,
    currentDate,
    cutoffDate,
  } = params;

  let isPostCutoff = params.isPostCutoff;
  if (isPostCutoff === undefined && currentDate && cutoffDate) {
    const rawCutoff = cutoffDate.includes("-") ? cutoffDate : "02-15";
    const cutoffParts = rawCutoff.split("-");
    const cutoffMonth = parseInt(
      cutoffParts[cutoffParts.length - 2] ?? "2",
      10,
    );
    const cutoffDay = parseInt(cutoffParts[cutoffParts.length - 1] ?? "15", 10);
    const curMonth = parseInt(currentDate.slice(5, 7), 10);
    const curDay = parseInt(currentDate.slice(8, 10), 10);

    // Months are compared in tax-year order, April first. March is always past the cut-off.
    const order = (month: number) => (month + 8) % 12;
    isPostCutoff =
      curMonth === 3 ||
      order(curMonth) > order(cutoffMonth) ||
      (curMonth === cutoffMonth && curDay >= cutoffDay);
  }

  // Once HR has checked a declaration, only the approved amounts count. After the cut-off the
  // same holds for one HR never checked, so its claims drop to zero.
  const checked =
    (declarations?.verification_status ?? "pending") !== "pending";
  let effectiveDeclarations = declarations;
  if ((checked || isPostCutoff) && declarations) {
    effectiveDeclarations = {
      ...declarations,
      section_80c: Number(declarations.section_80c_verified ?? 0),
      section_80d: Number(declarations.section_80d_verified ?? 0),
      section_80ccd_1b: Number(declarations.section_80ccd_1b_verified ?? 0),
      section_80e: Number(declarations.section_80e_verified ?? 0),
      section_80g: Number(declarations.section_80g_verified ?? 0),
      section_80tta: Number(declarations.section_80tta_verified ?? 0),
      section_24b: Number(declarations.section_24b_verified ?? 0),
      annual_rent_paid: Number(declarations.annual_rent_paid_verified ?? 0),
      other_exemptions: Number(declarations.other_exemptions_verified ?? 0),
      metro_city:
        (checked ? declarations.metro_city_verified : null) ??
        declarations.metro_city ??
        false,
    };
  }

  const monthsRemaining = Math.max(1, 12 - monthsCompleted);

  const projectedAnnualGross = ytdGross + currentMonthGross * monthsRemaining;

  const basicMonthly =
    basicWageMonthly !== undefined ? basicWageMonthly : currentMonthGross * 0.5;
  const annualBasic =
    ytdBasic !== undefined
      ? ytdBasic + basicMonthly * monthsRemaining
      : basicMonthly * 12;

  const hraM = hraMonthly !== undefined ? hraMonthly : currentMonthGross * 0.2;
  const annualHra =
    ytdHra !== undefined ? ytdHra + hraM * monthsRemaining : hraM * 12;

  const annualTaxResult = calculateAnnualIncomeTax({
    grossSalary: projectedAnnualGross,
    regime,
    declarations: effectiveDeclarations,
    annualBasicWage: annualBasic,
    annualHra,
    monthsPaidHere,
    employerNps: employerNpsMonthly * 12,
    financialYear:
      params.financialYear ??
      (currentDate ? financialYearOf(currentDate) : undefined),
    // Old regime only (section 16(iii)); calculateAnnualIncomeTax ignores it under the new regime.
    professionalTax: ytdPt + ptMonthly * monthsRemaining,
  });

  const remainingTaxToDeduct = Math.max(
    0,
    annualTaxResult.totalAnnualTax - ytdTdsDeducted,
  );

  const monthlyTds =
    monthsRemaining === 1
      ? remainingTaxToDeduct
      : Math.round(remainingTaxToDeduct / monthsRemaining);

  return {
    monthlyTds,
    projectedAnnualGross,
    annualTaxResult,
    ytdGrossActual: ytdGross,
    ytdTdsDeducted,
    monthsRemaining,
    remainingTaxToDeduct,
    declarationsUsed: effectiveDeclarations,
  };
}

export type Form16EmployerDetails = {
  legalName: string;
  pan: string;
  tan: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  signatoryName: string;
  signatoryDesignation: string;
};

type Form16EmployeeDetails = {
  name: string;
  pan: string;
  employeeCode: string;
  designation?: string;
  address?: string;
  financialYear: string; // e.g. "2025-2026"
  assessmentYear: string; // e.g. "2026-2027"
  periodFrom: string;
  periodTo: string;
  regime: TaxRegime;
};

export type Form16Document = {
  partA: {
    employer: Form16EmployerDetails;
    employee: Form16EmployeeDetails;
    summaryOfTaxDeducted: {
      totalSalaryPaid: number;
      totalTaxDeducted: number;
      totalTaxDeposited: number;
    };
  };
  partB: {
    grossSalary: {
      salaryAsPerSection17_1: number;
      perquisitesSection17_2: number;
      profitsInLieuSection17_3: number;
      totalGross: number;
    };
    allowancesExemptUnderSection10: {
      hraSection10_13A: number;
      otherExemptions: number;
      totalExempt: number;
    };
    balanceAfterSection10: number;
    deductionsUnderSection16: {
      standardDeduction: number;
      entertainmentAllowance: number;
      professionalTax: number;
      totalSection16: number;
    };
    incomeChargeableUnderSalaries: number;
    deductionsUnderChapterVIA: {
      section80C: number;
      section80D: number;
      section80CCD_1B: number;
      section80CCD_2: number;
      section80E: number;
      section80G: number;
      section80TTA: number;
      totalChapterVIA: number;
    };
    /** Old regime amounts allowed outside Chapter VI-A. */
    otherDeductions: {
      homeLoanInterestSection24b: number;
      otherExemptions: number;
    };
    totalTaxableIncome: number;
    taxOnTotalIncome: number;
    rebateUnderSection87A: number;
    taxAfterRebate: number;
    surcharge: number;
    healthAndEducationCess: number;
    taxPayable: number;
    reliefUnderSection89: number;
    netTaxPayable: number;
    totalTaxDeductedAtSource: number;
  };
};

export function generateForm16Data(params: {
  employer: Form16EmployerDetails;
  employee: Form16EmployeeDetails;
  ytdGross: number;
  ytdBasic: number;
  ytdHra: number;
  ytdPt: number;
  ytdTds: number;
  /** See calculateAnnualIncomeTax. */
  monthsPaidHere?: number | undefined;
  declarations?: Partial<TaxDeclarations> | undefined;
  employerNps?: number | undefined;
}): Form16Document {
  const {
    employer,
    employee,
    ytdGross,
    ytdBasic,
    ytdHra,
    ytdPt,
    ytdTds,
    monthsPaidHere,
    declarations,
    employerNps = 0,
  } = params;

  const taxComp = calculateAnnualIncomeTax({
    financialYear: employee.financialYear,
    grossSalary: ytdGross,
    regime: employee.regime,
    declarations,
    annualBasicWage: ytdBasic,
    annualHra: ytdHra,
    monthsPaidHere,
    employerNps,
    professionalTax: ytdPt,
  });

  const sec80C =
    employee.regime === "old"
      ? Math.min(150000, declarations?.section_80c ?? 0)
      : 0;
  const sec80D =
    employee.regime === "old"
      ? Math.min(100000, declarations?.section_80d ?? 0)
      : 0;
  const sec80CCD1B =
    employee.regime === "old"
      ? Math.min(50000, declarations?.section_80ccd_1b ?? 0)
      : 0;
  const sec80CCD2 = taxComp.employerNpsDeduction;
  const sec80E =
    employee.regime === "old" ? (declarations?.section_80e ?? 0) : 0;
  const sec80G =
    employee.regime === "old" ? (declarations?.section_80g ?? 0) : 0;
  const sec80TTA =
    employee.regime === "old"
      ? Math.min(10000, declarations?.section_80tta ?? 0)
      : 0;

  const sec24B =
    employee.regime === "old"
      ? Math.min(200000, declarations?.section_24b ?? 0)
      : 0;
  const other =
    employee.regime === "old" ? (declarations?.other_exemptions ?? 0) : 0;

  const totalChapterVIA =
    sec80C + sec80D + sec80CCD1B + sec80CCD2 + sec80E + sec80G + sec80TTA;

  // Section 16(iii): Professional Tax is deductible under the old regime only.
  const ptSection16 = taxComp.professionalTax;
  const incomeChargeable = Math.max(
    0,
    ytdGross - taxComp.hraExemption - (taxComp.standardDeduction + ptSection16),
  );

  return {
    partA: {
      employer,
      employee,
      summaryOfTaxDeducted: {
        totalSalaryPaid: ytdGross,
        totalTaxDeducted: ytdTds,
        totalTaxDeposited: ytdTds,
      },
    },
    partB: {
      grossSalary: {
        salaryAsPerSection17_1: ytdGross,
        perquisitesSection17_2: 0,
        profitsInLieuSection17_3: 0,
        totalGross: ytdGross,
      },
      allowancesExemptUnderSection10: {
        hraSection10_13A: taxComp.hraExemption,
        otherExemptions: 0,
        totalExempt: taxComp.hraExemption,
      },
      balanceAfterSection10: ytdGross - taxComp.hraExemption,
      deductionsUnderSection16: {
        standardDeduction: taxComp.standardDeduction,
        entertainmentAllowance: 0,
        professionalTax: ptSection16,
        totalSection16: taxComp.standardDeduction + ptSection16,
      },
      incomeChargeableUnderSalaries: incomeChargeable,
      deductionsUnderChapterVIA: {
        section80C: sec80C,
        section80D: sec80D,
        section80CCD_1B: sec80CCD1B,
        section80CCD_2: sec80CCD2,
        section80E: sec80E,
        section80G: sec80G,
        section80TTA: sec80TTA,
        totalChapterVIA,
      },
      otherDeductions: {
        homeLoanInterestSection24b: sec24B,
        otherExemptions: other,
      },
      totalTaxableIncome: taxComp.netTaxableIncome,
      taxOnTotalIncome: taxComp.slabTax,
      rebateUnderSection87A: taxComp.rebate87A,
      taxAfterRebate: taxComp.taxAfterRebate,
      surcharge: taxComp.surcharge,
      healthAndEducationCess: taxComp.cess,
      taxPayable: taxComp.totalAnnualTax,
      reliefUnderSection89: 0,
      netTaxPayable: taxComp.totalAnnualTax,
      totalTaxDeductedAtSource: ytdTds,
    },
  };
}
