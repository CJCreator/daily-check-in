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

  it("refuses a date that is not a real date", () => {
    expect(
      check(row({ effective_from: "2026-13-45" })).errors["effective_from"],
    ).toBe("Effective From must be a real date, DD/MM/YYYY or YYYY-MM-DD");
    expect(
      check(row({ effective_from: "01/10/2026" })).resolved?.effectiveFrom,
    ).toBe("2026-10-01");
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

describe("bulk salary rows: an unchanged amount still needs a valid date", () => {
  const later = person({
    baseSalary: 60000,
    latestRevision: { effectiveFrom: "2027-02-01", baseSalary: 60000 },
  });

  it("the same amount dated before the latest revision is refused, not skipped", () => {
    const res = check(
      row({ base_salary: "60000", effective_from: "2026-10-01" }),
      peopleOf(later),
    );
    expect(res.errors["effective_from"]).toBe(
      "Must be after the last salary revision (2027-02-01)",
    );
    expect(res.resolved).toBeNull();
  });

  it("a blank date that resolves to today is checked the same way", () => {
    const res = check(row({ effective_from: "" }), peopleOf(later));
    expect(res.errors["effective_from"]).toContain(
      "Must be after the last salary revision",
    );
    expect(res.resolved).toBeNull();
  });

  it("the same amount dated on or after the latest revision is unchanged", () => {
    const res = check(
      row({ base_salary: "60000", effective_from: "2027-02-01" }),
      peopleOf(later),
    );
    expect(res.errors).toEqual({});
    expect(res.resolved).not.toBeNull();
  });
});

describe("bulk salary rows: a blank date for someone with no salary on file", () => {
  it("defaults to the joining date, not today", () => {
    const people = peopleOf(
      person({
        baseSalary: null,
        latestRevision: null,
        joinDate: "2026-04-01",
      }),
    );
    const res = check(row({ effective_from: "" }), people);
    expect(res.errors).toEqual({});
    expect(res.resolved?.effectiveFrom).toBe("2026-04-01");
  });

  it("a zero salary counts as no salary on file", () => {
    const people = peopleOf(
      person({ baseSalary: 0, latestRevision: null, joinDate: "2026-04-01" }),
    );
    expect(
      check(row({ effective_from: "" }), people).resolved?.effectiveFrom,
    ).toBe("2026-04-01");
  });

  it("someone with a salary on file still defaults to today", () => {
    const res = check(row({ effective_from: "" }));
    expect(res.resolved?.effectiveFrom).toBe(TODAY);
  });
});

describe("bulk upload never leaves arrears behind without the atomic save", () => {
  const arrearsRow = {
    employeeId: "emp-1",
    name: "Asha Rao",
    baseSalary: 60000,
    currentSalary: 50000,
    storedBaseSalary: 50000,
    effectiveFrom: "2026-11-01",
  };

  function bulkDeps(over: Partial<SalaryRevisionDeps> = {}) {
    const writes: string[] = [];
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
      loadPaidRuns: async () => [
        {
          id: "run-nov",
          status: "published",
          period_start: "2026-11-01",
          period_end: "2026-11-30",
        },
      ],
      oneTimeAvailable: async () => true,
      actorEmployeeId: async () => "emp-hr",
      insertArrears: async () => {
        writes.push("arrears");
        return "line-1";
      },
      removeArrears: async () => {
        writes.push("remove-arrears");
      },
      writeSalary: async () => {
        writes.push("salary");
      },
      recordCriticalAudit: async () => {
        writes.push("audit");
      },
      writeAtomic: async () => null,
      refuseArrearsWithoutAtomic: true,
      ...over,
    };
    return { deps, writes };
  }

  const ctx = { supabase: {}, userId: "user-hr" };

  it("without the atomic save, a row with arrears is refused before anything is written", async () => {
    const { deps, writes } = bulkDeps();
    await expect(
      commitSalaryRow(arrearsRow, {
        recordRevision: (args) => recordSalaryRevisionCore(args, ctx, deps),
        setBaseSalary: async () => {
          throw new Error("must not run");
        },
      }),
    ).rejects.toThrow(
      "This date is inside a month that has already been paid. Record this change on the employee's page instead.",
    );
    expect(writes).toEqual([]);
  });

  it("with the atomic save available, the same row succeeds", async () => {
    const atomicCalls: unknown[] = [];
    const { deps, writes } = bulkDeps({
      writeAtomic: async (args) => {
        atomicCalls.push(args);
        return { arrearsLineIds: ["line-1"] };
      },
    });
    await commitSalaryRow(arrearsRow, {
      recordRevision: (args) => recordSalaryRevisionCore(args, ctx, deps),
      setBaseSalary: async () => {
        throw new Error("must not run");
      },
    });
    expect(atomicCalls.length).toBe(1);
    expect(writes).toEqual([]);
  });

  it("a retry after a failed employee update still corrects the salary when there are no arrears", async () => {
    // The first attempt saved the history row, then failed at employees.base_salary.
    const stored = { base: 50000 };
    const retryPerson = person({
      baseSalary: stored.base,
      latestRevision: { effectiveFrom: "2026-10-01", baseSalary: 60000 },
    });
    const { errors, resolved } = check(
      row({ effective_from: "2026-10-01" }),
      peopleOf(retryPerson),
    );
    expect(errors).toEqual({});
    expect(resolved?.currentSalary).toBe(60000);
    await commitSalaryRow(resolved!, {
      recordRevision: async () => {
        throw new Error("must not run: the amount is unchanged");
      },
      setBaseSalary: async (_id, value) => {
        stored.base = value;
      },
    });
    expect(stored.base).toBe(60000);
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
