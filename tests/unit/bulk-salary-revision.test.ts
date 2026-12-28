/**
 * Bulk salary upload (money-1): a dated revision per changed row, the effective date rules,
 * the per-row commit, and a read failure that must not be swallowed.
 * Uses the core with injected doubles, so no database is needed.
 */
import { describe, expect, it } from "bun:test";

import {
  checkRow,
  commitSalaryRow,
  loadPeople,
  type People,
  type Resolved,
  type SalaryRowDeps,
} from "../../src/lib/bulk-salaries.functions";
import {
  recordSalaryRevisionCore,
  type SalaryRevisionDeps,
} from "../../src/lib/employee.functions";
import { toUserMessage } from "../../src/lib/user-message";

const TODAY = "2026-11-20";
const SCOPE = { all: true, teamIds: [] };

type Person = People["byEmail"] extends Map<string, infer P> ? P : never;

function person(over: Partial<Person> = {}): Person {
  return {
    id: "emp-1",
    name: "Asha Rao",
    email: "asha@example.com",
    code: "emp-1042",
    active: true,
    teamId: "team-1",
    joinDate: "2026-04-01",
    baseSalary: 50000,
    latestRevision: { effectiveFrom: "2026-04-01", baseSalary: 50000 },
    ...over,
  };
}

function peopleOf(...list: Person[]): People {
  return {
    byEmail: new Map(list.map((p) => [p.email, p])),
    byCode: new Map(list.map((p) => [p.code!, p])),
  };
}

function row(over: Record<string, string> = {}): Record<string, string> {
  return {
    employee_code: "EMP-1042",
    email: "",
    base_salary: "60000",
    effective_from: "2026-10-01",
    ...over,
  };
}

function check(
  r: Record<string, string>,
  people: People = peopleOf(person()),
  today = TODAY,
) {
  return checkRow(r, people, new Set(), SCOPE, today);
}

describe("bulk salary rows: effective date", () => {
  it("a blank date means today (IST)", () => {
    const res = check(row({ effective_from: "" }));
    expect(res.errors).toEqual({});
    expect(res.resolved?.effectiveFrom).toBe(TODAY);
  });

  it("a blank date falls back to the joining date when that is later", () => {
    const people = peopleOf(
      person({ joinDate: "2026-12-01", latestRevision: null }),
    );
    const res = check(row({ effective_from: "" }), people);
    expect(res.resolved?.effectiveFrom).toBe("2026-12-01");
  });

  it("a file without the Effective From column still works", () => {
    const r = row();
    delete r["effective_from"];
    const res = check(r);
    expect(res.errors).toEqual({});
    expect(res.resolved?.effectiveFrom).toBe(TODAY);
  });

  it("refuses a date that is not a real YYYY-MM-DD", () => {
    expect(
      check(row({ effective_from: "2026-13-45" })).errors["effective_from"],
    ).toBe("Use the format YYYY-MM-DD");
    expect(
      check(row({ effective_from: "01/10/2026" })).errors["effective_from"],
    ).toBe("Use the format YYYY-MM-DD");
  });

  it("refuses a date before the joining date", () => {
    expect(
      check(row({ effective_from: "2026-03-31" })).errors["effective_from"],
    ).toBeTruthy();
  });

  it("refuses a date on or before the latest revision when the amount changes", () => {
    const res = check(row({ effective_from: "2026-04-01" }));
    expect(res.errors["effective_from"]).toBeTruthy();
    expect(res.resolved).toBeNull();
  });

  it("does not check the date against the latest revision when the amount is unchanged", () => {
    const res = check(
      row({ effective_from: "2026-04-01", base_salary: "50000" }),
    );
    expect(res.errors).toEqual({});
    expect(res.resolved).not.toBeNull();
  });

  it("uses the latest revision, not employees.base_salary, as the current salary", () => {
    const people = peopleOf(
      person({
        baseSalary: 40000,
        latestRevision: { effectiveFrom: "2026-04-01", baseSalary: 50000 },
      }),
    );
    const res = check(row({ base_salary: "60000" }), people);
    expect(res.currentSalary).toBe(50000);
    expect(res.resolved?.currentSalary).toBe(50000);
    expect(res.resolved?.storedBaseSalary).toBe(40000);
  });
});

describe("commitSalaryRow", () => {
  const resolved: Resolved = {
    employeeId: "emp-1",
    name: "Asha Rao",
    baseSalary: 60000,
    currentSalary: 60000,
    storedBaseSalary: 60000,
    effectiveFrom: "2026-10-01",
  };

  function deps(over: Partial<SalaryRowDeps> = {}) {
    const calls: { kind: string; value: unknown }[] = [];
    const d: SalaryRowDeps = {
      recordRevision: async (args) => {
        calls.push({ kind: "revision", value: args });
      },
      setBaseSalary: async (employeeId, baseSalary) => {
        calls.push({ kind: "base", value: { employeeId, baseSalary } });
      },
      ...over,
    };
    return { d, calls };
  }

  it("an unchanged amount writes nothing", async () => {
    const { d, calls } = deps();
    await commitSalaryRow(resolved, d);
    expect(calls).toEqual([]);
  });

  it("an unchanged amount corrects only employees.base_salary when it differs", async () => {
    const { d, calls } = deps();
    await commitSalaryRow({ ...resolved, storedBaseSalary: 55000 }, d);
    expect(calls).toEqual([
      { kind: "base", value: { employeeId: "emp-1", baseSalary: 60000 } },
    ]);
  });

  it("a changed amount goes through a dated revision", async () => {
    const { d, calls } = deps();
    await commitSalaryRow(
      { ...resolved, currentSalary: 50000, storedBaseSalary: 50000 },
      d,
    );
    expect(calls).toEqual([
      {
        kind: "revision",
        value: {
          employeeId: "emp-1",
          newBaseSalary: 60000,
          effectiveFrom: "2026-10-01",
          reason: "Bulk salary upload",
        },
      },
    ]);
  });

  it("a refusal from the planner reaches the user unchanged", async () => {
    const message =
      "The effective date must be after the last salary revision, which took effect on 1 Apr 2026.";
    const { d } = deps({
      recordRevision: async () => {
        throw new Error(message);
      },
    });
    let caught: unknown;
    try {
      await commitSalaryRow({ ...resolved, currentSalary: 50000 }, d);
    } catch (err) {
      caught = err;
    }
    expect(toUserMessage(caught, "Could not update this salary.")).toBe(
      message,
    );
  });
});

describe("bulk upload uses one atomic revision", () => {
  function fakeDeps(over: Partial<SalaryRevisionDeps> = {}) {
    const calls: { kind: string; value: unknown }[] = [];
    const deps: SalaryRevisionDeps = {
      requireSalaryEdit: async () => {},
      today: () => TODAY,
      loadEmployee: async (id) => ({
        id,
        name: "Asha Rao",
        join_date: "2026-04-01",
        base_salary: 50000,
      }),
      loadHistory: async () => [
        { effective_from: "2026-04-01", base_salary: 50000 },
      ],
      loadPaidRuns: async () => [],
      oneTimeAvailable: async () => true,
      actorEmployeeId: async () => "emp-hr",
      insertArrears: async () => {
        throw new Error("must not run on the atomic path");
      },
      removeArrears: async () => {},
      writeSalary: async () => {
        throw new Error("must not run on the atomic path");
      },
      recordCriticalAudit: async () => {
        throw new Error("must not run on the atomic path");
      },
      writeAtomic: async (args) => {
        calls.push({ kind: "atomic", value: args });
        return { arrearsLineIds: [] };
      },
      ...over,
    };
    return { deps, calls };
  }

  it("50,000 from 1 April, 60,000 from 1 October: one revision closes the old row and opens the new one", async () => {
    const { deps, calls } = fakeDeps();
    const ctx = { supabase: {}, userId: "user-hr" };
    await commitSalaryRow(
      {
        employeeId: "emp-1",
        name: "Asha Rao",
        baseSalary: 60000,
        currentSalary: 50000,
        storedBaseSalary: 50000,
        effectiveFrom: "2026-10-01",
      },
      {
        recordRevision: (args) => recordSalaryRevisionCore(args, ctx, deps),
        setBaseSalary: async () => {
          throw new Error("must not run");
        },
      },
    );
    expect(calls.length).toBe(1);
    const call = calls[0]!.value as Parameters<
      NonNullable<SalaryRevisionDeps["writeAtomic"]>
    >[0];
    expect(call.expectedLatest).toBe("2026-04-01");
    expect(call.expectedSalary).toBe(50000);
    expect(call.plan.closeOpenRowTo).toBe("2026-09-30");
    expect(call.plan.newRow).toMatchObject({
      effective_from: "2026-10-01",
      base_salary: 60000,
    });
    expect(call.plan.startingRow).toBeNull();
  });
});

describe("loadPeople reads", () => {
  /** Chainable fake that answers reads of the given tables. */
  function fakeAdmin(tables: Record<string, Record<string, unknown>[]>) {
    return {
      from(name: string) {
        const rows = tables[name] ?? [];
        let start = 0;
        let end = rows.length - 1;
        const b: any = {
          select: () => b,
          order: () => b,
          eq: () => b,
          in: () => b,
          is: () => b,
          range: (f: number, t: number) => {
            start = f;
            end = t;
            return b;
          },
          then: (ok: (v: unknown) => unknown) =>
            ok({ data: rows.slice(start, end + 1), error: null, count: null }),
        };
        return b;
      },
    };
  }

  /** Every read of `table` fails; everything else works. */
  function failing(client: any, table: string) {
    const bad: any = new Proxy(function () {}, {
      get: (_t, p) =>
        p === "then"
          ? (ok: any) =>
              ok({
                data: null,
                count: null,
                error: { code: "57014", message: "timeout" },
              })
          : () => bad,
    });
    return new Proxy(client, {
      get: (t, p) =>
        p === "from" ? (n: string) => (n === table ? bad : t.from(n)) : t[p],
    });
  }

  const tables = {
    employees: [
      {
        id: "emp-1",
        name: "Asha Rao",
        email: "Asha@example.com",
        employee_code: "EMP-1042",
        active: true,
        team_id: "team-1",
        join_date: "2026-04-01",
        base_salary: 40000,
      },
    ],
    employee_salary_history: [
      {
        id: "h1",
        employee_id: "emp-1",
        effective_from: "2026-04-01",
        base_salary: 45000,
      },
      {
        id: "h2",
        employee_id: "emp-1",
        effective_from: "2026-10-01",
        base_salary: 50000,
      },
      {
        id: "h0",
        employee_id: "emp-1",
        effective_from: "2025-01-01",
        base_salary: 30000,
      },
    ],
  };

  it("keeps the latest revision per person", async () => {
    const people = await loadPeople(fakeAdmin(tables) as any);
    const p = people.byEmail.get("asha@example.com");
    expect(p?.latestRevision).toEqual({
      effectiveFrom: "2026-10-01",
      baseSalary: 50000,
    });
    expect(p?.joinDate).toBe("2026-04-01");
    expect(p?.code).toBe("emp-1042");
  });

  it("a failed read of the salary history is an error, not an empty history", async () => {
    await expect(
      loadPeople(failing(fakeAdmin(tables), "employee_salary_history") as any),
    ).rejects.toThrow();
  });

  it("a failed read of the employees is an error", async () => {
    await expect(
      loadPeople(failing(fakeAdmin(tables), "employees") as any),
    ).rejects.toThrow();
  });
});
