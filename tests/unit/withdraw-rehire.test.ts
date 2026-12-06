/**
 * Wave 4 item 5: Resignation Withdrawal, Rehire and resend invite (CONTEXT.md).
 *
 * The cores take the database client and the audit writer, so these tests run them against a
 * small in-memory fake that mirrors the parts of Postgres that matter here: the settled-settlement
 * lock (0019/0102), conditional updates, and whether migration 0130's column exists.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  WITHDRAW_ALREADY_FINALISED,
  WITHDRAW_NOTHING_PENDING,
  WITHDRAW_REASON_REQUIRED,
  isPendingExitStatus,
  withdrawPendingExit,
} from "@/lib/offboarding.server";
import { resetLeaveBalancesForRehire } from "@/lib/leave-balance.server";
import {
  REHIRE_ANONYMISED,
  REHIRE_NEEDS_MIGRATION,
  REHIRE_NOT_FORMER,
  currentServiceStartDate,
  rehireFormerEmployee,
} from "@/lib/onboarding.server";

type Row = Record<string, unknown>;
type Filter =
  | { op: "eq" | "neq"; field: string; val: unknown }
  | { op: "in"; field: string; val: unknown[] };
type QueryResult = { data: Row[] | null; error: { message: string } | null };
type Chain = {
  select: () => Chain;
  update: (values: Row) => Chain;
  delete: () => Chain;
  eq: (field: string, val: unknown) => Chain;
  neq: (field: string, val: unknown) => Chain;
  in: (field: string, val: unknown[]) => Chain;
  maybeSingle: () => Promise<{ data: Row | null; error: QueryResult["error"] }>;
  then: PromiseLike<QueryResult>["then"];
};
type LeaveChain = {
  select: () => LeaveChain;
  delete: () => LeaveChain;
  insert: (v: Row | Row[]) => LeaveChain;
  eq: (f: string, v: unknown) => LeaveChain;
  is: () => LeaveChain;
  maybeSingle: () => Promise<{ data: Row | null; error: null }>;
  then: PromiseLike<{ data: Row[] | null; error: null }>["then"];
};
type AuditEntry = {
  action: string;
  actorUserId: string;
  metadata: Row & {
    reason: string;
    previous: { lastWorkingDay: string };
    cancelledClearances: unknown[];
  };
};

function makeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {
    employees: [],
    fnf_settlements: [],
    fnf_clearances: [],
    ...structuredClone(seed),
  };
  const authCalls: { userId: string; ban: string }[] = [];
  let failUnban = false;
  let failSettlementDelete = false;

  const matches = (row: Row, filters: Filter[]) =>
    filters.every((f) =>
      f.op === "in"
        ? f.val.includes(row[f.field])
        : f.op === "eq"
          ? row[f.field] === f.val
          : row[f.field] !== f.val,
    );

  function from(table: string) {
    let action: "select" | "update" | "delete" = "select";
    let payload: Row = {};
    const filters: Filter[] = [];
    const run = () => {
      const rows = tables[table] ?? [];
      const hit = rows.filter((r) => matches(r, filters));
      if (action === "select") {
        return { data: hit.map((r) => ({ ...r })), error: null };
      }
      if (
        table === "fnf_settlements" &&
        hit.some((r) => r.status === "settled")
      ) {
        return {
          data: null,
          error: {
            message: "Settled F&F separation records are permanently locked",
          },
        };
      }
      if (action === "delete") {
        if (table === "fnf_settlements" && failSettlementDelete)
          return { data: null, error: { message: "lock refused" } };
        tables[table] = rows.filter((r) => !matches(r, filters));
        return { data: null, error: null };
      }
      for (const r of hit) Object.assign(r, payload);
      return { data: hit.map((r) => ({ id: r.id })), error: null };
    };
    const chain: Chain = {
      select: () => chain,
      update: (values: Row) => {
        action = "update";
        payload = values;
        return chain;
      },
      delete: () => {
        action = "delete";
        return chain;
      },
      eq: (field: string, val: unknown) => {
        filters.push({ op: "eq", field, val });
        return chain;
      },
      neq: (field: string, val: unknown) => {
        filters.push({ op: "neq", field, val });
        return chain;
      },
      in: (field: string, val: unknown[]) => {
        filters.push({ op: "in", field, val });
        return chain;
      },
      maybeSingle: async () => {
        const res = run();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return chain;
  }

  const db = {
    from,
    auth: {
      admin: {
        updateUserById: async (
          userId: string,
          attrs: { ban_duration: string },
        ) => {
          if (failUnban && attrs.ban_duration === "none")
            return { data: null, error: { message: "auth down" } };
          authCalls.push({ userId, ban: attrs.ban_duration });
          return { data: { user: { id: userId } }, error: null };
        },
      },
    },
  };
  return {
    db,
    tables,
    authCalls,
    setFailUnban: (v: boolean) => {
      failUnban = v;
    },
    setFailSettlementDelete: (v: boolean) => {
      failSettlementDelete = v;
    },
  };
}

function auditSpy() {
  const entries: AuditEntry[] = [];
  const audit = async (_db: unknown, entry: unknown) => {
    // The writer hands over the audit row untyped; this spy expects the withdrawal shape.
    entries.push(entry as AuditEntry);
  };
  return { entries, audit };
}

const failingAudit = async () => {
  throw new Error("Audit log write failed.");
};

const pendingEmployee = {
  id: "e1",
  name: "Asha Rao",
  user_id: "u1",
  active: true,
  status: "active",
  join_date: "2022-04-01",
  offboarding_status: "clearance_pending",
  resignation_date: "2026-10-01",
  last_working_day: "2026-11-30",
  exit_date: "2026-11-30",
  exit_reason: "Resigned",
};

describe("Resignation Withdrawal", () => {
  it("knows which statuses are a pending exit", () => {
    expect(isPendingExitStatus("notice_period")).toBe(true);
    expect(isPendingExitStatus("clearance_pending")).toBe(true);
    expect(isPendingExitStatus("settlement_drafted")).toBe(true);
    expect(isPendingExitStatus("active")).toBe(false);
    expect(isPendingExitStatus("alumni")).toBe(false);
  });

  it("returns the employee to active, cancels the draft and clearances, and audits the reason", async () => {
    const { db, tables } = makeDb({
      employees: [pendingEmployee],
      fnf_settlements: [
        {
          id: "s1",
          employee_id: "e1",
          status: "draft",
          last_working_day: "2026-11-30",
          net_settlement: 50000,
        },
      ],
      fnf_clearances: [
        {
          id: "c1",
          settlement_id: "s1",
          checkpoint_name: "IT",
          status: "cleared",
        },
        {
          id: "c2",
          settlement_id: "s1",
          checkpoint_name: "Finance",
          status: "pending",
        },
        {
          id: "c9",
          settlement_id: "other",
          checkpoint_name: "IT",
          status: "pending",
        },
      ],
    });
    const { entries, audit } = auditSpy();

    const res = await withdrawPendingExit(
      db,
      {
        employeeId: "e1",
        reason: "  Changed their mind  ",
        actorUserId: "hr-1",
      },
      audit,
    );

    expect(res.cancelledSettlementIds).toEqual(["s1"]);
    const emp = tables.employees[0];
    expect(emp.offboarding_status).toBe("active");
    expect(emp.last_working_day).toBeNull();
    expect(emp.exit_date).toBeNull();
    expect(emp.resignation_date).toBeNull();
    expect(emp.exit_reason).toBeNull();
    expect(tables.fnf_settlements).toHaveLength(0);
    expect(tables.fnf_clearances.map((c) => c.id)).toEqual(["c9"]);

    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe("resignation_withdrawn");
    expect(entries[0].actorUserId).toBe("hr-1");
    expect(entries[0].metadata.reason).toBe("Changed their mind");
    expect(entries[0].metadata.previous.lastWorkingDay).toBe("2026-11-30");
    expect(entries[0].metadata.cancelledClearances).toHaveLength(2);
  });

  it("requires a reason", async () => {
    const { db } = makeDb({ employees: [pendingEmployee] });
    await expect(
      withdrawPendingExit(
        db,
        { employeeId: "e1", reason: " ok ", actorUserId: "hr-1" },
        auditSpy().audit,
      ),
    ).rejects.toThrow(WITHDRAW_REASON_REQUIRED);
  });

  it("is refused once the settlement is finalised", async () => {
    const { db, tables } = makeDb({
      employees: [
        { ...pendingEmployee, offboarding_status: "alumni", active: false },
      ],
      fnf_settlements: [
        {
          id: "s1",
          employee_id: "e1",
          status: "settled",
          last_working_day: "2026-11-30",
        },
      ],
    });
    await expect(
      withdrawPendingExit(
        db,
        { employeeId: "e1", reason: "Changed mind", actorUserId: "hr-1" },
        auditSpy().audit,
      ),
    ).rejects.toThrow(WITHDRAW_ALREADY_FINALISED);
    expect(tables.fnf_settlements).toHaveLength(1);
  });

  it("is refused when a settled row exists for the same exit even if the status lags", async () => {
    const { db, tables } = makeDb({
      employees: [pendingEmployee],
      fnf_settlements: [
        {
          id: "s1",
          employee_id: "e1",
          status: "settled",
          last_working_day: "2026-11-30",
        },
      ],
    });
    await expect(
      withdrawPendingExit(
        db,
        { employeeId: "e1", reason: "Changed mind", actorUserId: "hr-1" },
        auditSpy().audit,
      ),
    ).rejects.toThrow(WITHDRAW_ALREADY_FINALISED);
    expect(tables.employees[0].offboarding_status).toBe("clearance_pending");
  });

  it("is refused for someone with no pending exit", async () => {
    const { db } = makeDb({
      employees: [{ ...pendingEmployee, offboarding_status: "active" }],
    });
    await expect(
      withdrawPendingExit(
        db,
        { employeeId: "e1", reason: "Changed mind", actorUserId: "hr-1" },
        auditSpy().audit,
      ),
    ).rejects.toThrow(WITHDRAW_NOTHING_PENDING);
  });

  it("fails when the audit row cannot be written", async () => {
    const { db } = makeDb({ employees: [pendingEmployee] });
    await expect(
      withdrawPendingExit(
        db,
        { employeeId: "e1", reason: "Changed mind", actorUserId: "hr-1" },
        failingAudit,
      ),
    ).rejects.toThrow("Audit log write failed.");
  });

  it("keeps the clearance sign-offs and the exit when the settlement cannot be removed", async () => {
    const { db, tables, setFailSettlementDelete } = makeDb({
      employees: [pendingEmployee],
      fnf_settlements: [
        {
          id: "s1",
          employee_id: "e1",
          status: "draft",
          last_working_day: "2026-11-30",
        },
      ],
      fnf_clearances: [
        {
          id: "c1",
          settlement_id: "s1",
          checkpoint_name: "IT",
          status: "cleared",
        },
      ],
    });
    setFailSettlementDelete(true);
    await expect(
      withdrawPendingExit(
        db,
        { employeeId: "e1", reason: "Changed mind", actorUserId: "hr-1" },
        auditSpy().audit,
      ),
    ).rejects.toThrow("Could not cancel the draft settlement.");
    expect(tables.fnf_clearances).toHaveLength(1);
    expect(tables.fnf_settlements).toHaveLength(1);
    expect(tables.employees[0].offboarding_status).toBe("clearance_pending");
  });
});

const formerEmployee = {
  id: "e2",
  name: "Ravi Kumar",
  email: "ravi@example.com",
  user_id: "u2",
  active: false,
  status: "active",
  is_archived: false,
  deleted_at: null,
  join_date: "2020-01-15",
  offboarding_status: "settled_and_archived",
  resignation_date: "2025-05-01",
  last_working_day: "2025-06-30",
  exit_date: "2025-06-30",
  exit_reason: "Resigned",
  alumni_access_until: "2025-09-28T00:00:00.000Z",
  service_start_date: null,
  rehired_at: null,
};

describe("Rehire", () => {
  it("reactivates the original record, keeps the join date, records the new service start and lifts the ban", async () => {
    const { db, tables, authCalls } = makeDb({
      employees: [formerEmployee],
      fnf_settlements: [{ id: "s0", employee_id: "e2", status: "settled" }],
    });
    const { entries, audit } = auditSpy();

    const res = await rehireFormerEmployee(
      db,
      {
        employeeId: "e2",
        serviceStartDate: "2026-12-01",
        actorUserId: "hr-1",
        reason: "Rejoining",
      },
      audit,
    );

    expect(res.serviceStartDate).toBe("2026-12-01");
    expect(res.needsInvite).toBe(false);
    const emp = tables.employees[0];
    expect(emp.id).toBe("e2");
    expect(emp.active).toBe(true);
    expect(emp.offboarding_status).toBe("active");
    expect(emp.join_date).toBe("2020-01-15");
    expect(emp.service_start_date).toBe("2026-12-01");
    expect(typeof emp.rehired_at).toBe("string");
    expect(emp.exit_date).toBeNull();
    expect(emp.last_working_day).toBeNull();
    expect(emp.alumni_access_until).toBeNull();
    expect(authCalls).toEqual([{ userId: "u2", ban: "none" }]);
    // History stays: the finalised settlement is untouched.
    expect(tables.fnf_settlements).toHaveLength(1);

    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe("employee_rehired");
    expect(entries[0].actorUserId).toBe("hr-1");
    expect(entries[0].metadata.originalJoinDate).toBe("2020-01-15");
    expect(entries[0].metadata.previousExitDate).toBe("2025-06-30");
  });

  it("gratuity and tenure for the new stint count from the new service start", () => {
    expect(
      currentServiceStartDate({
        join_date: "2020-01-15",
        service_start_date: "2026-12-01",
      }),
    ).toBe("2026-12-01");
    expect(
      currentServiceStartDate({
        join_date: "2020-01-15",
        service_start_date: null,
      }),
    ).toBe("2020-01-15");
    expect(currentServiceStartDate({ join_date: "2020-01-15" })).toBe(
      "2020-01-15",
    );
  });

  it("is refused before migration 0130 and changes nothing", async () => {
    const {
      service_start_date: _s,
      rehired_at: _r,
      ...beforeMigration
    } = formerEmployee;
    const { db, tables, authCalls } = makeDb({ employees: [beforeMigration] });
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2026-12-01",
          actorUserId: "hr-1",
        },
        auditSpy().audit,
      ),
    ).rejects.toThrow(REHIRE_NEEDS_MIGRATION);
    expect(tables.employees[0].active).toBe(false);
    expect(authCalls).toHaveLength(0);
  });

  it("is refused for an anonymised record when that column exists", async () => {
    const { db } = makeDb({
      employees: [{ ...formerEmployee, anonymised_at: "2026-01-01T00:00:00Z" }],
    });
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2026-12-01",
          actorUserId: "hr-1",
        },
        auditSpy().audit,
      ),
    ).rejects.toThrow(REHIRE_ANONYMISED);
  });

  it("is refused for someone who has not left", async () => {
    const { db } = makeDb({
      employees: [
        {
          ...formerEmployee,
          active: true,
          offboarding_status: "notice_period",
        },
      ],
    });
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2026-12-01",
          actorUserId: "hr-1",
        },
        auditSpy().audit,
      ),
    ).rejects.toThrow(REHIRE_NOT_FORMER);
  });

  it("needs a new service start after the last working day", async () => {
    const { db } = makeDb({ employees: [formerEmployee] });
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2025-06-30",
          actorUserId: "hr-1",
        },
        auditSpy().audit,
      ),
    ).rejects.toThrow("must be after their last working day (30 Jun 2025)");
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "not-a-date",
          actorUserId: "hr-1",
        },
        auditSpy().audit,
      ),
    ).rejects.toThrow("A new service start date is required");
  });

  it("changes nothing when sign-in cannot be restored", async () => {
    const { db, tables, setFailUnban } = makeDb({
      employees: [formerEmployee],
    });
    setFailUnban(true);
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2026-12-01",
          actorUserId: "hr-1",
        },
        auditSpy().audit,
      ),
    ).rejects.toThrow("Could not restore this person's sign-in");
    expect(tables.employees[0].active).toBe(false);
    expect(tables.employees[0].offboarding_status).toBe("settled_and_archived");
  });

  it("puts the record back and restores the ban when the audit row fails", async () => {
    const { db, tables, authCalls } = makeDb({ employees: [formerEmployee] });
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2026-12-01",
          actorUserId: "hr-1",
        },
        failingAudit,
      ),
    ).rejects.toThrow("Audit log write failed.");
    const emp = tables.employees[0];
    expect(emp.active).toBe(false);
    expect(emp.offboarding_status).toBe("settled_and_archived");
    expect(emp.exit_date).toBe("2025-06-30");
    expect(emp.service_start_date).toBeNull();
    expect(authCalls.map((c) => c.ban)).toEqual(["none", "876000h"]);
  });

  it("does not re-ban an alumni login on rollback (the alumni window is still open)", async () => {
    const { db, authCalls } = makeDb({
      employees: [{ ...formerEmployee, offboarding_status: "alumni" }],
    });
    await expect(
      rehireFormerEmployee(
        db,
        {
          employeeId: "e2",
          serviceStartDate: "2026-12-01",
          actorUserId: "hr-1",
        },
        failingAudit,
      ),
    ).rejects.toThrow();
    expect(authCalls.map((c) => c.ban)).toEqual(["none"]);
  });
});

describe("Server checks and screen wiring", () => {
  const read = (rel: string) =>
    fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");

  it("rehire.functions.ts is HR-only at company scope and takes the actor from the session", () => {
    const src = read("src/lib/rehire.functions.ts");
    expect(src).toContain("requireSupabaseAuth");
    expect(src).toMatch(/requireOrgPermission\([\s\S]*?"people\.offboard"/);
    expect(src).toMatch(/requireOrgPermission\([\s\S]*?"people\.edit"/);
    expect(src).toContain("actorUserId: context.userId");
    expect(src).not.toMatch(/actorUserId:\s*data\./);
  });

  it("onboarding refuses a former employee's email with a pointer to Rehire", () => {
    const src = read("src/lib/onboarding.server.ts");
    expect(src).toContain("Use Rehire on their existing record");
  });

  it("the people table offers Resend invite on pending rows, and Withdraw and Rehire in the menu", () => {
    const src = read("src/features/employees/EmployeesTable.tsx");
    expect(src).toContain("resendInvitation");
    expect(src).toContain("Resend invite");
    expect(src).toMatch(/employee\.status === "pending"/);
    expect(src).toContain("Withdraw exit…");
    expect(src).toContain("Rehire…");
  });

  it("migration 0130 adds the service start column without touching the email index", () => {
    const sql = read("drizzle/migrations/0130_withdraw_rehire.sql");
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS service_start_date date/);
    expect(sql).not.toMatch(/DROP INDEX/i);
    expect(sql).not.toMatch(/GRANT /);
  });
});

/** Tiny in-memory db with the few calls the leave reset makes. */
function makeLeaveDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = structuredClone(seed);
  function from(table: string) {
    let action: "select" | "delete" | "insert" = "select";
    let inserted: Row[] = [];
    const eqs: [string, unknown][] = [];
    const run = () => {
      tables[table] ??= [];
      if (action === "insert") {
        tables[table].push(...inserted);
        return { data: null, error: null };
      }
      const hit = tables[table].filter((r) =>
        eqs.every(([f, v]) => r[f] === v),
      );
      if (action === "delete") {
        tables[table] = tables[table].filter((r) => !hit.includes(r));
        return { data: null, error: null };
      }
      return { data: hit, error: null };
    };
    const chain: LeaveChain = {
      select: () => chain,
      delete: () => ((action = "delete"), chain),
      insert: (v: Row | Row[]) => (
        (action = "insert"),
        (inserted = Array.isArray(v) ? v : [v]),
        chain
      ),
      eq: (f: string, v: unknown) => (eqs.push([f, v]), chain),
      is: () => chain,
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    };
    return chain;
  }
  return { db: { from }, tables };
}

describe("Rehire leave balances", () => {
  it("rehire calls the proration with the new service start date", async () => {
    const { db } = makeDb({ employees: [formerEmployee] });
    const calls: unknown[][] = [];
    await rehireFormerEmployee(
      db,
      { employeeId: "e2", serviceStartDate: "2026-12-16", actorUserId: "hr-1" },
      auditSpy().audit,
      async (...args) => void calls.push(args),
    );
    expect(calls).toEqual([[db, "e2", "2026-12-16"]]);
  });

  it("a failing balance reset does not undo the rehire", async () => {
    const { db, tables } = makeDb({ employees: [formerEmployee] });
    await rehireFormerEmployee(
      db,
      { employeeId: "e2", serviceStartDate: "2026-12-16", actorUserId: "hr-1" },
      auditSpy().audit,
      async () => {
        throw new Error("boom");
      },
    );
    expect(tables.employees[0].active).toBe(true);
  });

  it("replaces the old stint's balances with fresh ones pro-rated from the service start", async () => {
    const { db, tables } = makeLeaveDb({
      employees: [{ id: "e2", team_id: null }],
      leave_rules: [
        {
          code_id: "cl",
          team_id: null,
          monthly_allowance: 2,
          annual_quota: null,
        },
      ],
      leave_balances: [
        // Old stint, current year: must be replaced, not added to.
        {
          employee_id: "e2",
          code_id: "cl",
          year: 2026,
          carried_forward_days: 3,
          accrued_days: 9,
          used_days: 4,
        },
        // Another person's row stays.
        {
          employee_id: "e9",
          code_id: "cl",
          year: 2026,
          carried_forward_days: 0,
          accrued_days: 5,
          used_days: 1,
        },
      ],
      leave_accrual_log: [
        { employee_id: "e2", code_id: "cl", year: 2026, month: 3, amount: 2 },
      ],
    });
    // Starts 16 Dec 2026: 16 of 31 days employed, 2 x 16/31 = 1.03 -> 1 (half-day rounding).
    const res = await resetLeaveBalancesForRehire(
      db as unknown as Parameters<typeof resetLeaveBalancesForRehire>[0],
      "e2",
      "2026-12-16",
      {
        year: 2026,
        month: 12,
      },
    );
    expect(res).toEqual({ year: 2026, codes: 1 });
    const mine = tables.leave_balances.filter((r) => r.employee_id === "e2");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      carried_forward_days: 0,
      accrued_days: 1,
      used_days: 0,
    });
    expect(
      tables.leave_balances.filter((r) => r.employee_id === "e9"),
    ).toHaveLength(1);
    // The monthly job will skip December and the stale March log is gone.
    expect(tables.leave_accrual_log).toEqual([
      { employee_id: "e2", code_id: "cl", year: 2026, month: 12, amount: 1 },
    ]);
  });
});
