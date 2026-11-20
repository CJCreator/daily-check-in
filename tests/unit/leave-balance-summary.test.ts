/**
 * Earlier audit, section 1: the backend correctly accepts a request beyond the balance and converts the
 * excess to loss of pay at payroll, but nothing on the request screen told the employee how many days
 * they had left. This is the arithmetic behind that message.
 */
import { describe, expect, it } from "bun:test";
import { scopeLeaveBalancesToEmployee } from "@/lib/data";
import {
  ownLeaveBalanceDays,
  summarizeLeaveBalances,
} from "@/lib/leave-balance-summary";

const codes = [
  { id: "cl", short_code: "CL", label: "Casual Leave" },
  { id: "sl", short_code: "SL", label: "Sick Leave" },
  { id: "x", short_code: "XX", label: "" },
];

const bal = (
  code_id: string | null,
  carried: number,
  accrued: number,
  used: number,
  year = 2026,
) => ({
  id: `${code_id}-${year}`,
  employee_id: "e1",
  code_id,
  year,
  carried_forward_days: carried,
  accrued_days: accrued,
  used_days: used,
});

describe("summarizeLeaveBalances", () => {
  it("is carried forward plus accrued minus used, for the requested year", () => {
    const [cl] = summarizeLeaveBalances([bal("cl", 2, 6, 3)], codes, 2026);
    expect(cl).toMatchObject({
      label: "Casual Leave",
      daysLeft: 5,
      state: "available",
    });
  });

  it("ignores other years", () => {
    const rows = summarizeLeaveBalances(
      [bal("cl", 0, 12, 12, 2025), bal("cl", 1, 2, 0, 2026)],
      codes,
      2026,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.daysLeft).toBe(3);
  });

  it("ignores a balance row with no leave type (a pre-migration stray)", () => {
    expect(summarizeLeaveBalances([bal(null, 0, 5, 0)], codes, 2026)).toEqual(
      [],
    );
  });

  it("keeps each leave type separate and orders them by label", () => {
    const rows = summarizeLeaveBalances(
      [bal("sl", 0, 4, 1), bal("cl", 0, 6, 2)],
      codes,
      2026,
    );
    expect(rows.map((r) => [r.label, r.daysLeft])).toEqual([
      ["Casual Leave", 4],
      ["Sick Leave", 3],
    ]);
  });

  it("names a type by its short code when it has no label", () => {
    expect(
      summarizeLeaveBalances([bal("x", 0, 1, 0)], codes, 2026)[0]!.label,
    ).toBe("XX");
  });

  it("skips a balance whose leave type no longer exists", () => {
    expect(summarizeLeaveBalances([bal("gone", 0, 1, 0)], codes, 2026)).toEqual(
      [],
    );
  });

  it("shows zero, not a negative number, once the balance is used up", () => {
    const [r] = summarizeLeaveBalances([bal("cl", 0, 3, 3)], codes, 2026);
    expect(r).toMatchObject({ daysLeft: 0, overBy: 0, state: "used_up" });
  });

  it("reports how far over an overdrawn balance is, which payroll will treat as loss of pay", () => {
    const [r] = summarizeLeaveBalances([bal("cl", 0, 3, 5.5)], codes, 2026);
    expect(r).toMatchObject({ daysLeft: 0, overBy: 2.5, state: "over" });
  });

  it("keeps half days exact", () => {
    expect(
      summarizeLeaveBalances([bal("cl", 0.5, 1, 0.5)], codes, 2026)[0]!
        .daysLeft,
    ).toBe(1);
  });

  it("returns nothing when there are no balances", () => {
    expect(summarizeLeaveBalances([], codes, 2026)).toEqual([]);
  });
});

describe("ownLeaveBalanceDays", () => {
  // Two employees' rows for the same leave type. HR can read both under RLS, so the
  // viewer's row has to be picked by employee, not by the first code match.
  const ownerRow = (
    employee_id: string,
    code_id: string,
    carried: number,
    accrued: number,
    used: number,
    year = 2026,
  ) => ({
    id: `${employee_id}-${code_id}-${year}`,
    employee_id,
    code_id,
    year,
    carried_forward_days: carried,
    accrued_days: accrued,
    used_days: used,
  });

  const rows = [
    // Another employee's row comes first, so a first-match lookup would pick it.
    ownerRow("hr-other", "cl", 10, 6, 0),
    ownerRow("me", "cl", 2, 6, 3),
    ownerRow("me", "sl", 0, 4, 1),
    ownerRow("hr-other", "sl", 0, 1, 1),
    ownerRow("me", "cl", 9, 9, 0, 2025),
  ];

  it("returns the viewer's own net days for the leave type and year", () => {
    expect(ownLeaveBalanceDays(rows, "me", "cl", 2026)).toBe(5);
  });

  it("does not return another employee's balance for the same leave type", () => {
    expect(ownLeaveBalanceDays(rows, "hr-other", "cl", 2026)).toBe(16);
  });

  it("returns zero when the viewer has no row for that leave type", () => {
    expect(ownLeaveBalanceDays(rows, "me", "gone", 2026)).toBe(0);
  });

  it("returns zero for an employee with no rows at all", () => {
    expect(ownLeaveBalanceDays(rows, "nobody", "cl", 2026)).toBe(0);
  });

  it("ignores the viewer's rows from other years", () => {
    expect(ownLeaveBalanceDays(rows, "me", "cl", 2027)).toBe(0);
  });

  it("keeps a negative net balance so a projected request shows how far it goes over", () => {
    const over = [ownerRow("me", "cl", 0, 3, 5.5)];
    expect(ownLeaveBalanceDays(over, "me", "cl", 2026)).toBe(-2.5);
  });
});

/**
 * UIS-03: for an HR user the unscoped query returns every employee's rows, so "Your leave balance"
 * listed 26 people's balances with duplicate keys per leave type. The summary must be built from
 * the signed-in employee's rows only.
 */
describe("Your leave balance is the signed-in employee's own rows", () => {
  const everyone = [
    { ...bal("cl", 0, 12, 2), employee_id: "hr", id: "hr-cl" },
    { ...bal("sl", 0, 6, 0), employee_id: "hr", id: "hr-sl" },
    { ...bal("cl", 0, 12, 10), employee_id: "e1", id: "e1-cl" },
    { ...bal("sl", 0, 6, 6), employee_id: "e1", id: "e1-sl" },
    { ...bal("cl", 0, 12, 0), employee_id: "e2", id: "e2-cl" },
  ];

  it("the unscoped list produces duplicate lines per leave type (the pre-fix symptom)", () => {
    const lines = summarizeLeaveBalances(everyone, codes, 2026);
    const ids = lines.map((l) => l.codeId);
    expect(new Set(ids).size).toBeLessThan(ids.length);
  });

  it("scoping to the HR user yields one line per leave type with HR's own numbers", () => {
    const lines = summarizeLeaveBalances(
      scopeLeaveBalancesToEmployee(everyone, "hr"),
      codes,
      2026,
    );
    expect(lines.map((l) => [l.codeId, l.daysLeft])).toEqual([
      ["cl", 10],
      ["sl", 6],
    ]);
    const ids = lines.map((l) => l.codeId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("another employee sees their own numbers, not HR's", () => {
    const lines = summarizeLeaveBalances(
      scopeLeaveBalancesToEmployee(everyone, "e1"),
      codes,
      2026,
    );
    expect(lines.map((l) => [l.codeId, l.state])).toEqual([
      ["cl", "available"],
      ["sl", "used_up"],
    ]);
  });

  it("shows nothing until the employee is known", () => {
    expect(
      summarizeLeaveBalances(
        scopeLeaveBalancesToEmployee(everyone, null),
        codes,
        2026,
      ),
    ).toEqual([]);
  });
});
