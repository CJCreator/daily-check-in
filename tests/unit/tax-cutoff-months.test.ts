import { describe, expect, it } from "bun:test";

import { calculateProjectedMonthlyTds } from "@/lib/tax";

const deductions = (currentDate: string, cutoffDate: string) =>
  calculateProjectedMonthlyTds({
    ytdGross: 0,
    ytdTdsDeducted: 0,
    currentMonthGross: 100000,
    monthsCompleted: 0,
    regime: "old",
    declarations: { section_80c: 150000, section_80c_verified: 0 },
    currentDate,
    cutoffDate,
  }).annualTaxResult.chapterViADeductions;

describe("a proof cut-off between April and December", () => {
  it("still holds from January to March", () => {
    for (const date of ["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"])
      expect(deductions(date, "12-31")).toBe(0);
  });

  it("does not apply before it", () => {
    for (const date of ["2026-04-30", "2026-12-30"])
      expect(deductions(date, "12-31")).toBe(150000);
  });
});
