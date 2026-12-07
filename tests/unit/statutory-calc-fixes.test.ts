/**
 * Wave 2, item 4: statutory calculation fixes.
 * ESI Contribution Period, ordered capping, PT slabs without paise gaps, PT under section 16(iii),
 * employer NPS caps, no hard-coded year, employer PF wage ceiling, overtime settings in the snapshot.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_RULE,
  buildSnapshot,
  capDeductionsInOrder,
  computePayslip,
  contractualWageOn,
  esiContractualWageFor,
  esiContributionPeriodStart,
  matchPtSlab,
  salaryRuleFromRow,
  type PtSlab,
  type RuleParams,
} from "@/lib/payroll";
import { round2 } from "@/lib/fnf";
import {
  calculateAnnualIncomeTax,
  employerNpsCapRate,
  generateForm16Data,
  professionalTaxDeduction,
} from "@/lib/tax";
import {
  employerPfWage,
  generatePayrollRunSummary,
} from "@/lib/payroll-reports";

const FULL_MONTH = Array(30).fill("P");

const employer = {
  legalName: "Acme Pvt Ltd",
  pan: "ABCDE1234F",
  tan: "ABCD12345E",
  address: "1 MG Road",
  city: "Pune",
  state: "Maharashtra",
  pincode: "411001",
  signatoryName: "A Sharma",
  signatoryDesignation: "Director",
};
const employeeFor = (regime: "old" | "new") => ({
  name: "Ravi Kumar",
  pan: "VWXYZ9876A",
  employeeCode: "E1",
  financialYear: "2026-2027",
  assessmentYear: "2027-2028",
  periodFrom: "2026-04-01",
  periodTo: "2027-03-31",
  regime,
});

describe("ESI is decided per ESI Contribution Period on the contractual wage", () => {
  it("finds the period start for each half-year", () => {
    expect(esiContributionPeriodStart("2026-04-30")).toBe("2026-04-01");
    expect(esiContributionPeriodStart("2026-09-30")).toBe("2026-04-01");
    expect(esiContributionPeriodStart("2026-10-31")).toBe("2026-10-01");
    expect(esiContributionPeriodStart("2027-03-31")).toBe("2026-10-01");
    expect(esiContributionPeriodStart("2027-01-25")).toBe("2026-10-01");
  });

  it("keeps a covered employee covered when overtime lifts gross above ₹21,000", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 20000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
      isEsiEligible: true,
      esiContractualWage: 20000,
      overtimeHours: 15,
    });
    expect(slip.gross_pay).toBe(22884.62);
    // 0.75% of the full gross, overtime included, rounded up to the rupee (171.63 -> 172).
    expect(slip.deduction_esi).toBe(Math.ceil(22884.62 * 0.0075));
  });

  it("does not cover an employee whose contractual wage is above the ceiling, even if loss of pay drops gross below it", () => {
    const slip = computePayslip({
      approvedCodes: Array(20).fill("P"),
      scopedDays: 30,
      baseSalary: 25000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
      isEsiEligible: true,
      esiContractualWage: 25000,
    });
    expect(slip.gross_pay).toBeLessThan(21000);
    expect(slip.deduction_esi).toBe(0);
  });

  it("uses the wage at the period start, so a raise mid-period does not end coverage", () => {
    const history = [
      { effective_from: "2025-01-01", base_salary: 18000 },
      { effective_from: "2026-06-01", base_salary: 23000 },
    ];
    // August is in the April-September period: wage on 1 April was ₹18,000, so covered.
    const aug = esiContractualWageFor({
      periodEnd: "2026-08-31",
      joinDate: "2024-05-01",
      defaultBaseSalary: 23000,
      salaryHistory: history,
    });
    expect(aug).toBe(18000);
    const augSlip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 23000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
      esiContractualWage: aug,
    });
    expect(augSlip.deduction_esi).toBe(173); // 172.50 rounded up to the rupee

    // October starts a new period: the wage on 1 October is ₹23,000, so not covered.
    const oct = esiContractualWageFor({
      periodEnd: "2026-10-31",
      joinDate: "2024-05-01",
      defaultBaseSalary: 23000,
      salaryHistory: history,
    });
    expect(oct).toBe(23000);
    const octSlip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 23000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
      esiContractualWage: oct,
    });
    expect(octSlip.deduction_esi).toBe(0);
  });

  it("decides on the joining wage for someone who joined during the period", () => {
    const wage = esiContractualWageFor({
      periodEnd: "2026-12-31",
      joinDate: "2026-11-15",
      defaultBaseSalary: 19000,
      salaryHistory: [{ effective_from: "2026-11-15", base_salary: 19000 }],
    });
    expect(wage).toBe(19000);
    expect(
      contractualWageOn({ dateIso: "2026-01-01", defaultBaseSalary: 5000 }),
    ).toBe(5000);
  });

  it("still respects the employee's ESI opt-out flag", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 18000,
      rule: DEFAULT_RULE,
      isEsiEligible: false,
      esiContractualWage: 18000,
    });
    expect(slip.deduction_esi).toBe(0);
  });
});

describe("Deductions above gross are cut in the fixed order PF, ESI, PT, TDS, other", () => {
  it("caps component by component", () => {
    expect(
      capDeductionsInOrder(1000, {
        pf: 600,
        esi: 75,
        pt: 200,
        tds: 500,
        other: 100,
      }),
    ).toEqual({ pf: 600, esi: 75, pt: 200, tds: 125, other: 0 });
    expect(
      capDeductionsInOrder(0, { pf: 1, esi: 1, pt: 1, tds: 1, other: 1 }),
    ).toEqual({ pf: 0, esi: 0, pt: 0, tds: 0, other: 0 });
  });

  it("stores only what was deducted and never a negative net pay", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 10000,
      rule: DEFAULT_RULE,
      manualDeductions: { tds: 9800, other: 3000 },
    });
    // gross 10,000: PF 600 (12% of basic 5,000), ESI 75, PT 0 (below ₹15,000), TDS gets the rest.
    expect(slip.gross_pay).toBe(10000);
    expect(slip.deduction_pf).toBe(600);
    expect(slip.deduction_esi).toBe(75);
    expect(slip.deduction_pt).toBe(0);
    expect(slip.deduction_tds).toBe(9325);
    expect(slip.deduction_other).toBe(0);
    expect(slip.total_deductions).toBe(
      round2(
        slip.deduction_pf +
          slip.deduction_esi +
          slip.deduction_pt +
          slip.deduction_tds +
          slip.deduction_other,
      ),
    );
    expect(slip.net_pay).toBe(0);
  });

  it("leaves everything as is when the deductions fit", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 30000,
      rule: DEFAULT_RULE,
      manualDeductions: { tds: 1000, other: 500 },
    });
    expect(slip.deduction_tds).toBe(1000);
    expect(slip.deduction_other).toBe(500);
    expect(slip.net_pay).toBe(round2(30000 - slip.total_deductions));
  });
});

describe("PT slabs have no gap for paise", () => {
  const slabs: PtSlab[] = [
    { min_gross: 0, max_gross: 7500, amount: 0 },
    { min_gross: 7501, max_gross: 10000, amount: 175 },
    { min_gross: 10001, max_gross: null, amount: 200 },
  ];

  it("matches >= lower and < next lower", () => {
    expect(matchPtSlab(slabs, 7500.5)?.amount).toBe(0);
    expect(matchPtSlab(slabs, 7501)?.amount).toBe(175);
    expect(matchPtSlab(slabs, 10000.99)?.amount).toBe(175);
    expect(matchPtSlab(slabs, 10001)?.amount).toBe(200);
    // Order of the stored slabs does not matter.
    expect(matchPtSlab([...slabs].reverse(), 10000.5)?.amount).toBe(175);
  });

  it("reads the top slab's max up to the next rupee", () => {
    const bounded: PtSlab[] = [
      { min_gross: 0, max_gross: 9999, amount: 0 },
      { min_gross: 10000, max_gross: 50000, amount: 200 },
    ];
    expect(matchPtSlab(bounded, 50000.5)?.amount).toBe(200);
    expect(matchPtSlab(bounded, 50001)).toBeUndefined();
  });

  it("charges PT on a paise gross inside computePayslip", () => {
    const rule: RuleParams = { ...DEFAULT_RULE, pt_slabs: slabs };
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 10000.5,
      rule,
      fullPeriod: true,
    });
    expect(slip.gross_pay).toBe(10000.5);
    expect(slip.deduction_pt).toBe(175);
  });
});

describe("PT under section 16(iii)", () => {
  it("reduces taxable income under the old regime only, capped at ₹2,500", () => {
    const base = {
      grossSalary: 1500000,
      annualBasicWage: 750000,
      annualHra: 0,
    };
    const oldNoPt = calculateAnnualIncomeTax({ ...base, regime: "old" });
    const oldPt = calculateAnnualIncomeTax({
      ...base,
      regime: "old",
      professionalTax: 2400,
    });
    expect(oldNoPt.netTaxableIncome - oldPt.netTaxableIncome).toBe(2400);
    expect(oldPt.professionalTax).toBe(2400);

    const newNoPt = calculateAnnualIncomeTax({ ...base, regime: "new" });
    const newPt = calculateAnnualIncomeTax({
      ...base,
      regime: "new",
      professionalTax: 2400,
    });
    expect(newPt.netTaxableIncome).toBe(newNoPt.netTaxableIncome);
    expect(newPt.professionalTax).toBe(0);

    expect(professionalTaxDeduction("old", 3000)).toBe(2500);
    expect(professionalTaxDeduction("new", 2400)).toBe(0);
  });

  it("lowers the old-regime TDS projection when year-to-date PT is known", () => {
    const common = {
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 125000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
    };
    const withPt = computePayslip({
      ...common,
      taxProfile: {
        regime: "old",
        ytdGross: 0,
        ytdTdsDeducted: 0,
        monthsCompleted: 0,
        ytdPt: 0,
      },
    });
    expect(withPt.deduction_pt).toBe(200);
    const expected = calculateAnnualIncomeTax({
      grossSalary: 125000 * 12,
      regime: "old",
      annualBasicWage: withPt.basic_wage * 12,
      annualHra: withPt.hra * 12,
      professionalTax: 200 * 12,
    }).totalAnnualTax;
    expect(withPt.deduction_tds).toBe(Math.round(expected / 12));

    const newRegime = computePayslip({
      ...common,
      taxProfile: {
        regime: "new",
        ytdGross: 0,
        ytdTdsDeducted: 0,
        monthsCompleted: 0,
        ytdPt: 0,
      },
    });
    expect(newRegime.deduction_tds).toBe(8125);
  });

  it("shows PT in Form 16 and deducts it under the old regime, not under the new", () => {
    const params = {
      employer,
      ytdGross: 1500000,
      ytdBasic: 750000,
      ytdHra: 0,
      ytdPt: 2500,
      ytdTds: 0,
    };
    const oldForm = generateForm16Data({
      ...params,
      employee: employeeFor("old"),
    });
    expect(oldForm.partB.deductionsUnderSection16.professionalTax).toBe(2500);
    expect(oldForm.partB.deductionsUnderSection16.totalSection16).toBe(
      50000 + 2500,
    );
    expect(oldForm.partB.incomeChargeableUnderSalaries).toBe(
      1500000 - 50000 - 2500,
    );
    expect(oldForm.partB.totalTaxableIncome).toBe(1500000 - 50000 - 2500);

    const newForm = generateForm16Data({
      ...params,
      employee: employeeFor("new"),
    });
    expect(newForm.partB.deductionsUnderSection16.professionalTax).toBe(0);
    expect(newForm.partB.incomeChargeableUnderSalaries).toBe(1500000 - 75000);
    expect(newForm.partB.totalTaxableIncome).toBe(1500000 - 75000);
  });
});

describe("Employer NPS under section 80CCD(2)", () => {
  it("is capped at 10% of basic + DA under the old regime and 14% under the new", () => {
    expect(employerNpsCapRate("old")).toBe(0.1);
    expect(employerNpsCapRate("new")).toBe(0.14);
    const base = {
      grossSalary: 1500000,
      annualBasicWage: 600000,
      annualHra: 0,
      employerNps: 100000,
    };
    expect(
      calculateAnnualIncomeTax({ ...base, regime: "old" }).employerNpsDeduction,
    ).toBe(60000);
    expect(
      calculateAnnualIncomeTax({ ...base, regime: "new" }).employerNpsDeduction,
    ).toBe(84000);
  });

  it("uses the same cap in Form 16", () => {
    const params = {
      employer,
      ytdGross: 1500000,
      ytdBasic: 600000,
      ytdHra: 0,
      ytdPt: 0,
      ytdTds: 0,
      employerNps: 100000,
    };
    expect(
      generateForm16Data({ ...params, employee: employeeFor("old") }).partB
        .deductionsUnderChapterVIA.section80CCD_2,
    ).toBe(60000);
    expect(
      generateForm16Data({ ...params, employee: employeeFor("new") }).partB
        .deductionsUnderChapterVIA.section80CCD_2,
    ).toBe(84000);
  });
});

describe("No hard-coded year", () => {
  it("has no year literal in the payroll maths", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../src/lib/payroll.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/`20\d\d-\$\{/);
  });

  it("dates the TDS projection from the run's own year", () => {
    const run = (periodYear: number | undefined) =>
      computePayslip({
        approvedCodes: FULL_MONTH,
        scopedDays: 30,
        baseSalary: 125000,
        rule: DEFAULT_RULE,
        fullPeriod: true,
        periodMonth: 3,
        ...(periodYear ? { periodYear } : {}),
        taxProfile: {
          regime: "old",
          ytdGross: 125000 * 11,
          // Most of the year's tax is already deducted, so March's TDS fits inside the month's pay.
          ytdTdsDeducted: 200000,
          monthsCompleted: 11,
          cutoffDate: "02-15",
          declarations: { section_80c: 150000, section_80c_verified: 0 },
        },
      }).deduction_tds;
    // March is after the proof cutoff in any year, so unproven 80C drops out: more TDS.
    expect(run(2027)).toBe(run(2031));
    expect(run(2027)).toBeGreaterThan(run(undefined));
  });
});

describe("Employer PF in cost to company follows the PF wage ceiling", () => {
  const slip = (basic: number, pf: number, extra: object = {}) => ({
    gross_pay: basic * 2,
    basic_wage: basic,
    hra: 0,
    net_pay: 0,
    deduction_pf: pf,
    deduction_esi: 0,
    deduction_pt: 0,
    deduction_tds: 0,
    deduction_other: 0,
    ...extra,
  });

  it("works the employer share out on the same wage as the deduction", () => {
    const summary = generatePayrollRunSummary({
      payrollRunId: "r1",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      status: "finalized",
      payslips: [slip(50000, 1800)],
    });
    expect(summary.totalEmployerPf).toBe(1800);
    expect(summary.totalCostToCompany).toBe(100000 + 1800);
  });

  it("applies an explicit ceiling, and the full basic for uncapped PF", () => {
    const capped = generatePayrollRunSummary({
      payrollRunId: "r1",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      status: "finalized",
      pfWageCeiling: 15000,
      payslips: [slip(50000, 6000), slip(50000, 6000, { pf_capped: false })],
    });
    expect(capped.totalEmployerPf).toBe(1800 + 6000);
    expect(
      employerPfWage({ basic: 10000, pf: 1200, pfWageCeiling: 15000 }),
    ).toBe(10000);
    expect(employerPfWage({ basic: 10000, pf: 1200, pfWageCeiling: 0 })).toBe(
      10000,
    );
  });
});

describe("Overtime and night-shift settings are copied into the run snapshot", () => {
  it("maps every saved setting, and inherits the ones left empty", () => {
    const org = salaryRuleFromRow({
      id: "o",
      team_id: null,
      ot_daily_threshold_hours: "8",
      ot_weekly_threshold_hours: "45",
      ot_multiplier: "1.5",
      night_shift_start: "21:00:00",
      night_shift_end: "05:00:00",
      night_premium_multiplier: "1.4",
      rounding_rule: "half_up",
      rounding_threshold_minutes: 30,
      pf_wage_ceiling: "15000",
    });
    const team = salaryRuleFromRow({
      id: "t",
      team_id: "team-1",
      ot_multiplier: 3,
      night_shift_start: null,
    });
    const snapshot = buildSnapshot([org, team]);
    expect(snapshot.org.ot_daily_threshold_hours).toBe(8);
    expect(snapshot.org.ot_weekly_threshold_hours).toBe(45);
    expect(snapshot.org.ot_multiplier).toBe(1.5);
    expect(snapshot.org.night_shift_start).toBe("21:00:00");
    expect(snapshot.org.night_shift_end).toBe("05:00:00");
    expect(snapshot.org.night_premium_multiplier).toBe(1.4);
    expect(snapshot.org.rounding_rule).toBe("half_up");
    expect(snapshot.org.rounding_threshold_minutes).toBe(30);
    expect(snapshot.teams["team-1"]!.ot_multiplier).toBe(3);
    expect(snapshot.teams["team-1"]!.night_shift_start).toBe("21:00:00");
  });

  it("is what the run creation uses", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../src/lib/payroll.server.ts"),
      "utf8",
    );
    expect(source).toContain("salaryRuleFromRow(r)");
  });
});
