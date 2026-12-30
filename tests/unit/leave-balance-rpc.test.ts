import { describe, expect, it } from "bun:test";
import {
  expireStaleCompOffCredits,
  rolloverAnnualBalances,
} from "@/lib/leave-balance.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

type Db = Parameters<typeof rolloverAnnualBalances>[0];
type RpcAnswer = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

/** The fixture database, with one RPC answered by `answer`; every other RPC goes to the fixture. */
function withRpc(db: InMemoryTestDatabase, fn: string, answer: RpcAnswer): Db {
  return {
    ...db.createClient(),
    rpc: async (name: string, args: Record<string, unknown>) =>
      name === fn ? answer : db.callRpc(name, args),
  } as unknown as Db;
}

const DENIED: RpcAnswer = {
  data: null,
  error: { code: "42501", message: "denied" },
};
const MISSING: RpcAnswer = {
  data: null,
  error: {
    code: "PGRST202",
    message:
      "Could not find the function public.rollover_leave_balances(p_from_year, p_to_year) in the schema cache",
  },
};

function rolloverSeed() {
  const db = new InMemoryTestDatabase();
  db.tables.employees = [{ id: "e1", active: true, team_id: null }];
  db.tables.attendance_codes = [{ id: "cl", short_code: "CL" }];
  db.tables.leave_rules = [
    {
      id: "r",
      code_id: "cl",
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 3,
    },
  ];
  // Closing 2026 balance: 0 + 8 - 1 = 7, so the cap of 3 applies.
  db.tables.leave_balances = [
    {
      id: "b-2026",
      employee_id: "e1",
      code_id: "cl",
      year: 2026,
      carried_forward_days: 0,
      accrued_days: 8,
      used_days: 1,
    },
  ];
  return db;
}

function expirySeed() {
  const db = new InMemoryTestDatabase();
  db.tables.comp_off_credits = [
    {
      id: "c1",
      employee_id: "e1",
      code_id: "ccl",
      date: "2026-01-03",
      status: "approved",
      expires_on: "2026-04-03",
      created_at: "2026-01-03T10:00:00Z",
    },
  ];
  db.tables.leave_balances = [
    {
      id: "b-ccl",
      employee_id: "e1",
      code_id: "ccl",
      year: 2026,
      carried_forward_days: 0,
      accrued_days: 3,
      used_days: 0,
    },
  ];
  return db;
}

describe("annual rollover: set-based function", () => {
  it("uses the count the function returns and writes no rows itself", async () => {
    const db = rolloverSeed();
    const client = withRpc(db, "rollover_leave_balances", {
      data: 7,
      error: null,
    });
    const result = await rolloverAnnualBalances(client, 2026, 2027);
    expect(result.processed).toBe(7);
    expect(db.tables.leave_balances.map((b) => b.year)).toEqual([2026]);
  });

  it("falls back to the per-employee path when the function is not deployed yet", async () => {
    const db = rolloverSeed();
    const client = withRpc(db, "rollover_leave_balances", MISSING);
    const result = await rolloverAnnualBalances(client, 2026, 2027);
    expect(result.processed).toBe(1);
    const next = db.tables.leave_balances.find((b) => b.year === 2027);
    expect(next?.carried_forward_days).toBe(3);
  });

  it("refuses a real error and writes no row", async () => {
    const db = rolloverSeed();
    const client = withRpc(db, "rollover_leave_balances", DENIED);
    await expect(rolloverAnnualBalances(client, 2026, 2027)).rejects.toThrow();
    expect(db.tables.leave_balances.some((b) => b.year === 2027)).toBe(false);
  });
});

describe("comp-off expiry: set-based function", () => {
  it("returns the function's counts and changes nothing itself", async () => {
    const db = expirySeed();
    const client = withRpc(db, "expire_stale_comp_off_credits", {
      data: { expiredCount: 4, decrementedDays: 2.5 },
      error: null,
    });
    const result = await expireStaleCompOffCredits(client, "2026-06-01");
    expect(result).toEqual({ expiredCount: 4, decrementedDays: 2.5 });
    expect(db.tables.comp_off_credits[0]?.status).toBe("approved");
    expect(db.tables.leave_balances[0]?.accrued_days).toBe(3);
  });

  it("falls back to the per-credit path when the function is not deployed yet", async () => {
    const db = expirySeed();
    const client = withRpc(db, "expire_stale_comp_off_credits", MISSING);
    const result = await expireStaleCompOffCredits(client, "2026-06-01");
    expect(result).toEqual({ expiredCount: 1, decrementedDays: 1 });
    expect(db.tables.comp_off_credits[0]?.status).toBe("expired");
    expect(db.tables.leave_balances[0]?.accrued_days).toBe(2);
  });

  it("refuses a real error and changes no credit or balance", async () => {
    const db = expirySeed();
    const client = withRpc(db, "expire_stale_comp_off_credits", DENIED);
    await expect(
      expireStaleCompOffCredits(client, "2026-06-01"),
    ).rejects.toThrow();
    expect(db.tables.comp_off_credits[0]?.status).toBe("approved");
    expect(db.tables.leave_balances[0]?.accrued_days).toBe(3);
  });
});
