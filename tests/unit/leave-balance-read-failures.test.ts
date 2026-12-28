/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "bun:test";
import {
  accrueMonthlyLeaveBalances,
  getOrInitializeLeaveBalance,
  rolloverAnnualBalances,
} from "@/lib/leave-balance.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

type Db = Parameters<typeof rolloverAnnualBalances>[0];

function asDb(db: InMemoryTestDatabase): Db {
  return db.createClient() as unknown as Db;
}

/** Wraps a fake client so every select on `table` resolves { data: null, error }. */
function failReads(client: Db, table: string): Db {
  const broken: any = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === "then"
          ? (ok: (v: unknown) => unknown) =>
              ok({ data: null, error: { message: "boom" } })
          : () => broken,
    },
  );
  const real = client as any;
  return new Proxy(real, {
    get(target, key) {
      if (key !== "from") return target[key];
      return (name: string) => {
        const query = target.from(name);
        if (name !== table) return query;
        return new Proxy(query, {
          get(q, k) {
            if (k === "select") return () => broken;
            const value = q[k];
            return typeof value === "function" ? value.bind(q) : value;
          },
        });
      };
    },
  }) as Db;
}

/** Fails accrue_leave_slot for matching calls, `failures` times in total. */
function rpcFailing(
  db: InMemoryTestDatabase,
  shouldFail: (args: Record<string, unknown>) => boolean,
  failures = Number.POSITIVE_INFINITY,
): Db {
  let left = failures;
  return {
    ...asDb(db),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "accrue_leave_slot" && left > 0 && shouldFail(args)) {
        left -= 1;
        return { data: null, error: { message: "rpc down" } };
      }
      return db.callRpc(name, args);
    },
  } as unknown as Db;
}

/** Employees e1..., each with a 2026 CL balance (accrued 6, used 1) and a 1.5/month CL rule, cap 5. */
function seed(ids: string[] = ["e1"]) {
  const db = new InMemoryTestDatabase();
  db.tables.employees = ids.map((id) => ({
    id,
    active: true,
    team_id: null,
    join_date: "2020-01-01",
  }));
  db.tables.attendance_codes = [{ id: "cl", short_code: "CL" }];
  db.tables.leave_rules = [
    {
      id: "r",
      code_id: "cl",
      team_id: null,
      monthly_allowance: 1.5,
      annual_quota: 18,
      max_carry_forward: 5,
    },
  ];
  db.tables.leave_balances = ids.map((id) => ({
    id: `b-${id}`,
    employee_id: id,
    code_id: "cl",
    year: 2026,
    carried_forward_days: 0,
    accrued_days: 6,
    used_days: 1,
  }));
  return db;
}

function rowsFor(db: InMemoryTestDatabase, year: number) {
  return db.tables.leave_balances.filter((b) => b.year === year);
}

describe("leave balance: a failed read never becomes a silent wrong result", () => {
  it("accrual rejects when leave_rules cannot be read, and writes nothing", async () => {
    const db = seed();
    await expect(
      accrueMonthlyLeaveBalances(failReads(asDb(db), "leave_rules"), 2027, 1),
    ).rejects.toThrow();
    expect(db.tables.leave_accrual_log ?? []).toEqual([]);
    expect(rowsFor(db, 2027)).toEqual([]);
  });

  it("balance read failure rejects instead of creating a zero-carry row", async () => {
    const db = seed();
    await expect(
      getOrInitializeLeaveBalance(
        failReads(asDb(db), "leave_balances"),
        "e1",
        2027,
        "cl",
      ),
    ).rejects.toThrow();
    expect(rowsFor(db, 2027)).toEqual([]);
  });

  it("rollover rejects when leave_rules cannot be read, and writes no row", async () => {
    const db = seed();
    await expect(
      rolloverAnnualBalances(failReads(asDb(db), "leave_rules"), 2026, 2027),
    ).rejects.toThrow();
    expect(rowsFor(db, 2027)).toEqual([]);
  });

  it("accrual rejects when the CL code cannot be read (no leave_rules), instead of reporting 0", async () => {
    const db = seed();
    db.tables.leave_rules = [];
    const result = accrueMonthlyLeaveBalances(
      failReads(asDb(db), "attendance_codes"),
      2027,
      1,
    );
    await expect(result).rejects.toThrow();
    expect(rowsFor(db, 2027)).toEqual([]);
  });

  it("one failing credit does not stop the others, and the job reports it", async () => {
    const db = seed(["e1", "e2"]);
    const client = rpcFailing(db, (args) => args.p_employee_id === "e1");
    await expect(accrueMonthlyLeaveBalances(client, 2027, 1)).rejects.toThrow(
      "1 of 2",
    );
    const e2 = rowsFor(db, 2027).find((b) => b.employee_id === "e2");
    expect(e2?.accrued_days).toBe(1.5);
  });

  it("a credit that fails once is retried and the job succeeds", async () => {
    const db = seed(["e1", "e2"]);
    const client = rpcFailing(db, (args) => args.p_employee_id === "e1", 1);
    const result = await accrueMonthlyLeaveBalances(client, 2027, 1);
    expect(result.processed).toBe(2);
  });

  it("names the employees whose credit failed", async () => {
    const db = seed(["e1", "e2"]);
    const client = rpcFailing(db, (args) => args.p_employee_id === "e1");
    await expect(accrueMonthlyLeaveBalances(client, 2027, 1)).rejects.toThrow(
      "Employees: e1.",
    );
  });

  it("gives up in a long outage, so the failure can still be recorded", async () => {
    const people = Array.from({ length: 30 }, (_, i) => `e${i + 1}`);
    const db = seed(people);
    let calls = 0;
    const client = rpcFailing(db, () => {
      calls += 1;
      return true;
    });
    const realNow = Date.now;
    let clock = realNow();
    // Every look at the clock is 14 seconds later, like a read that times out.
    Date.now = () => (clock += 14_000);
    try {
      await expect(accrueMonthlyLeaveBalances(client, 2027, 1)).rejects.toThrow(
        "30 of 30",
      );
    } finally {
      Date.now = realNow;
    }
    expect(calls).toBeLessThan(15);
  });

  it("many quick failures do not stop the people after them", async () => {
    const people = Array.from({ length: 12 }, (_, i) => `e${i + 1}`);
    const db = seed(people);
    const client = rpcFailing(db, (args) => args.p_employee_id !== "e12");
    await expect(accrueMonthlyLeaveBalances(client, 2027, 1)).rejects.toThrow(
      "11 of 12",
    );
    const last = rowsFor(db, 2027).find((b) => b.employee_id === "e12");
    expect(last?.accrued_days).toBe(1.5);
  });

  it("one employee's quick failures late in a long run do not stop the rest", async () => {
    const people = Array.from(
      { length: 12 },
      (_, i) => `e${String(i + 1).padStart(2, "0")}`,
    );
    const db = seed(people);
    // Several leave codes per person, so one person alone fails many times in a row.
    for (let i = 2; i <= 6; i++) {
      db.tables["attendance_codes"]?.push({
        ...db.tables["attendance_codes"]?.[0],
        id: `cl${i}`,
        short_code: `CL${i}`,
      });
      db.tables["leave_rules"]?.push({
        ...db.tables["leave_rules"]?.[0],
        id: `rule${i}`,
        code_id: `cl${i}`,
      });
    }
    const realNow = Date.now;
    let clock = realNow();
    Date.now = () => clock;
    // A slow but healthy run: far more than a minute has passed before e10, who fails at once.
    const client = rpcFailing(db, (args) => {
      if (args.p_employee_id === "e10") return true;
      clock += 3_000;
      return false;
    });
    try {
      await expect(accrueMonthlyLeaveBalances(client, 2027, 1)).rejects.toThrow(
        "6 of 72",
      );
    } finally {
      Date.now = realNow;
    }
    const credited = rowsFor(db, 2027).filter((b) => b.accrued_days === 1.5);
    expect(credited.filter((b) => b.employee_id === "e12")).toHaveLength(6);
  });

  it("slow failures in the first pass do not cut the retry short", async () => {
    // e1 to e5 always fail slowly at the end of the first pass; e6 fails once, last of all.
    const people = ["e1", "e2", "e3", "e4", "e5", "e6"];
    const db = seed(people);
    const realNow = Date.now;
    let clock = realNow();
    Date.now = () => clock;
    let e6Failed = false;
    const client = rpcFailing(db, (args) => {
      if (args.p_employee_id !== "e6") {
        clock += 8_000;
        return true;
      }
      if (e6Failed) return false;
      e6Failed = true;
      return true;
    });
    try {
      await expect(accrueMonthlyLeaveBalances(client, 2027, 1)).rejects.toThrow(
        "5 of 6",
      );
    } finally {
      Date.now = realNow;
    }
    const e6 = rowsFor(db, 2027).find((b) => b.employee_id === "e6");
    expect(e6?.accrued_days).toBe(1.5);
  });

  it("control: a clean run carries 5 days and credits 1.5, and a second run credits nothing", async () => {
    const db = seed();
    const first = await accrueMonthlyLeaveBalances(asDb(db), 2027, 1);
    expect(first).toEqual({ processed: 1, skipped: 0 });
    const row = rowsFor(db, 2027)[0];
    expect(row?.carried_forward_days).toBe(5);
    expect(row?.accrued_days).toBe(1.5);

    const second = await accrueMonthlyLeaveBalances(asDb(db), 2027, 1);
    expect(second).toEqual({ processed: 0, skipped: 1 });
  });
});
