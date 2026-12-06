/**
 * Form 16 matches the TDS actually deducted.
 *
 * The year is run month by month through the TDS engine (calculateProjectedMonthlyTds, as
 * computePayslip calls it), then Form 16 is built from those payslips. Form 16 must use the same
 * verified-amount rule after the proof cutoff, so "balance tax" is right in both directions.
 */
import { describe, expect, it } from "bun:test";
import { buildForm16, form16Lines, type Form16Input } from "@/lib/form16";
import { publishedPayslipsForYear } from "@/lib/form16.server";
import {
  calculateAnnualIncomeTax,
  calculateProjectedMonthlyTds,
  type TaxDeclarations,
  type TaxRegime,
} from "@/lib/tax";
import { fiscalMonthIndex, sumYtd } from "@/lib/tax-declarations";
import {
  separationTaxableIncome,
  withPreviousEmployerIncome,
} from "@/lib/tax-payroll.server";
import {
  buildForm24QWorkingPaper,
  form24QWorkingPaperCsv,
} from "@/lib/payroll-reports.functions";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MONTH_ENDS = [
  "2026-04-30",
  "2026-05-31",
  "2026-06-30",
  "2026-07-31",
  "2026-08-31",
  "2026-09-30",
  "2026-10-31",
  "2026-11-30",
  "2026-12-31",
  "2027-01-31",
  "2027-02-28",
  "2027-03-31",
];

const employer = {
  legalName: "Acme",
  pan: "ABCDE1234F",
  tan: "ABCD12345E",
  address: "1 Road",
  city: "Pune",
  state: "MH",
  pincode: "411001",
  signatoryName: "A",
  signatoryDesignation: "Director",
};

const GROSS = 150000;
const BASIC = 75000;
const HRA = 30000;
const PT = 200;

/** Declared 1.5 lakh under 80C and rent, but HR verified nothing. */
const UNPROVEN: Partial<TaxDeclarations> = {
  regime: "old",
  section_80c: 150000,
  section_80d: 25000,
  annual_rent_paid: 240000,
  metro_city: true,
  section_80c_verified: 0,
  section_80d_verified: 0,
  annual_rent_paid_verified: 0,
};

/** Same declaration, fully verified. */
const PROVEN: Partial<TaxDeclarations> = {
  ...UNPROVEN,
  section_80c_verified: 150000,
  section_80d_verified: 25000,
  annual_rent_paid_verified: 240000,
};

type Slip = {
  period_end: string;
  gross_pay: number;
  basic_wage: number;
  hra: number;
  deduction_pf: number;
  deduction_esi: number;
  deduction_pt: number;
  deduction_tds: number;
};

/** Runs the year through the TDS engine, the way payroll does. */
function runYear(params: {
  regime: TaxRegime;
  declarations: Partial<TaxDeclarations> | undefined;
  months?: number;
  /** One-time credit paid in a month (index into MONTH_ENDS), taxable salary. */
  oneTime?: { month: number; amount: number };
  previous?: { previousGross: number; previousTds: number };
  /** HR flat monthly TDS instead of the engine. */
  flatTds?: number;
}): Slip[] {
  const slips: Slip[] = [];
  const months = params.months ?? 12;
  for (let m = 0; m < months; m++) {
    const ytd = withPreviousEmployerIncome(sumYtd(slips), params.previous);
    const credit = params.oneTime?.month === m ? params.oneTime.amount : 0;
    const projected = calculateProjectedMonthlyTds({
      ytdGross: ytd.gross + credit,
      ytdTdsDeducted: ytd.tds,
      currentMonthGross: GROSS,
      monthsCompleted: fiscalMonthIndex(MONTH_ENDS[m]!),
      regime: params.regime,
      declarations: params.declarations,
      basicWageMonthly: BASIC,
      hraMonthly: HRA,
      ytdPt: ytd.pt,
      ptMonthly: PT,
      currentDate: MONTH_ENDS[m]!,
      cutoffDate: "02-15",
    });
    slips.push({
      period_end: MONTH_ENDS[m]!,
      // The Form 16 loader adds the month's One-Time Earnings credits to gross_pay.
      gross_pay: GROSS + credit,
      basic_wage: BASIC,
      hra: HRA,
      deduction_pf: 1800,
      deduction_esi: 0,
      deduction_pt: PT,
      deduction_tds: params.flatTds ?? projected.monthlyTds,
    });
  }
  return slips;
}

function input(over: Partial<Form16Input> & { payslips: Slip[] }): Form16Input {
  return {
    financialYear: "2026-27",
    employer,
    employee: { name: "Asha", pan: "VWXYZ9876A", employeeCode: "E1" },
    regime: "old",
    declared: true,
    declarations: UNPROVEN,
    cutoffDate: "02-15",
    ...over,
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("Form 16 uses the TDS engine's verified-amount rule", () => {
  it("full year, unproven declarations: tax is on verified amounts and the engine's true-up leaves no balance", () => {
    const slips = runYear({ regime: "old", declarations: UNPROVEN });
    const result = buildForm16(input({ payslips: slips }));

    const verifiedOnly = calculateAnnualIncomeTax({
      grossSalary: GROSS * 12,
      regime: "old",
      declarations: {},
      annualBasicWage: BASIC * 12,
      annualHra: HRA * 12,
      professionalTax: PT * 12,
    });
    const asDeclared = calculateAnnualIncomeTax({
      grossSalary: GROSS * 12,
      regime: "old",
      declarations: UNPROVEN,
      annualBasicWage: BASIC * 12,
      annualHra: HRA * 12,
      professionalTax: PT * 12,
    });
    expect(verifiedOnly.totalAnnualTax).toBeGreaterThan(
      asDeclared.totalAnnualTax,
    );

    expect(result.document.partB.netTaxPayable).toBe(
      verifiedOnly.totalAnnualTax,
    );
    expect(result.document.partB.totalTaxDeductedAtSource).toBe(
      sum(slips.map((s) => s.deduction_tds)),
    );
    expect(result.balanceTax).toBe(0);
    expect(result.verifiedAmountsOnly).toBe(true);
    expect(result.chapterViaTotalOnly).toBe(true);
    expect(result.document.partB.deductionsUnderChapterVIA.section80C).toBe(0);
    expect(
      result.document.partB.allowancesExemptUnderSection10.hraSection10_13A,
    ).toBe(0);

    const text = form16Lines(input({ payslips: slips }), result, PT * 12)
      .map((l) => (l.kind === "text" ? l.text : ""))
      .join("\n");
    expect(text).toContain("only the amounts HR verified");
    expect(text).toContain("Chapter VI-A allowed (verified)");
  });

  it("tax due: TDS deducted on unproven declarations is less than the tax, so balance is payable", () => {
    // HR flat TDS that ignored the proof check.
    const slips = runYear({
      regime: "old",
      declarations: UNPROVEN,
      flatTds: 15000,
    });
    const result = buildForm16(input({ payslips: slips }));
    const deducted = 15000 * 12;
    expect(result.balanceTax).toBe(
      result.document.partB.netTaxPayable - deducted,
    );
    expect(result.balanceTax).toBeGreaterThan(0);
    const text = form16Lines(input({ payslips: slips }), result, PT * 12)
      .map((l) => (l.kind === "text" ? l.text : ""))
      .join("\n");
    expect(text).toContain("Balance tax payable");
  });

  it("refund due: more was deducted than the tax, so the balance is negative", () => {
    const slips = runYear({
      regime: "old",
      declarations: PROVEN,
      flatTds: 40000,
    });
    const result = buildForm16(
      input({ payslips: slips, declarations: PROVEN }),
    );
    expect(result.balanceTax).toBe(
      result.document.partB.netTaxPayable - 40000 * 12,
    );
    expect(result.balanceTax).toBeLessThan(0);
    const text = form16Lines(
      input({ payslips: slips, declarations: PROVEN }),
      result,
      PT * 12,
    )
      .map((l) => (l.kind === "text" ? l.text : ""))
      .join("\n");
    expect(text).toContain("Tax deducted in excess");
  });

  it("verified equals declared: per-section rows stay and the engine closes the year at zero", () => {
    const slips = runYear({ regime: "old", declarations: PROVEN });
    const result = buildForm16(
      input({ payslips: slips, declarations: PROVEN }),
    );
    expect(result.chapterViaTotalOnly).toBe(false);
    expect(result.verifiedAmountsOnly).toBe(false);
    expect(result.document.partB.deductionsUnderChapterVIA.section80C).toBe(
      150000,
    );
    expect(result.balanceTax).toBe(0);
  });

  it("before the cutoff (provisional) the declared amounts count, as they did for the TDS", () => {
    const slips = runYear({ regime: "old", declarations: UNPROVEN, months: 9 });
    const result = buildForm16(input({ payslips: slips }));
    expect(result.provisional).toBe(true);
    expect(result.verifiedAmountsOnly).toBe(false);
    const declared = calculateAnnualIncomeTax({
      grossSalary: GROSS * 9,
      regime: "old",
      declarations: UNPROVEN,
      annualBasicWage: BASIC * 9,
      annualHra: HRA * 9,
      professionalTax: PT * 9,
    });
    expect(result.document.partB.netTaxPayable).toBe(declared.totalAnnualTax);
    expect(result.document.partB.deductionsUnderChapterVIA.section80C).toBe(
      150000,
    );
  });

  it("uses the company's own cutoff date", () => {
    // Cutoff 1 Jan: a payslip ending 31 Jan is past it.
    const slips = runYear({
      regime: "old",
      declarations: UNPROVEN,
      months: 10,
    });
    const late = buildForm16(input({ payslips: slips, cutoffDate: "03-31" }));
    const early = buildForm16(input({ payslips: slips, cutoffDate: "01-01" }));
    expect(late.verifiedAmountsOnly).toBe(false);
    expect(early.verifiedAmountsOnly).toBe(true);
    expect(early.document.partB.netTaxPayable).toBeGreaterThan(
      late.document.partB.netTaxPayable,
    );
  });
});

describe("Form 16 salary includes One-Time Earnings", () => {
  it("counts the credit in gross and the month row, and balances with the engine", () => {
    const slips = runYear({
      regime: "new",
      declarations: { regime: "new" },
      oneTime: { month: 5, amount: 100000 },
    });
    const result = buildForm16(
      input({
        payslips: slips,
        regime: "new",
        declarations: { regime: "new" },
      }),
    );
    expect(result.document.partB.grossSalary.totalGross).toBe(
      GROSS * 12 + 100000,
    );
    expect(result.months[5]!.gross).toBe(GROSS + 100000);
    expect(result.balanceTax).toBe(0);
  });

  describe("settlement income on separation payslips (bug 5)", () => {
    const runs = [
      { id: "r1", status: "published", period_end: "2026-04-30" },
      { id: "rd", status: "draft", period_end: "2026-10-31" },
    ];
    const employees = [{ id: "e1", team_id: null, base_salary: 60000 }];
    // Monthly basic 30,000 (50%), so encashment is exempt up to 3,00,000 (10 months).
    function separation(over: Record<string, unknown> = {}) {
      return {
        ...slip("", "e1", "2026-09-30"),
        id: "sep1",
        payroll_run_id: null,
        disbursement_channel: "off_cycle_settlement",
        gross_pay: 20000,
        deduction_tds: 30000,
        base_salary: 60000,
        leave_encashment: 350000,
        gratuity: 100000,
        fnf_settlement_id: "s1",
        ...over,
      };
    }

    it("counts an off-cycle slip with no run, with only the taxable lump sums", async () => {
      const db = fakeDb({
        payroll_runs: runs,
        payslips: [slip("r1", "e1", "2026-04-30"), separation()],
        fnf_settlements: [{ id: "s1", gratuity_years: 6, exit_cause: null }],
        fnf_settings: [{ id: 1, gratuity_min_years: 5 }],
        employees,
      });
      const got = await publishedPayslipsForYear(db, "e1", "2026-27");
      // 20,000 wages + 50,000 taxable encashment; gratuity under the Act is exempt.
      expect(got.map((p) => Number(p.gross_pay))).toEqual([50000, 70000]);
      expect(got.map((p) => Number(p.deduction_tds))).toEqual([1000, 30000]);
      expect(got[1]).not.toHaveProperty("payroll_run_id");
    });

    it("gratuity paid only on a waiver is fully taxable", async () => {
      const db = fakeDb({
        payroll_runs: runs,
        payslips: [separation()],
        fnf_settlements: [{ id: "s1", gratuity_years: 3, exit_cause: null }],
        fnf_settings: [{ id: 1, gratuity_min_years: 5 }],
        employees,
      });
      const got = await publishedPayslipsForYear(db, "e1", "2026-27");
      expect(got.map((p) => Number(p.gross_pay))).toEqual([170000]);
    });

    it("leaves a slip tied to a draft run for that run, and merges a same-month slip", async () => {
      const draftTied = await publishedPayslipsForYear(
        fakeDb({
          payroll_runs: runs,
          payslips: [separation({ payroll_run_id: "rd" })],
          employees,
        }),
        "e1",
        "2026-27",
      );
      expect(draftTied).toEqual([]);

      const merged = await publishedPayslipsForYear(
        fakeDb({
          payroll_runs: runs,
          payslips: [
            slip("r1", "e1", "2026-04-30"),
            separation({
              period_end: "2026-04-30",
              gross_pay: 0,
              deduction_tds: 500,
              leave_encashment: 0,
              gratuity: 0,
            }),
          ],
          employees,
        }),
        "e1",
        "2026-27",
      );
      expect(merged).toHaveLength(1);
      expect(Number(merged[0]!.deduction_tds)).toBe(1500);
    });

    it("before 0127 (no lump-sum columns) the slip is counted at its wages", async () => {
      const old: Record<string, unknown> = separation();
      delete old.leave_encashment;
      delete old.gratuity;
      delete old.fnf_settlement_id;
      const got = await publishedPayslipsForYear(
        fakeDb({ payroll_runs: runs, payslips: [old], employees }),
        "e1",
        "2026-27",
      );
      expect(got.map((p) => Number(p.gross_pay))).toEqual([20000]);
    });

    it("uses the settlement's own exemption rule", () => {
      expect(
        separationTaxableIncome({
          leaveEncashment: 350000,
          gratuity: 100000,
          monthlyBasic: 30000,
          gratuityUnderAct: true,
        }),
      ).toBe(50000);
      expect(
        separationTaxableIncome({
          leaveEncashment: 0,
          gratuity: 2500000,
          monthlyBasic: 30000,
          gratuityUnderAct: true,
        }),
      ).toBe(500000);
    });

    it("24Q adds the taxable lump sums to gross salary in their own column", () => {
      const rows = buildForm24QWorkingPaper({
        payslips: [
          {
            id: "sep1",
            employee_id: "e1",
            employee_name: "Asha",
            gross_pay: 20000,
            deduction_tds: 30000,
            deduction_pf: 0,
            deduction_pt: 0,
            pan: "VWXYZ9876A",
          },
        ],
        employees: new Map(),
        regimeByEmployee: new Map(),
        oneTimeCreditsByEmployee: new Map(),
        settlementTaxableByEmployee: new Map([["e1", 50000]]),
        previousByEmployee: new Map(),
      });
      expect(rows[0]!.settlementTaxable).toBe(50000);
      expect(rows[0]!.grossSalary).toBe(70000);
      const csv = form24QWorkingPaperCsv("2026-27", "Q2", "2026-09", rows);
      expect(csv).toContain("Taxable Leave Encashment and Gratuity (INR)");
      expect(csv).toContain("20000.00,0.00,50000.00,70000.00");
    });

    it("all three readers include settlement income", () => {
      const read = (p: string) =>
        readFileSync(join(import.meta.dir, "../..", p), "utf8");
      expect(read("src/lib/tax-payroll.server.ts")).toContain(
        "await withSeparationIncome(",
      );
      expect(read("src/lib/form16.server.ts")).toContain(
        "await withSeparationIncome(",
      );
      expect(read("src/lib/payroll-reports.functions.ts")).toContain(
        "separationTaxableBySlip(",
      );
    });
  });

  it("the loader adds taxable claims paid by each run once; before 0136 nothing changes (bug 8)", async () => {
    const runs = [
      { id: "r1", status: "published", period_end: "2026-04-30" },
      { id: "r2", status: "published", period_end: "2026-05-31" },
    ];
    const payslips = [
      slip("r1", "e1", "2026-04-30"),
      slip("r2", "e1", "2026-05-31"),
    ];
    const claims = [
      {
        id: "c1",
        payroll_run_id: "r1",
        employee_id: "e1",
        amount: 2000,
        taxable: true,
        status: "paid",
      },
      {
        id: "c2",
        payroll_run_id: "r1",
        employee_id: "e1",
        amount: 700,
        taxable: false,
        status: "paid",
      },
      {
        id: "c3",
        payroll_run_id: "r2",
        employee_id: "e2",
        amount: 900,
        taxable: true,
        status: "paid",
      },
      {
        id: "c4",
        payroll_run_id: "r2",
        employee_id: "e1",
        amount: 300,
        taxable: true,
        status: "approved",
      },
    ];
    const withClaims = await publishedPayslipsForYear(
      fakeDb({ payroll_runs: runs, payslips, reimbursement_claims: claims }),
      "e1",
      "2026-27",
    );
    expect(withClaims.map((p) => Number(p.gross_pay))).toEqual([52000, 50000]);

    const before0136 = await publishedPayslipsForYear(
      fakeDb(
        { payroll_runs: runs, payslips, reimbursement_claims: claims },
        {
          reimbursement_claims: {
            code: "42703",
            message: "column reimbursement_claims.taxable does not exist",
          },
        },
      ),
      "e1",
      "2026-27",
    );
    expect(before0136.map((p) => Number(p.gross_pay))).toEqual([50000, 50000]);
  });

  it("the loader adds credits (not recoveries) to gross_pay; no table means no change", async () => {
    const runs = [
      { id: "r1", status: "published", period_end: "2026-04-30" },
      { id: "r2", status: "published", period_end: "2026-05-31" },
    ];
    const payslips = [
      slip("r1", "e1", "2026-04-30"),
      slip("r2", "e1", "2026-05-31"),
    ];
    const lines = [
      line("r1", "e1", "credit", 5000),
      line("r1", "e1", "deduction", 3000),
      line("r1", "e2", "credit", 9999),
      line("r2", "e1", "credit", 1234.5),
    ];
    const withLines = await publishedPayslipsForYear(
      fakeDb({ payroll_runs: runs, payslips, payroll_one_time_lines: lines }),
      "e1",
      "2026-27",
    );
    expect(withLines.map((p) => Number(p.gross_pay))).toEqual([55000, 51234.5]);
    expect(withLines[0]).not.toHaveProperty("payroll_run_id");

    const before0122 = await publishedPayslipsForYear(
      fakeDb(
        { payroll_runs: runs, payslips },
        { payroll_one_time_lines: { code: "42P01", message: "missing" } },
      ),
      "e1",
      "2026-27",
    );
    expect(before0122.map((p) => Number(p.gross_pay))).toEqual([50000, 50000]);
  });

  it("pages past Supabase's 1,000-row limit so no one-time line is missed", async () => {
    const { supabaseOneTimeLineStore } =
      await import("@/lib/payroll-lines.server");
    const many = Array.from({ length: 2345 }, (_, i) => ({
      ...line("r1", `e${i}`, "credit", 1),
      id: `l${String(i).padStart(5, "0")}`,
    }));
    const store = supabaseOneTimeLineStore(
      fakeDb({ payroll_one_time_lines: many }),
    );
    expect(await store.listForRuns(["r1"])).toHaveLength(2345);
  });
});

describe("Form 16 shows previous employer income separately", () => {
  const previous = { previousGross: 600000, previousTds: 45000 };

  it("adds Form 12B gross and TDS to the totals, keeps Part A and months as this employer only", () => {
    const slips = runYear({
      regime: "new",
      declarations: { regime: "new" },
      previous,
    });
    const result = buildForm16(
      input({
        payslips: slips,
        regime: "new",
        declarations: { regime: "new" },
        previousEmployer: { ...previous, employerName: "Old Co" },
      }),
    );
    const ownTds = sum(slips.map((s) => s.deduction_tds));
    expect(result.previousEmployer).toEqual({
      gross: 600000,
      tds: 45000,
      employerName: "Old Co",
    });
    expect(result.ownSalary).toBe(GROSS * 12);
    expect(result.ownTds).toBe(ownTds);
    expect(result.document.partB.grossSalary.totalGross).toBe(
      GROSS * 12 + 600000,
    );
    expect(result.document.partB.totalTaxDeductedAtSource).toBe(ownTds + 45000);
    expect(result.document.partA.summaryOfTaxDeducted.totalSalaryPaid).toBe(
      GROSS * 12,
    );
    expect(result.document.partA.summaryOfTaxDeducted.totalTaxDeducted).toBe(
      ownTds,
    );
    expect(result.balanceTax).toBe(0);

    const text = form16Lines(input({ payslips: slips }), result, 0)
      .map((l) => (l.kind === "text" ? l.text : ""))
      .join("\n");
    expect(text).toContain("Salary from previous employer (12B)");
    expect(text).toContain("TDS by previous employer (12B)");
  });

  it("no previous employer means no extra lines", () => {
    const slips = runYear({ regime: "new", declarations: { regime: "new" } });
    const result = buildForm16(
      input({
        payslips: slips,
        regime: "new",
        declarations: { regime: "new" },
      }),
    );
    expect(result.previousEmployer).toBeNull();
    const text = form16Lines(input({ payslips: slips }), result, 0)
      .map((l) => (l.kind === "text" ? l.text : ""))
      .join("\n");
    expect(text).not.toContain("previous employer");
  });
});

describe("Professional Tax under section 16(iii)", () => {
  it("old regime deducts it, new regime shows 0 and notes it for information", () => {
    const oldSlips = runYear({ regime: "old", declarations: PROVEN });
    const oldResult = buildForm16(
      input({ payslips: oldSlips, declarations: PROVEN }),
    );
    expect(
      oldResult.document.partB.deductionsUnderSection16.professionalTax,
    ).toBe(PT * 12);

    const newSlips = runYear({
      regime: "new",
      declarations: { regime: "new" },
    });
    const newInput = input({
      payslips: newSlips,
      regime: "new",
      declarations: { regime: "new" },
    });
    const newResult = buildForm16(newInput);
    expect(
      newResult.document.partB.deductionsUnderSection16.professionalTax,
    ).toBe(0);
    const text = form16Lines(newInput, newResult, PT * 12)
      .map((l) => (l.kind === "text" ? l.text : ""))
      .join("\n");
    expect(text).toContain("not deductible under the new regime");
  });
});

describe("Employer NPS reaches Form 16 (section 80CCD(2))", () => {
  it("defaults to none, and a year's employer NPS is deducted when given", () => {
    const newSlips = runYear({
      regime: "new",
      declarations: { regime: "new" },
    });
    const base = {
      payslips: newSlips,
      regime: "new" as const,
      declarations: { regime: "new" as const },
    };
    const none = buildForm16(input(base));
    expect(none.document.partB.deductionsUnderChapterVIA.section80CCD_2).toBe(
      0,
    );
    const withNps = buildForm16(input({ ...base, employerNpsForYear: 60000 }));
    expect(
      withNps.document.partB.deductionsUnderChapterVIA.section80CCD_2,
    ).toBe(60000);
    expect(withNps.document.partB.netTaxPayable).toBeLessThan(
      none.document.partB.netTaxPayable,
    );
  });
});

/* ------------------------------------------------------------- fake database */

function slip(runId: string, employeeId: string, periodEnd: string) {
  return {
    payroll_run_id: runId,
    employee_id: employeeId,
    period_end: periodEnd,
    gross_pay: 50000,
    basic_wage: 25000,
    hra: 10000,
    deduction_pf: 1800,
    deduction_esi: 0,
    deduction_pt: 200,
    deduction_tds: 1000,
  };
}

function line(
  runId: string,
  employeeId: string,
  direction: "credit" | "deduction",
  amount: number,
) {
  return {
    id: `${runId}-${employeeId}-${direction}-${amount}`,
    employee_id: employeeId,
    kind: "bonus",
    direction,
    amount,
    reason: "test",
    payroll_run_id: runId,
  };
}

/** The chainable part of the fake query builder. Each step returns the builder; awaiting it resolves the rows. */
interface FakeBuilder {
  select(): FakeBuilder;
  order(): FakeBuilder;
  range(from: number, to: number): FakeBuilder;
  eq(col: string, v: unknown): FakeBuilder;
  in(col: string, vs: unknown[]): FakeBuilder;
  gte(col: string, v: string): FakeBuilder;
  lte(col: string, v: string): FakeBuilder;
  then(resolve: (v: unknown) => void): void;
}

/** Just enough of the Supabase query builder for the loader. */
function fakeDb(
  tables: Record<string, Record<string, unknown>[]>,
  errors: Record<string, unknown> = {},
) {
  return {
    from(table: string) {
      const filters: ((row: Record<string, unknown>) => boolean)[] = [];
      let window: [number, number] | null = null;
      const builder: FakeBuilder = {
        select: () => builder,
        order: () => builder,
        range: (from: number, to: number) => {
          window = [from, to];
          return builder;
        },
        eq: (col: string, v: unknown) => {
          filters.push((r) => r[col] === v);
          return builder;
        },
        in: (col: string, vs: unknown[]) => {
          filters.push((r) => vs.includes(r[col]));
          return builder;
        },
        gte: (col: string, v: string) => {
          filters.push((r) => String(r[col]) >= v);
          return builder;
        },
        lte: (col: string, v: string) => {
          filters.push((r) => String(r[col]) <= v);
          return builder;
        },
        then(resolve: (v: unknown) => void) {
          if (errors[table]) resolve({ data: null, error: errors[table] });
          else {
            const rows = (tables[table] ?? [])
              .filter((r) => filters.every((f) => f(r)))
              .map((r) => ({ ...r }));
            resolve({
              data: window ? rows.slice(window[0], window[1] + 1) : rows,
              error: null,
            });
          }
        },
      };
      return builder;
    },
  };
}
