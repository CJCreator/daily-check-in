import { describe, expect, test } from "bun:test";

import { accrueMonthlyLeaveBalances } from "@/lib/leave-balance.server";
import { fakeDb, type Row } from "./job-fakes";

/** accrue_leave_slot as migration 0080 defines it: claim the month, add, then cap at the quota. */
function run(accrued: number, joinDate: string | null = null) {
  const balance: Row = {
    id: "b",
    employee_id: "emp-1",
    code_id: "cl",
    year: 2026,
    carried_forward_days: 0,
    accrued_days: accrued,
    used_days: 0,
  };
  const claimed = new Set<number>();
  const fake = fakeDb(
    {
      leave_balances: [balance],
      employees: [{ id: "emp-1", active: true, join_date: joinDate }],
      leave_rules: [
        {
          code_id: "cl",
          team_id: null,
          monthly_allowance: 1,
          annual_quota: 12,
        },
      ],
    },
    {
      rpc: async (args) => {
        if (claimed.has(args["p_month"])) return { data: false, error: null };
        claimed.add(args["p_month"]);
        const quota = args["p_annual_quota"];
        const next = Number(balance["accrued_days"]) + Number(args["p_amount"]);
        balance["accrued_days"] =
          quota === null ? next : Math.min(next, Number(quota));
        return { data: true, error: null };
      },
    },
  );
  return {
    balance,
    credit: () => accrueMonthlyLeaveBalances(fake.client as never, 2026, 6),
  };
}

describe("the monthly leave credit", () => {
  test("never cuts a balance already above the yearly quota", async () => {
    const { balance, credit } = run(20);
    await credit();
    expect(balance["accrued_days"]).toBe(20);
  });

  test("still stops new credit at the quota", async () => {
    const { balance, credit } = run(11.5);
    await credit();
    expect(balance["accrued_days"]).toBe(12);
  });

  test("a mid-month joiner is credited pro rata, once, however often it runs", async () => {
    const { balance, credit } = run(0, "2026-06-16");
    await credit();
    await credit();
    expect(balance["accrued_days"]).toBe(0.5);
  });
});
