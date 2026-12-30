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
