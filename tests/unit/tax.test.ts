import { describe, expect, it } from "bun:test";
import {
  calculateAnnualIncomeTax,
  calculateHraExemption,
  calculateProgressiveTax,
  calculateProjectedMonthlyTds,
  generateForm16Data,
  NEW_REGIME_SLABS_FY2025_26,
  OLD_REGIME_SLABS_FY2025_26,
} from "@/lib/tax";
import { computePayslip, DEFAULT_RULE } from "@/lib/payroll";

describe("Dynamic Income Tax & TDS Engine (FY 2025-26)", () => {
  describe("HRA Exemption under Section 10(13A)", () => {
    it("computes minimum of actual HRA, rent minus 10% basic, and 50%/40% basic limit", () => {
      // Annual Basic = 6,00,000, HRA = 2,40,000, Rent = 2,40,000, non-metro (40% limit = 2,40,000)
      // 10% basic = 60,000 -> Rent excess = 1,80,000
      // Min(2.4L, 1.8L, 2.4L) = 1,80,000
      const exemption = calculateHraExemption({
        annualHra: 240000,
        annualBasic: 600000,
        annualRentPaid: 240000,
        isMetro: false,
      });
      expect(exemption).toBe(180000);
    });

    it("returns 0 if no rent paid", () => {
      const exemption = calculateHraExemption({
        annualHra: 120000,
        annualBasic: 300000,
        annualRentPaid: 0,
      });
      expect(exemption).toBe(0);
    });
  });

  describe("New Tax Regime (Section 115BAC)", () => {
    it("gives zero tax for gross income up to ₹12.75L (₹75k standard deduction + ₹12L 87A rebate)", () => {
      const res = calculateAnnualIncomeTax({
        grossSalary: 1275000,
        regime: "new",
      });

      expect(res.standardDeduction).toBe(75000);
      expect(res.netTaxableIncome).toBe(1200000);
      expect(res.slabTax).toBe(60000); // 0-4L 0%, 4-8L 20k, 8-12L 40k = 60k
      expect(res.rebate87A).toBe(60000);
      expect(res.totalAnnualTax).toBe(0);
    });

    it("computes progressive slabs and 4% cess accurately above ₹12.75L", () => {
      // Gross 15,00,000 -> Taxable 14,25,000
      // 0-4L: 0
      // 4-8L: 5% of 4L = 20,000
      // 8-12L: 10% of 4L = 40,000
      // 12-14.25L: 15% of 2.25L = 33,750
      // Total slab tax = 93,750
      // Cess = 4% of 93,750 = 3,750
      // Total = 97,500
      const res = calculateAnnualIncomeTax({
        grossSalary: 1500000,
        regime: "new",
      });

      expect(res.standardDeduction).toBe(75000);
      expect(res.netTaxableIncome).toBe(1425000);
      expect(res.slabTax).toBe(93750);
      expect(res.rebate87A).toBe(0);
      expect(res.cess).toBe(3750);
      expect(res.totalAnnualTax).toBe(97500);
    });
  });

  describe("Old Tax Regime with Declarations", () => {
    it("deducts standard deduction, HRA, and Chapter VI-A deductions", () => {
      const res = calculateAnnualIncomeTax({
        grossSalary: 1200000,
        regime: "old",
        annualBasicWage: 600000,
        annualHra: 240000,
        declarations: {
          regime: "old",
          section_80c: 150000,
          section_80d: 25000,
          annual_rent_paid: 240000,
          metro_city: false,
        },
      });

      expect(res.standardDeduction).toBe(50000);
      expect(res.hraExemption).toBe(180000); // 2.4L - 10%(6L) = 1.8L
      expect(res.chapterViADeductions).toBe(175000); // 1.5L + 25k
      // Net Taxable = 12L - 50k - 180k - 175k = 7,95,000
      expect(res.netTaxableIncome).toBe(795000);

      // Old regime tax on 7.95L:
      // 0-2.5L: 0
      // 2.5-5L: 5% of 2.5L = 12,500
      // 5-7.95L: 20% of 2.95L = 59,000
      // Slab tax = 71,500
      // Cess = 4% = 2,860
      // Total = 74,360
      expect(res.slabTax).toBe(71500);
      expect(res.cess).toBe(2860);
      expect(res.totalAnnualTax).toBe(74360);
    });
  });

  describe("Section 192 Cumulative YTD TDS Projection", () => {
    it("projects flat monthly deduction when salary is uniform across all 12 months", () => {
      const monthlyGross = 125000; // 15L per year
      // Month 1 (April, monthsCompleted = 0):
      const m1 = calculateProjectedMonthlyTds({
        ytdGross: 0,
        ytdTdsDeducted: 0,
        currentMonthGross: monthlyGross,
        monthsCompleted: 0,
        regime: "new",
      });

      expect(m1.projectedAnnualGross).toBe(1500000);
      expect(m1.annualTaxResult.totalAnnualTax).toBe(97500);
      // 97500 / 12 = 8125
      expect(m1.monthlyTds).toBe(8125);
    });

    it("absorbs a mid-year bonus and spreads the tax shortfall over remaining months", () => {
      // Suppose for first 7 months, monthly gross was 100k (annual 12L -> tax 0)
      // In Month 8 (Nov, monthsCompleted = 7, 5 months remaining), employee gets 500k bonus
      // Projected gross = 700k (YTD) + (600k * 5) = 37L
      const m8 = calculateProjectedMonthlyTds({
        ytdGross: 700000,
        ytdTdsDeducted: 0,
        currentMonthGross: 600000, // 100k regular + 500k bonus
        monthsCompleted: 7,
        regime: "new",
      });

      expect(m8.monthsRemaining).toBe(5);
      expect(m8.monthlyTds).toBeGreaterThan(0);
    });

    it("settles the exact remaining pennies in Month 12 (March)", () => {
      const m12 = calculateProjectedMonthlyTds({
        ytdGross: 1375000,
        ytdTdsDeducted: 89375,
        currentMonthGross: 125000,
        monthsCompleted: 11, // Final month of FY
        regime: "new",
      });

      expect(m12.monthsRemaining).toBe(1);
      // Annual tax on 15L is 97500. Deducted so far: 89375.
      // Remaining: 97500 - 89375 = 8125.
      expect(m12.monthlyTds).toBe(8125);
    });
  });

  describe("Integration with computePayslip", () => {
    it("dynamically calculates Section 192 TDS when taxProfile is provided", () => {
      const approvedCodes = Array(30).fill("P");
      const payslip = computePayslip({
        approvedCodes,
        scopedDays: 30,
        baseSalary: 125000, // 15L annual
        rule: DEFAULT_RULE,
        taxProfile: {
          regime: "new",
          ytdGross: 0,
          ytdTdsDeducted: 0,
          monthsCompleted: 0,
        },
      });

      expect(payslip.gross_pay).toBe(125000);
      expect(payslip.deduction_tds).toBe(8125);
      expect(payslip.total_deductions).toBe(
        payslip.deduction_pf +
          payslip.deduction_esi +
          payslip.deduction_pt +
          8125,
      );
    });

    it("respects manualDeductions.tds as an explicit HR override over dynamic tax calculation", () => {
      const approvedCodes = Array(30).fill("P");
      const payslip = computePayslip({
        approvedCodes,
        scopedDays: 30,
        baseSalary: 125000,
        rule: DEFAULT_RULE,
        taxProfile: {
          regime: "new",
          ytdGross: 0,
          ytdTdsDeducted: 0,
          monthsCompleted: 0,
        },
        manualDeductions: {
          tds: 5000, // HR manual override
        },
      });

      expect(payslip.deduction_tds).toBe(5000);
    });
  });

  describe("Form 16 Generation", () => {
    it("generates structured Part A and Part B matching TRACES standards", () => {
      const form16 = generateForm16Data({
        employer: {
          legalName: "Acme Corp Ltd",
          pan: "ABCDE1234F",
          tan: "ABCD12345E",
          address: "123 Tech Park",
          city: "Bengaluru",
          state: "Karnataka",
          pincode: "560001",
          signatoryName: "Jane Doe",
          signatoryDesignation: "Director",
        },
        employee: {
          name: "John Smith",
          pan: "VWXYZ9876A",
          employeeCode: "EMP001",
          financialYear: "2025-2026",
          assessmentYear: "2026-2027",
          periodFrom: "2025-04-01",
          periodTo: "2026-03-31",
          regime: "new",
        },
        ytdGross: 1500000,
        ytdBasic: 750000,
        ytdHra: 300000,
        ytdPt: 2400,
        ytdTds: 97500,
      });

      expect(form16.partA.employer.tan).toBe("ABCD12345E");
      expect(form16.partA.summaryOfTaxDeducted.totalTaxDeducted).toBe(97500);
      expect(form16.partB.grossSalary.totalGross).toBe(1500000);
      expect(form16.partB.deductionsUnderSection16.standardDeduction).toBe(
        75000,
      );
      expect(form16.partB.deductionsUnderSection16.professionalTax).toBe(0); // new regime: PT is not deductible (s.115BAC)
      expect(form16.partB.totalTaxableIncome).toBe(1425000);
      expect(form16.partB.netTaxPayable).toBe(97500);
      expect(form16.partB.totalTaxDeductedAtSource).toBe(97500);
    });
  });
});
