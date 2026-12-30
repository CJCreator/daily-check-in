/**
 * Pay around a full month's absence on the fixed 30-day divisor (ADR 0031). While unpaid days are
 * no more than payable days, unpaid / 30 comes off the salary; past that, payable / 30 is paid.
 * Working more must never pay less.
 */
import { describe, expect, it } from "bun:test";

import { computePayslip, ruleFor } from "@/lib/payroll";

const rule = ruleFor(null, null);
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;

/** A full month of `days` days of which `payable` (whole or half) are marked present. */
function slip(
  days: number,
  payable: number,
  extra: Partial<Parameters<typeof computePayslip>[0]> = {},
) {
  const dated = Array.from({ length: Math.ceil(payable) }, (_, i) => ({
    date: day(i + 1),
    code: "P",
    slot: i + 1 > payable ? "first_half" : "full_day",
  }));
  return computePayslip({
    approvedCodes: dated.map((e) => e.code),
    datedAttendance: dated as any,
    scopedDays: days,
    calendarDaysInPeriod: days,
    fullPeriod: true,
    baseSalary: 60000,
    rule,
    ...extra,
  });
}

describe("mostly absent months", () => {
  it.each([
    [31, 60000],
    [30, 58000],
    [16, 30000],
    [15, 30000],
    [10, 20000],
    [1, 2000],
    [0, 0],
  ])("31-day month with %d payable days pays %d", (payable, gross) => {
    const result = slip(31, payable);
    expect(result.payable_days).toBe(payable);
    expect(result.gross_pay).toBe(gross);
  });

  it("pays nothing for a February with no payable day, and one day for one", () => {
    expect(slip(28, 0).gross_pay).toBe(0);
    expect(slip(28, 1).gross_pay).toBe(2000);
    expect(slip(28, 28).gross_pay).toBe(60000);
  });

  it.each([28, 29, 30, 31])(
    "never pays less for working more in a %d-day month",
    (days) => {
      let before = 0;
      for (let payable = 0; payable <= days; payable += 0.5) {
        const gross = slip(days, payable).gross_pay;
        expect([payable, gross >= before]).toEqual([payable, true]);
        before = gross;
      }
      expect(before).toBe(60000);
    },
  );

  it.each([28, 30, 31])(
    "never pays less for working more when the salary changed in a %d-day month",
    (days) => {
      const salarySubPeriods = [
        { startDate: day(1), endDate: day(14), baseSalary: 60000 },
        { startDate: day(15), endDate: day(days), baseSalary: 90000 },
      ];
      let before = 0;
      for (let payable = 0; payable <= days; payable += 0.5) {
        const gross = slip(days, payable, { salarySubPeriods }).gross_pay;
        expect([payable, gross >= before]).toEqual([payable, true]);
        before = gross;
      }
      expect(slip(days, 1, { salarySubPeriods }).gross_pay).toBe(2000);
    },
  );
});
