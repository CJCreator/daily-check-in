import { describe, expect, test } from "bun:test";

import { leaveFormBalance } from "@/lib/leave-balance-summary";

const row = (year: number, accrued: number) => ({
  employee_id: "me",
  code_id: "cl",
  year,
  carried_forward_days: 0,
  accrued_days: accrued,
  used_days: 0,
});
const ask = (over: Partial<Parameters<typeof leaveFormBalance>[0]> = {}) =>
  leaveFormBalance({
    balances: [row(2026, 7), row(2027, 2)],
    failed: false,
    employeeId: "me",
    codeId: "cl",
    startDate: "2027-01-11",
    endDate: "2027-01-12",
    ...over,
  });

describe("the leave form's balance", () => {
  test("January leave uses January's year", () => {
    expect(ask()).toEqual({ state: "known", year: 2027, days: 2 });
  });

  test("a failed load is an error, not 0 days", () => {
    expect(ask({ failed: true, balances: undefined })).toEqual({
      state: "error",
    });
  });

  test("still loading is not 0 days", () => {
    expect(ask({ balances: undefined })).toEqual({ state: "loading" });
  });

  test("a year with no row yet has no number", () => {
    expect(ask({ balances: [row(2026, 7)] })).toEqual({
      state: "missing",
      year: 2027,
    });
  });

  test("a range across New Year has no single number", () => {
    expect(ask({ startDate: "2026-12-31" }).state).toBe("two_years");
  });
});
