import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as bunTest from "bun:test";

import { decide } from "@/lib/leave-approval.server";
import {
  accrueMonthlyLeaveBalances,
  rolloverAnnualBalances,
} from "@/lib/leave-balance.server";
import type { Role } from "@/lib/roles";
import { fakeDb, NOTHING_MOVED, type Row } from "./job-fakes";

// These cases are December work on next year's row, made before that year begins.
const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};
beforeEach(() => setSystemTime(new Date("2026-12-30T06:00:00Z")));
afterEach(() => setSystemTime());

const balance = (
  year: number,
  carried: number,
  accrued: number,
  used = 0,
): Row => ({
  id: `b-${year}`,
  employee_id: "emp-1",
  code_id: "cl",
  year,
  carried_forward_days: carried,
  accrued_days: accrued,
  used_days: used,
});

function db(balances: Row[], audit: Row[] = []) {
  return fakeDb(
    {
      leave_balances: balances,
      audit_logs: audit,
      employees: [
        { id: "emp-1", name: "Asha", team_id: null, active: true },
        { id: "emp-hr", name: "HR", team_id: null, active: false },
      ],
      attendance_codes: [{ id: "cl", short_code: "CL", label: "Casual Leave" }],
      leave_rules: [
        {
          code_id: "cl",
          team_id: null,
          monthly_allowance: 1,
          annual_quota: 12,
          max_carry_forward: 3,
        },
      ],
      salary_rules: [],
      user_roles: [],
      leave_requests: [
        {
          id: "req-1",
          employee_id: "emp-1",
          code_id: "cl",
          date: "2026-12-28",
          slot: "full_day",
          status: "pending",
          request_kind: "leave",
          chain_id: null,
        },
      ],
    },
    {
      rpc: async (args) => ({
        data: args["p_from_year"] ? 0 : true,
        error: null,
      }),
    },
  );
}

const carried = (fake: ReturnType<typeof db>) =>
  Number(
    fake.tables["leave_balances"]!.find((r) => r["year"] === 2027)![
      "carried_forward_days"
    ],
  );

const handEdit = {
  action: "leave_balance_adjusted",
  entity_id: "b-2027",
  metadata: {
    before: { carried_forward_days: 3 },
    after: { carried_forward_days: 8 },
  },
};

describe("next year's carried leave stays in step", () => {
  test("approving December leave after the rollover lowers the carry", async () => {
    const fake = db([balance(2026, 0, 3), balance(2027, 3, 0)]);
    const flow = {
      loadStages: async () => [],
      callTransition: async () => {
        // What transition_request does to the 2026 row.
        fake.tables["leave_balances"]![0]!["used_days"] = 1;
        return { ...NOTHING_MOVED, status: "approved" };
      },
      notifyAfterTransition: async () => true,
    };
    await decide(
      fake.client as never,
      flow,
      { requestId: "req-1", action: "approve", comment: null },
      { employeeId: "emp-hr", roles: ["hr_admin"] as Role[] },
    );
    expect(carried(fake)).toBe(2);
  });

  test("the rollover refreshes a row an early application froze too low", async () => {
    const fake = db([balance(2026, 0, 3), balance(2027, 1, 0)]);
    await rolloverAnnualBalances(fake.client as never, 2026, 2027);
    expect(carried(fake)).toBe(3);
  });

  // Owner's rule: the recalculated figure replaces one HR typed, with a notice.
  test("the rollover replaces a hand figure when last year changed", async () => {
    const fake = db([balance(2026, 0, 2), balance(2027, 8, 0)], [handEdit]);
    await rolloverAnnualBalances(fake.client as never, 2026, 2027);
    expect(carried(fake)).toBe(2);
  });

  test("January's credit run leaves a hand figure alone", async () => {
    const fake = db([balance(2026, 0, 2), balance(2027, 8, 0)], [handEdit]);
    await accrueMonthlyLeaveBalances(fake.client as never, 2027, 1);
    expect(carried(fake)).toBe(8);
  });

  test("a December credit updates an existing next-year row", async () => {
    const fake = db([balance(2026, 0, 2), balance(2027, 2, 0)]);
    const rpc = fake.client.rpc;
    fake.client.rpc = async (name, args) => {
      if (name === "accrue_leave_slot") {
        fake.tables["leave_balances"]![0]!["accrued_days"] = 3;
      }
      return rpc(name, args);
    };
    await accrueMonthlyLeaveBalances(fake.client as never, 2026, 12);
    expect(carried(fake)).toBe(3);
  });

  test("January's credit run repairs a row rolled over before this shipped", async () => {
    const fake = db([balance(2026, 0, 2), balance(2027, 3, 0)]);
    await accrueMonthlyLeaveBalances(fake.client as never, 2027, 1);
    expect(carried(fake)).toBe(2);
  });
});
