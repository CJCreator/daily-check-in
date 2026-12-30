/**
 * With a salary change inside the month, working more (any day, in any order) never pays less,
 * and the payslip's part lines add up to gross.
 */
import { describe, expect, it } from "bun:test";

import { computePayslip, ruleFor } from "@/lib/payroll";

let seed = 7;
const random = () =>
  (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

const day = (d: number) => `2026-07-${String(d).padStart(2, "0")}`;

function slip(
  days: number,
  changeOn: number,
  lo: number,
  hi: number,
  present: Map<number, number>,
) {
  const dated = [...present].map(([d, weight]) => ({
    date: day(d),
    code: "P",
    slot: weight === 1 ? ("full_day" as const) : ("first_half" as const),
  }));
  return computePayslip({
    approvedCodes: dated.map((e) => e.code),
    datedAttendance: dated,
    scopedDays: days,
    calendarDaysInPeriod: days,
    fullPeriod: true,
    baseSalary: hi,
    rule: ruleFor(null, null),
    salarySubPeriods: [
      { startDate: day(1), endDate: day(changeOn - 1), baseSalary: lo },
      { startDate: day(changeOn), endDate: day(days), baseSalary: hi },
    ],
  });
}

describe("salary change inside a month", () => {
  it.each([28, 29, 30, 31])("holds in a %d-day month", (days) => {
    for (const changeOn of [11, 16, 21]) {
      for (const [lo, hi] of [
        [60000, 66000],
        [60000, 120000],
        [120000, 60000],
      ] as const) {
        for (let run = 0; run < 300; run++) {
          const share = random();
          const present = new Map<number, number>();
          for (let d = 1; d <= days; d++) {
            if (random() < share) present.set(d, random() < 0.2 ? 0.5 : 1);
          }
          const open = Array.from({ length: days }, (_, i) => i + 1).filter(
            (d) => (present.get(d) ?? 0) < 1,
          );
          if (!open.length) continue;
          const d = open[Math.floor(random() * open.length)]!;
          const before = slip(days, changeOn, lo, hi, present);
          const after = slip(
            days,
            changeOn,
            lo,
            hi,
            new Map(present).set(d, (present.get(d) ?? 0) + 0.5),
          );
          if (after.gross_pay < before.gross_pay - 0.011) {
            throw new Error(
              `${changeOn} ${lo}-${hi}: ${before.gross_pay} fell to ${after.gross_pay}`,
            );
          }
          const parts = after.sub_periods!.reduce((s, p) => s + p.grossPay, 0);
          expect(Math.abs(parts - after.gross_pay)).toBeLessThan(0.011);
        }
      }
    }
  });
});
