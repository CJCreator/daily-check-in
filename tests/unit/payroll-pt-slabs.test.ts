import { describe, expect, it } from "bun:test";
import {
  computePayslip,
  DEFAULT_RULE,
  type PtSlab,
  type RuleParams,
} from "@/lib/payroll";
import { validateSalaryRulePayload } from "@/lib/salary-rules.functions";
import {
  generatePtReturnCsv,
  type PtReturnRecord,
} from "@/lib/payroll-reports";

describe("Professional Tax (PT) Parameterized Slabs, Surcharges & Demographic Exemptions", () => {
  // Typical Maharashtra PT slabs:
  // Gross <= 7,500: ₹0
  // Gross 7,501 - 10,000: ₹175
  // Gross > 10,000: ₹200 (₹300 in Feb, females <= ₹25,000 exempt)
  const maharashtraSlabs: PtSlab[] = [
    { min_gross: 0, max_gross: 7500, amount: 0 },
    {
      min_gross: 7501,
      max_gross: 10000,
      amount: 175,
      gender_exemption: { gender: "female", max_gross: 25000 },
    },
    {
      min_gross: 10001,
      max_gross: null,
      amount: 200,
      month_override: { month: 2, amount: 300 },
      gender_exemption: { gender: "female", max_gross: 25000 },
    },
  ];

  const ruleWithSlabs: RuleParams = {
    ...DEFAULT_RULE,
    pt_slabs: maharashtraSlabs,
  };

  describe("Standard Gross Wage Slabs", () => {
    it("deducts ₹0 for gross wages in the 0-7,500 bracket", () => {
      const slip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 6000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 4,
        gender: "male",
      });
      expect(slip.deduction_pt).toBe(0);
    });

    it("deducts ₹175 for gross wages in the 7,501-10,000 bracket for non-exempt employees", () => {
      const slip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 9000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 5,
        gender: "male",
      });
      expect(slip.deduction_pt).toBe(175);
    });

    it("deducts standard ₹200 for gross wages > 10,000 in normal months", () => {
      const slip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 20000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 5, // May
        gender: "male",
      });
      expect(slip.deduction_pt).toBe(200);
    });
  });

  describe("Month-Specific Surcharges (February Surcharge)", () => {
    it("deducts ₹300 in February (month 2) to meet ₹2,500 annual statutory ceiling", () => {
      const febSlip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 20000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 2, // February
        gender: "male",
      });
      expect(febSlip.deduction_pt).toBe(300);
      expect(febSlip.total_deductions).toBe(
        febSlip.deduction_pf +
          febSlip.deduction_esi +
          300 +
          febSlip.deduction_tds +
          febSlip.deduction_other,
      );
    });

    it("deducts normal ₹200 in March (month 3) and January (month 1)", () => {
      const janSlip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 20000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 1, // January
        gender: "male",
      });
      expect(janSlip.deduction_pt).toBe(200);

      const marSlip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 20000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 3, // March
        gender: "male",
      });
      expect(marSlip.deduction_pt).toBe(200);
    });

    it("infers run month from scopedPeriod.start when periodMonth is not explicitly passed", () => {
      const febSlipInferred = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 28,
        baseSalary: 20000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        scopedPeriod: { start: "2026-02-01", end: "2026-02-28" },
        gender: "male",
      });
      expect(febSlipInferred.deduction_pt).toBe(300);
    });
  });

  describe("Demographic Exemptions (Female Wage Exemption)", () => {
    it("exempts female employee earning <= ₹25,000 (deduction_pt = 0)", () => {
      const femaleLowGross = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 20000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 6,
        gender: "female",
      });
      expect(femaleLowGross.deduction_pt).toBe(0);
    });

    it("female employee earning <= ₹25,000 remains exempt even in February surcharge month", () => {
      const femaleFebSlip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 24000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 2, // Feb
        gender: "female",
      });
      expect(femaleFebSlip.deduction_pt).toBe(0);
    });

    it("taxes female employee earning > ₹25,000 at normal rate in standard month", () => {
      const femaleHighGross = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 30000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 7,
        gender: "female",
      });
      expect(femaleHighGross.deduction_pt).toBe(200);
    });

    it("taxes female employee earning > ₹25,000 at ₹300 in February surcharge month", () => {
      const femaleHighGrossFeb = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 30000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 2,
        gender: "female",
      });
      expect(femaleHighGrossFeb.deduction_pt).toBe(300);
    });

    it("handles gender case-insensitively and trims whitespace", () => {
      const slipUpper = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 22000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 8,
        gender: "  FEMALE  ",
      });
      expect(slipUpper.deduction_pt).toBe(0);
    });

    it("does not exempt male or unspecified gender at the same salary", () => {
      const maleSlip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 22000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 8,
        gender: "male",
      });
      expect(maleSlip.deduction_pt).toBe(200);

      const nullGenderSlip = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 22000,
        rule: ruleWithSlabs,
        fullPeriod: true,
        periodMonth: 8,
        gender: null,
      });
      expect(nullGenderSlip.deduction_pt).toBe(200);
    });
  });

  describe("Server Validation for PT Slabs with Overrides and Exemptions", () => {
    it("accepts valid parameterized slabs", () => {
      expect(() => {
        validateSalaryRulePayload({
          pt_slabs: maharashtraSlabs,
        });
      }).not.toThrow();
    });

    it("rejects invalid month in month_override (< 1 or > 12)", () => {
      expect(() => {
        validateSalaryRulePayload({
          pt_slabs: [
            {
              min_gross: 0,
              max_gross: null,
              amount: 200,
              month_override: { month: 13, amount: 300 },
            },
          ],
        });
      }).toThrow(/between 1 and 12/);

      expect(() => {
        validateSalaryRulePayload({
          pt_slabs: [
            {
              min_gross: 0,
              max_gross: null,
              amount: 200,
              month_override: { month: 0, amount: 300 },
            },
          ],
        });
      }).toThrow(/between 1 and 12/);
    });

    it("rejects negative amount in month_override", () => {
      expect(() => {
        validateSalaryRulePayload({
          pt_slabs: [
            {
              min_gross: 0,
              max_gross: null,
              amount: 200,
              month_override: { month: 2, amount: -50 },
            },
          ],
        });
      }).toThrow(/non-negative number/);
    });

    it("rejects blank or invalid gender in gender_exemption", () => {
      expect(() => {
        validateSalaryRulePayload({
          pt_slabs: [
            {
              min_gross: 0,
              max_gross: null,
              amount: 200,
              gender_exemption: { gender: "   ", max_gross: 25000 },
            },
          ],
        });
      }).toThrow(/valid gender string/);
    });

    it("rejects negative max_gross in gender_exemption", () => {
      expect(() => {
        validateSalaryRulePayload({
          pt_slabs: [
            {
              min_gross: 0,
              max_gross: null,
              amount: 200,
              gender_exemption: { gender: "female", max_gross: -1 },
            },
          ],
        });
      }).toThrow(/non-negative number/);
    });
  });

  describe("Statutory PT Return Export Reflection", () => {
    it("generates PT Form 5 CSV reflecting surcharge rate and exempt counts", () => {
      const records: PtReturnRecord[] = [
        {
          slabRange: "Gross < INR 15,000 / Exempt",
          employeeCount: 12,
          ptRate: 0,
          totalPt: 0,
        },
        {
          slabRange: "Gross >= INR 15,000 (Feb Surcharge)",
          employeeCount: 20,
          ptRate: 300,
          totalPt: 6000,
        },
      ];

      const csv = generatePtReturnCsv("February 2026", records);
      expect(csv).toContain("February 2026");
      expect(csv).toContain("Gross >= INR 15,000 (Feb Surcharge)");
      expect(csv).toContain("300.00");
      expect(csv).toContain("6000.00");
      expect(csv).toContain("TOTAL,,32,,6000.00");
    });
  });
});
