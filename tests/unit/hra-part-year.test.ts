import { describe, expect, it } from "bun:test";

import { buildForm16 } from "@/lib/form16";
import { computePayslip, DEFAULT_RULE } from "@/lib/payroll";
import {
  DEFAULT_DECLARATION,
  EMPTY_YTD,
  resolveTds,
  sumYtd,
} from "@/lib/tax-declarations";
import { withPreviousEmployerIncome } from "@/lib/tax-payroll.server";

// Joined in October 2026: 50,000 basic and 20,000 HRA a month, metro, rent 15,000 a month (1,80,000
// for the year). For the six months here: HRA 1,20,000; rent 90,000 - 10% of basic 30,000 = 60,000;
// 50% of basic 1,50,000. Exempt: 60,000.
const ENDS = [
  "2026-10-31",
  "2026-11-30",
  "2026-12-31",
  "2027-01-31",
  "2027-02-28",
  "2027-03-31",
];
const PREVIOUS = { previousGross: 600000, previousTds: 0 };
const declaration = {
  ...DEFAULT_DECLARATION,
  regime: "old" as const,
  annual_rent_paid: 180000,
  annual_rent_paid_verified: 180000,
  metro_city: true,
};

function slipsFromOctober() {
  const slips: any[] = [];
  for (const end of ENDS) {
    const tax = resolveTds({
      flatMonthlyTds: 0,
      declaration,
      ytd: withPreviousEmployerIncome(sumYtd(slips), PREVIOUS),
      periodEnd: end,
      cutoffDate: "02-15",
    });
    slips.push({
      ...computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        fullPeriod: true,
        baseSalary: 100000,
        rule: { ...DEFAULT_RULE, pt_amount: 0, pt_slabs: [] } as any,
        isPfEligible: false,
        isEsiEligible: false,
        codeTreatmentMap: { P: { treatment: "paid_working" } } as any,
        taxProfile: tax.taxProfile!,
      }),
      period_end: end,
    });
  }
  return slips;
}

function form16(payslips: any[]) {
  return buildForm16({
    financialYear: "2026-27",
    employer: {} as any,
    employee: { name: "A", pan: "P", employeeCode: "1" } as any,
    regime: "old",
    declarations: declaration as any,
    payslips,
    previousEmployer: PREVIOUS as any,
    cutoffDate: "02-15",
  } as any);
}

describe("HRA exemption for part of a year", () => {
  it("counts only the rent for the months paid here", () => {
    const doc = form16(slipsFromOctober());
    expect(
      doc.document.partB.allowancesExemptUnderSection10.hraSection10_13A,
    ).toBe(60000);
  });

  it("deducts the same tax through payroll as Form 16 shows, spread evenly", () => {
    const slips = slipsFromOctober();
    expect(Math.abs(form16(slips).balanceTax)).toBeLessThanOrEqual(1);
    // Taxable 12,00,000 - 60,000 - 50,000 = 10,90,000: tax 1,39,500 plus 4% cess = 1,45,080.
    expect(slips.reduce((a, s) => a + Number(s.deduction_tds), 0)).toBe(145080);
    expect(slips[0].deduction_tds).toBe(24180);
  });

  it("a full year still counts the whole rent", () => {
    const tax = resolveTds({
      flatMonthlyTds: 0,
      declaration,
      ytd: EMPTY_YTD,
      periodEnd: "2026-04-30",
    });
    expect(tax.taxProfile!.monthsPaidHere).toBe(12);
  });

  it("a slip with only settlement income is not a month of rent", () => {
    const t = sumYtd([
      { basic_wage: 50000, hra: 20000, gross_pay: 100000 } as any,
      { basic_wage: 0, hra: 0, gross_pay: 80000 } as any,
    ]);
    expect(t.monthsProcessed).toBe(2);
    expect(t.monthsWithBasic).toBe(1);
  });
});
