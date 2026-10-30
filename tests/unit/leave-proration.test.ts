import { describe, expect, it } from "bun:test";
import {
  daysInMonth,
  employedDaysInMonth,
  prorateMonthlyAllowance,
} from "@/lib/leave-proration";

describe("daysInMonth", () => {
  it("knows month lengths, including leap February", () => {
    expect(daysInMonth(2026, 6)).toBe(30);
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
  });
});

describe("prorateMonthlyAllowance (WP 4.7)", () => {
  it("prorates an employee who joins mid-month, to the nearest half day", () => {
    // June 2026 has 30 days. Joining on the 16th leaves 15 days (16-30).
    expect(prorateMonthlyAllowance(1, 2026, 6, "2026-06-16", null)).toBe(0.5);
    // Joining on the 11th leaves 20 days, 0.67 of a day, which rounds to 0.5.
    expect(prorateMonthlyAllowance(1, 2026, 6, "2026-06-11", null)).toBe(0.5);
    // With a larger allowance, 2 days a month, joining on the 16th gives 1.
    expect(prorateMonthlyAllowance(2, 2026, 6, "2026-06-16", null)).toBe(1);
  });

  it("prorates an employee who leaves mid-month", () => {
    // Last working day on the 15th leaves 15 days (1-15): 0.5 of 1 day.
    expect(prorateMonthlyAllowance(1, 2026, 6, null, "2026-06-15")).toBe(0.5);
    // A larger allowance scales the same way: 2 days a month gives 1.
    expect(prorateMonthlyAllowance(2, 2026, 6, null, "2026-06-15")).toBe(1);
  });

  it("credits the full allowance when joining on the 1st", () => {
    expect(prorateMonthlyAllowance(1, 2026, 6, "2026-06-01", null)).toBe(1);
  });

  it("credits the full allowance when leaving on the last day", () => {
    expect(prorateMonthlyAllowance(1, 2026, 6, null, "2026-06-30")).toBe(1);
    expect(prorateMonthlyAllowance(1, 2026, 2, null, "2026-02-28")).toBe(1);
  });

  it("credits the full allowance for a whole month with no join or exit date", () => {
    expect(prorateMonthlyAllowance(1.5, 2026, 6, null, null)).toBe(1.5);
    expect(prorateMonthlyAllowance(1.5, 2026, 6, undefined, undefined)).toBe(
      1.5,
    );
  });

  it("credits nothing for a month the employee was not employed", () => {
    // Joined after the month ended.
    expect(prorateMonthlyAllowance(1, 2026, 6, "2026-07-01", null)).toBe(0);
    // Left before the month began.
    expect(prorateMonthlyAllowance(1, 2026, 6, null, "2026-05-31")).toBe(0);
  });

  it("handles joining and leaving in the same month", () => {
    // June 10 to June 20 is 11 days: 0.37 of a day, which rounds to 0.5.
    expect(
      prorateMonthlyAllowance(1, 2026, 6, "2026-06-10", "2026-06-20"),
    ).toBe(0.5);
  });

  it("returns 0 for a zero or missing allowance", () => {
    expect(prorateMonthlyAllowance(0, 2026, 6, "2026-06-16", null)).toBe(0);
  });

  it("sums to the full annual allowance for an employee employed all year", () => {
    let total = 0;
    for (let m = 1; m <= 12; m++) {
      total += prorateMonthlyAllowance(1.5, 2026, m, null, null);
    }
    expect(total).toBe(18);
  });

  it("sums across a year for a mid-year joiner", () => {
    // Joining on July 16 gives July 0.5, then a full August to December (5 days).
    let total = 0;
    for (let m = 1; m <= 12; m++) {
      total += prorateMonthlyAllowance(1, 2026, m, "2026-07-16", null);
    }
    expect(total).toBe(5.5);
  });

  it("sums across a year for a leaver in the middle of the year", () => {
    // Last working day on June 30 gives six full months, Jan-Jun.
    let total = 0;
    for (let m = 1; m <= 12; m++) {
      total += prorateMonthlyAllowance(1, 2026, m, null, "2026-06-30");
    }
    expect(total).toBe(6);
  });
});

describe("employedDaysInMonth", () => {
  it("counts the employed calendar days inside the month", () => {
    expect(employedDaysInMonth(2026, 6, "2026-06-16", null)).toBe(15);
    expect(employedDaysInMonth(2026, 6, null, "2026-06-15")).toBe(15);
    expect(employedDaysInMonth(2026, 6, "2026-06-10", "2026-06-20")).toBe(11);
    expect(employedDaysInMonth(2026, 6, null, null)).toBe(30);
  });
});
