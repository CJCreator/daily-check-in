import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as bunTest from "bun:test";

import {
  recalculateCarryForward,
  repairCarryForward,
  rolloverAnnualBalances,
} from "@/lib/leave-balance.server";
import { fakeDb, type Row } from "./job-fakes";

const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};
beforeEach(() => setSystemTime(new Date("2027-01-15T06:00:00Z")));
afterEach(() => setSystemTime());

/** Last year closes at `closing`; `next` is this year's row; HR's limit is `cap` today. */
function world(closing: number, next: Row, cap: number) {
  const thisYear: Row = {
    id: "b-2027",
    employee_id: "emp-1",
    code_id: "cl",
    year: 2027,
    accrued_days: 0,
    used_days: 0,
    ...next,
  };
  const fake = fakeDb(
    {
      leave_balances: [
        {
          id: "b-2026",
          employee_id: "emp-1",
          code_id: "cl",
          year: 2026,
          carried_forward_days: 0,
          accrued_days: closing,
          used_days: 0,
        },
        thisYear,
      ],
      audit_logs: [],
      employees: [{ id: "emp-1", name: "Fixture", active: true }],
      attendance_codes: [{ id: "cl", short_code: "CL", label: "Casual Leave" }],
      leave_rules: [{ code_id: "cl", team_id: null, max_carry_forward: cap }],
      salary_rules: [],
      user_roles: [],
    },
    { rpc: async () => ({ data: 0, error: null }) },
  );
  return { db: fake.client as never, row: thisYear };
}

describe("a raised carry limit applies at the next year end only", () => {
  test("a change to last year stays within the limit recorded when it was carried", async () => {
    const { db, row } = world(
      8,
      { carried_forward_days: 3, carry_limit: 3 },
      10,
    );
    await recalculateCarryForward(db, "emp-1", "cl", 2026);
    await repairCarryForward(db, 2027);
    expect(row["carried_forward_days"]).toBe(3);
  });

  test("days given back to last year still arrive, up to that limit", async () => {
    const { db, row } = world(
      8,
      { carried_forward_days: 2, carry_limit: 3 },
      10,
    );
    await recalculateCarryForward(db, "emp-1", "cl", 2026);
    expect(row["carried_forward_days"]).toBe(3);
  });

  test("the year-end rollover records the limit", async () => {
    const { db, row } = world(
      8,
      { carried_forward_days: 3, carry_limit: null },
      3,
    );
    await rolloverAnnualBalances(db, 2026, 2027);
    expect(row["carry_limit"]).toBe(3);
  });

  test("with no record, as before update 0172, the carried figure never rises", async () => {
    const { db, row } = world(8, { carried_forward_days: 3 }, 10);
    await recalculateCarryForward(db, "emp-1", "cl", 2026);
    await repairCarryForward(db, 2027);
    expect(row["carried_forward_days"]).toBe(3);
    expect("carry_limit" in row).toBe(false);
  });
});

describe("running the year-end rollover a second time", () => {
  const ROLLED = "2027-01-01T00:00:00.000Z";
  const BEFORE = "2026-12-20T00:00:00.000Z";
  const AFTER = "2027-01-05T00:00:00.000Z";

  /** One person per case: the row the old rollover made (no recorded limit) and last year's. */
  const cases = [
    { who: "right", carried: 3, closing: 3, changed: BEFORE, typed: false },
    { who: "cancelled", carried: 2, closing: 3, changed: AFTER, typed: false },
    { who: "typed", carried: 8, closing: 3, changed: AFTER, typed: true },
    {
      who: "typed-quiet",
      carried: 8,
      closing: 3,
      changed: BEFORE,
      typed: true,
    },
  ];

  test("records the limit and corrects only what last year's changes left wrong", async () => {
    const fake = fakeDb(
      {
        leave_balances: cases.flatMap((c) => [
          {
            id: `old-${c.who}`,
            employee_id: c.who,
            code_id: "cl",
            year: 2026,
            carried_forward_days: 0,
            accrued_days: c.closing,
            used_days: 0,
            updated_at: c.changed,
          },
          {
            id: c.who,
            employee_id: c.who,
            code_id: "cl",
            year: 2027,
            carried_forward_days: c.carried,
            accrued_days: 0,
            used_days: 0,
            carry_limit: null,
            created_at: ROLLED,
            updated_at: ROLLED,
          },
        ]),
        audit_logs: cases
          .filter((c) => c.typed)
          .map((c) => ({
            action: "leave_balance_adjusted",
            entity_id: c.who,
            metadata: {
              before: { carried_forward_days: 3 },
              after: { carried_forward_days: c.carried },
            },
          })),
        employees: [
          ...cases.map((c) => ({ id: c.who, name: c.who, active: true })),
          { id: "hr", user_id: "u-hr", active: true, status: "active" },
        ],
        attendance_codes: [
          { id: "cl", short_code: "CL", label: "Casual Leave" },
        ],
        leave_rules: [{ code_id: "cl", team_id: null, max_carry_forward: 3 }],
        salary_rules: [],
        user_roles: [{ user_id: "u-hr", role: "hr_admin" }],
      },
      // The rows exist already, so the database's rollover creates none.
      { rpc: async () => ({ data: 0, error: null }) },
    );

    await rolloverAnnualBalances(fake.client as never, 2026, 2027);

    const rows = fake.tables["leave_balances"]!.filter(
      (r) => r["year"] === 2027,
    );
    expect(
      Object.fromEntries(rows.map((r) => [r["id"], r["carried_forward_days"]])),
    ).toEqual({ right: 3, cancelled: 3, typed: 3, "typed-quiet": 8 });
    expect(rows.map((r) => r["carry_limit"])).toEqual([3, 3, 3, 3]);
    // HR hears about both figures that moved, and nothing else.
    const notices = fake.tables["notifications"] ?? [];
    expect(notices).toHaveLength(2);
  });
});
