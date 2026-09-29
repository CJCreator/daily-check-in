/**
 * Invariants of the income-tax engine (migration 0050, ADR 0026) that no example-based test pinned.
 *
 *  - Surcharge marginal relief: crossing ₹50L / ₹1Cr / ₹2Cr must never cost more in extra tax than the
 *    extra rupees earned. The function's own comment promised this; it was not implemented.
 *  - Total tax never falls as income rises.
 *  - Employer NPS (§80CCD(2)) is 14% of basic under the new regime but 10% under the old one.
 *  - Monthly TDS across a year adds up to exactly the annual liability.
 */
import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  STANDARD_DEDUCTION,
  calculateAnnualIncomeTax,
  calculateProjectedMonthlyTds,
  type TaxRegime,
} from "../../src/lib/tax";

/** Tax plus surcharge, before cess, for a given taxable income (no declarations). */
function taxAndSurcharge(taxable: number, regime: TaxRegime): number {
  const r = calculateAnnualIncomeTax({
    grossSalary: taxable + STANDARD_DEDUCTION[regime],
    regime,
  });
  expect(r.netTaxableIncome).toBe(taxable);
  return r.taxAfterRebate + r.surcharge;
}

const THRESHOLDS: Record<TaxRegime, number[]> = {
  new: [5_000_000, 10_000_000, 20_000_000],
  old: [5_000_000, 10_000_000, 20_000_000, 50_000_000],
};

describe("surcharge marginal relief", () => {
  for (const regime of ["new", "old"] as TaxRegime[]) {
    for (const threshold of THRESHOLDS[regime]) {
      test(`${regime} regime: just above ₹${threshold.toLocaleString("en-IN")}, extra tax never exceeds extra income`, () => {
        const atThreshold = taxAndSurcharge(threshold, regime);
        for (const extra of [1, 100, 5_000, 25_000, 100_000, 400_000]) {
          const above = taxAndSurcharge(threshold + extra, regime);
          // +1 allows for the rounding of tax and surcharge to whole rupees.
          expect(above - atThreshold).toBeLessThanOrEqual(extra + 1);
        }
      });
    }
  }

  test("total tax never falls as taxable income rises (property, both regimes)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<TaxRegime>("new", "old"),
        fc.integer({ min: 0, max: 60_000_000 }),
        fc.integer({ min: 1, max: 2_000_000 }),
        (regime, income, step) => {
          const lower = taxAndSurcharge(income, regime);
          const higher = taxAndSurcharge(income + step, regime);
          expect(higher).toBeGreaterThanOrEqual(lower - 1);
        },
      ),
      { numRuns: 300 },
    );
  });

  test("well above a threshold the full surcharge rate applies", () => {
    // ₹75L taxable under the new regime: 10% surcharge, no relief left.
    const slabOnly = calculateAnnualIncomeTax({
      grossSalary: 7_500_000 + STANDARD_DEDUCTION.new,
      regime: "new",
    });
    expect(slabOnly.surcharge).toBe(Math.round(slabOnly.taxAfterRebate * 0.1));
  });
});

describe("Section 87A marginal relief (new regime)", () => {
  test("₹12,00,000 taxable pays nothing", () => {
    const r = calculateAnnualIncomeTax({
      grossSalary: 1_200_000 + STANDARD_DEDUCTION.new,
      regime: "new",
    });
    expect(r.totalAnnualTax).toBe(0);
  });

  test("₹12,10,000 taxable pays only the ₹10,000 above the limit, plus cess", () => {
    const r = calculateAnnualIncomeTax({
      grossSalary: 1_210_000 + STANDARD_DEDUCTION.new,
      regime: "new",
    });
    expect(r.taxAfterRebate).toBe(10_000);
    expect(r.totalAnnualTax).toBe(10_400);
  });
});

describe("employer NPS deduction, §80CCD(2)", () => {
  const params = {
    grossSalary: 2_000_000,
    annualBasicWage: 1_000_000,
    annualHra: 0,
    employerNps: 200_000, // more than either cap allows
  };

  test("new regime allows up to 14% of basic", () => {
    const r = calculateAnnualIncomeTax({ ...params, regime: "new" });
    expect(r.totalDeductions).toBe(STANDARD_DEDUCTION.new + 140_000);
  });

  test("old regime allows up to 10% of basic (private employer)", () => {
    const r = calculateAnnualIncomeTax({ ...params, regime: "old" });
    expect(r.totalDeductions).toBe(STANDARD_DEDUCTION.old + 100_000);
  });

  test("a contribution under the cap is deducted in full in both regimes", () => {
    for (const regime of ["new", "old"] as TaxRegime[]) {
      const r = calculateAnnualIncomeTax({
        ...params,
        employerNps: 60_000,
        regime,
      });
      expect(r.totalDeductions).toBe(STANDARD_DEDUCTION[regime] + 60_000);
    }
  });
});

describe("monthly TDS over a financial year", () => {
  test("the twelve monthly deductions add up to exactly the annual liability (property)", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<TaxRegime>("new", "old"),
        fc.integer({ min: 15_000, max: 900_000 }),
        (regime, monthlyGross) => {
          let ytdGross = 0;
          let ytdTds = 0;
          let annualTax = 0;
          for (let month = 0; month < 12; month++) {
            const r = calculateProjectedMonthlyTds({
              ytdGross,
              ytdTdsDeducted: ytdTds,
              currentMonthGross: monthlyGross,
              monthsCompleted: month,
              regime,
            });
            expect(r.monthlyTds).toBeGreaterThanOrEqual(0);
            annualTax = r.annualTaxResult.totalAnnualTax;
            ytdTds += r.monthlyTds;
            ytdGross += monthlyGross;
          }
          expect(ytdTds).toBe(annualTax);
        },
      ),
      { numRuns: 100 },
    );
  });

  test("a mid-year raise is caught up by the remaining months, not lost", () => {
    // Six months at 50,000 then 80,000 for the remaining six.
    let ytdGross = 0;
    let ytdTds = 0;
    let lastAnnual = 0;
    for (let month = 0; month < 12; month++) {
      const gross = month < 6 ? 50_000 : 80_000;
      const r = calculateProjectedMonthlyTds({
        ytdGross,
        ytdTdsDeducted: ytdTds,
        currentMonthGross: gross,
        monthsCompleted: month,
        regime: "new",
      });
      ytdTds += r.monthlyTds;
      ytdGross += gross;
      lastAnnual = calculateAnnualIncomeTax({
        grossSalary: ytdGross,
        regime: "new",
      }).totalAnnualTax;
    }
    expect(ytdGross).toBe(6 * 50_000 + 6 * 80_000);
    expect(ytdTds).toBe(lastAnnual);
  });
});
