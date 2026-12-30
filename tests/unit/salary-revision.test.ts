/**
 * Salary Revision: effective date and reason, starting salary recorded before the first raise,
 * arrears (or a recovery) raised as pending Payroll Adjustments for months already paid, and
 * plain refusals (permission, reason, join date, migration 0122 not applied).
 * The planner is pure and the core takes injected dependencies, so no database is needed.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  ARCHIVED_EMPLOYEE_MESSAGE,
  SALARY_NEEDS_JOIN_DATE_MESSAGE,
  SALARY_REASON_MESSAGE,
  SALARY_SAME_MESSAGE,
  callRecordSalaryRevision,
  planSalaryRevision,
  recordSalaryRevisionCore,
  type SalaryRevisionDeps,
  type SalaryRevisionPaidRun,
} from "../../src/lib/employee.functions";
import { esiContractualWageFor } from "../../src/lib/payroll";

const EMP = {
  name: "Asha Rao",
  joinDate: "2026-04-01",
  baseSalary: 30000,
  archived: false,
};

const SEP: SalaryRevisionPaidRun = {
  id: "run-sep",
  status: "published",
  period_start: "2026-09-01",
  period_end: "2026-09-30",
};
const OCT: SalaryRevisionPaidRun = {
  id: "run-oct",
  status: "published",
  period_start: "2026-10-01",
  period_end: "2026-10-31",
};

function plan(over: Partial<Parameters<typeof planSalaryRevision>[0]> = {}) {
  return planSalaryRevision({
    employee: EMP,
    history: [],
    newBaseSalary: 36000,
    effectiveFrom: "2026-12-01",
    reason: "Annual increment",
    today: "2026-11-20",
    paidRuns: [],
    oneTimeAvailable: true,
    ...over,
  });
}

function ok(result: ReturnType<typeof planSalaryRevision>) {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.plan;
}

function refused(result: ReturnType<typeof planSalaryRevision>): string {
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

describe("planSalaryRevision: checks", () => {
  it("needs a reason of 5 to 500 characters", () => {
    expect(refused(plan({ reason: "  ok " }))).toBe(SALARY_REASON_MESSAGE);
    expect(refused(plan({ reason: "x".repeat(501) }))).toBe(
      SALARY_REASON_MESSAGE,
    );
    expect(ok(plan({ reason: "Promo!" })).newRow.reason).toBe("Promo!");
  });

  it("refuses an effective date before the joining date", () => {
    expect(refused(plan({ effectiveFrom: "2026-03-31" }))).toBe(
      "The effective date can't be before Asha Rao's joining date (1 Apr 2026).",
    );
  });

  it("refuses a date on or before the last revision", () => {
    const history = [
      { effective_from: "2026-04-01", base_salary: 30000 },
      { effective_from: "2026-10-01", base_salary: 33000 },
    ];
    expect(refused(plan({ history, effectiveFrom: "2026-10-01" }))).toContain(
      "after the last salary revision, which took effect on 1 Oct 2026",
    );
  });

  it("refuses a zero, negative or unchanged salary, an archived employee and a bad date", () => {
    expect(plan({ newBaseSalary: 0 }).ok).toBe(false);
    expect(plan({ newBaseSalary: -5 }).ok).toBe(false);
    expect(refused(plan({ newBaseSalary: 30000 }))).toBe(SALARY_SAME_MESSAGE);
    expect(refused(plan({ employee: { ...EMP, archived: true } }))).toBe(
      ARCHIVED_EMPLOYEE_MESSAGE,
    );
    expect(plan({ effectiveFrom: "2026-02-30" }).ok).toBe(false);
  });
});

describe("planSalaryRevision: starting salary", () => {
  it("records the current salary from the joining date before the first revision", () => {
    const p = ok(plan());
    expect(p.startingRow).toEqual({
      effective_from: "2026-04-01",
      effective_to: "2026-11-30",
      base_salary: 30000,
    });
    expect(p.closeOpenRowTo).toBeNull();
    expect(p.previousSalary).toBe(30000);
  });

  it("does not repeat it once history exists, and closes the open row the day before", () => {
    const p = ok(
      plan({ history: [{ effective_from: "2026-04-01", base_salary: 30000 }] }),
    );
    expect(p.startingRow).toBeNull();
    expect(p.closeOpenRowTo).toBe("2026-11-30");
  });

  it("a revision on the joining date replaces the starting salary", () => {
    expect(ok(plan({ effectiveFrom: "2026-04-01" })).startingRow).toBeNull();
  });

  it("needs a joining date to record the starting salary", () => {
    expect(refused(plan({ employee: { ...EMP, joinDate: null } }))).toBe(
      SALARY_NEEDS_JOIN_DATE_MESSAGE,
    );
  });

  it("closes the ESI first-raise gap: the period's contractual wage is the starting wage", () => {
    // Raise from 20,000 to 25,000 on 1 Nov; the ESI period Oct-Mar was decided on 1 Oct.
    const p = ok(
      plan({
        employee: { ...EMP, baseSalary: 20000 },
        newBaseSalary: 25000,
        effectiveFrom: "2026-11-01",
        today: "2026-11-20",
      }),
    );
    const history = [
      {
        effective_from: p.startingRow!.effective_from,
        base_salary: p.startingRow!.base_salary,
      },
      { effective_from: p.newRow.effective_from, base_salary: 25000 },
    ];
    expect(
      esiContractualWageFor({
        periodEnd: "2026-11-30",
        joinDate: EMP.joinDate,
        defaultBaseSalary: 25000,
        salaryHistory: history,
      }),
    ).toBe(20000);
  });
});

describe("planSalaryRevision: arrears for paid months", () => {
  it("a forward-dated revision raises no arrears and is not yet in force", () => {
    const p = ok(plan({ paidRuns: [SEP, OCT] }));
    expect(p.arrears).toEqual([]);
    expect(p.inForceNow).toBe(false);
  });

  it("back-dated into two paid months: a partial month pro-rated by days plus a full month", () => {
    const p = ok(
      plan({
        effectiveFrom: "2026-09-16",
        paidRuns: [OCT, SEP],
        newBaseSalary: 36000,
      }),
    );
    expect(p.inForceNow).toBe(true);
    expect(
      p.arrears.map((a) => [a.sourceRunId, a.direction, a.amount]),
    ).toEqual([
      ["run-sep", "credit", 3000], // 6,000 x 15/30
      ["run-oct", "credit", 6000],
    ]);
    expect(p.arrears[0]!.reason).toContain(
      "Salary arrears for September 2026 (15 of 30 days)",
    );
    expect(p.arrears[0]!.reason).toContain("₹30,000.00 to ₹36,000.00");
    expect(p.arrears[1]!.reason).toContain("(full month)");
    for (const a of p.arrears) expect(a.reason.length).toBeLessThanOrEqual(500);
  });

  it("a back-dated reduction becomes a recovery", () => {
    const p = ok(
      plan({
        effectiveFrom: "2026-10-01",
        newBaseSalary: 27000,
        paidRuns: [OCT],
      }),
    );
    expect(p.arrears).toHaveLength(1);
    expect(p.arrears[0]!.direction).toBe("deduction");
    expect(p.arrears[0]!.amount).toBe(3000);
    expect(p.arrears[0]!.reason).toStartWith(
      "Salary recovery for October 2026",
    );
  });

  it("refuses back-dating before migration 0122, with a plain message", () => {
    expect(
      refused(
        plan({
          effectiveFrom: "2026-10-01",
          paidRuns: [OCT],
          oneTimeAvailable: false,
        }),
      ),
    ).toContain("October 2026, which is already paid");
    // A forward-dated revision still works without the table.
    expect(plan({ oneTimeAvailable: false, paidRuns: [OCT] }).ok).toBe(true);
  });

  it("refuses while a paid month's run is finalized but not published", () => {
    expect(
      refused(
        plan({
          effectiveFrom: "2026-10-01",
          paidRuns: [{ ...OCT, status: "finalized" }],
        }),
      ),
    ).toContain("October 2026 payroll run is finalized but not yet published");
  });
});

/* ------------------------------------------------------------ the core */

function fakeDeps(over: Partial<SalaryRevisionDeps> = {}) {
  const calls: { kind: string; value: unknown }[] = [];
  const deps: SalaryRevisionDeps = {
    requireSalaryEdit: async () => {},
    today: () => "2026-11-20",
    loadEmployee: async (id) => ({
      id,
      name: "Asha Rao",
      join_date: "2026-04-01",
      base_salary: 30000,
    }),
    loadHistory: async () => [],
    loadPaidRuns: async () => [SEP, OCT],
    oneTimeAvailable: async () => true,
    actorEmployeeId: async () => "emp-hr",
    insertArrears: async (line) => {
      calls.push({ kind: "arrears", value: line });
      return `line-${line.sourceRunId}`;
    },
    removeArrears: async (id) => {
      calls.push({ kind: "remove", value: id });
    },
    writeSalary: async (args) => {
      calls.push({ kind: "salary", value: args });
    },
    recordCriticalAudit: async (entry) => {
      calls.push({ kind: "audit", value: entry });
    },
    ...over,
  };
  return { deps, calls };
}

const INPUT = {
  employeeId: "emp-1",
  newBaseSalary: 36000,
  effectiveFrom: "2026-10-01",
  reason: "Annual increment",
};
const CTX = { supabase: {}, userId: "user-hr" };

describe("recordSalaryRevisionCore", () => {
  it("checks salary permission from the session before reading anything", async () => {
    const { deps, calls } = fakeDeps({
      requireSalaryEdit: async () => {
        throw new Error(
          "Only someone with salary permission can revise a salary.",
        );
      },
      loadEmployee: async () => {
        throw new Error("must not read");
      },
    });
    await expect(recordSalaryRevisionCore(INPUT, CTX, deps)).rejects.toThrow(
      "salary permission",
    );
    expect(calls).toEqual([]);
  });

  it("raises arrears, writes the salary with the actor's employee id, then audits", async () => {
    const { deps, calls } = fakeDeps();
    const res = await recordSalaryRevisionCore(INPUT, CTX, deps);
    expect(calls.map((c) => c.kind)).toEqual(["arrears", "salary", "audit"]);
    const line = calls[0]!.value as Parameters<
      SalaryRevisionDeps["insertArrears"]
    >[0];
    expect(line).toMatchObject({
      employeeId: "emp-1",
      sourceRunId: "run-oct",
      direction: "credit",
      amount: 6000,
      createdBy: "user-hr",
    });
    const salary = calls[1]!.value as Parameters<
      SalaryRevisionDeps["writeSalary"]
    >[0];
    expect(salary.revisedBy).toBe("emp-hr");
    expect(salary.plan.startingRow!.base_salary).toBe(30000);
    const audit = calls[2]!.value as Parameters<
      SalaryRevisionDeps["recordCriticalAudit"]
    >[0];
    expect(audit.action).toBe("record_salary_revision");
    expect(audit.actorUserId).toBe("user-hr");
    expect(audit.metadata!.arrearsLineIds).toEqual(["line-run-oct"]);
    expect(res.arrears).toEqual([
      { amount: 6000, direction: "credit", month: "October 2026" },
    ]);
    expect(res.startingSalaryRecorded).toBe(true);
  });

  it("refuses before 0122 without writing anything", async () => {
    const { deps, calls } = fakeDeps({ oneTimeAvailable: async () => false });
    await expect(recordSalaryRevisionCore(INPUT, CTX, deps)).rejects.toThrow(
      "migration 0122",
    );
    expect(calls).toEqual([]);
  });

  it("cancels raised arrears when the salary write fails", async () => {
    const { deps, calls } = fakeDeps({
      writeSalary: async () => {
        throw new Error("Could not save employee salary history.");
      },
    });
    await expect(recordSalaryRevisionCore(INPUT, CTX, deps)).rejects.toThrow(
      "Could not save",
    );
    expect(calls.map((c) => c.kind)).toEqual(["arrears", "remove"]);
    expect(calls[1]!.value).toBe("line-run-oct");
  });
});

describe("recordSalaryRevisionCore: one-transaction save", () => {
  it("when the database saves it all, nothing else is written", async () => {
    const { deps, calls } = fakeDeps({
      writeAtomic: async (args) => {
        calls.push({ kind: "atomic", value: args });
        return { arrearsLineIds: ["line-a"] };
      },
    });
    await recordSalaryRevisionCore(INPUT, CTX, deps);
    expect(calls.map((c) => c.kind)).toEqual(["atomic"]);
    const args = calls[0]!.value as Parameters<
      NonNullable<SalaryRevisionDeps["writeAtomic"]>
    >[0];
    expect(args.expectedLatest).toBeNull();
    expect(args.expectedSalary).toBe(30000);
    expect(args.actorUserId).toBe("user-hr");
    expect(args.audit).not.toHaveProperty("arrearsLineIds");
    expect(args.audit).toMatchObject({
      newBaseSalary: 36000,
      effectiveFrom: "2026-10-01",
    });
  });

  it("the expected latest date is the greatest revision date, not the first row", async () => {
    const { deps, calls } = fakeDeps({
      loadHistory: async () => [
        { effective_from: "2025-01-01", base_salary: 20000 },
        { effective_from: "2026-04-01", base_salary: 30000 },
      ],
      writeAtomic: async (args) => {
        calls.push({ kind: "atomic", value: args });
        return { arrearsLineIds: [] };
      },
    });
    await recordSalaryRevisionCore(
      { ...INPUT, effectiveFrom: "2026-12-01" },
      CTX,
      deps,
    );
    const args = calls[0]!.value as { expectedLatest: string | null };
    expect(args.expectedLatest).toBe("2026-04-01");
  });

  it("without the database function, the existing path runs unchanged", async () => {
    const { deps, calls } = fakeDeps({ writeAtomic: async () => null });
    await recordSalaryRevisionCore(INPUT, CTX, deps);
    expect(calls.map((c) => c.kind)).toEqual(["arrears", "salary", "audit"]);
    const audit = calls[2]!.value as { metadata: Record<string, unknown> };
    expect(audit.metadata["arrearsLineIds"]).toEqual(["line-run-oct"]);
  });

  it("an error from the database is not retried on the old path", async () => {
    const { deps, calls } = fakeDeps({
      writeAtomic: async () => {
        throw new Error(
          "This salary was changed by someone else. Reload and try again.",
        );
      },
    });
    await expect(recordSalaryRevisionCore(INPUT, CTX, deps)).rejects.toThrow(
      "changed by someone else",
    );
    expect(calls).toEqual([]);
  });
});

describe("callRecordSalaryRevision: the database call", () => {
  type RpcCall = { fn: string; params: Record<string, unknown> };

  function fakeDb(
    error: { code?: string; message: string } | null,
    data: unknown = null,
  ) {
    const rpcs: RpcCall[] = [];
    const db = {
      rpc: async (fn: string, params: Record<string, unknown>) => {
        rpcs.push({ fn, params });
        return { data, error };
      },
    };
    return { db: db as any, rpcs };
  }

  const ARGS = {
    employeeId: "emp-1",
    actorUserId: "user-hr",
    revisedBy: "emp-hr",
    expectedLatest: null,
    expectedSalary: 30000,
    // Default plan: no history yet, so it carries a starting row.
    plan: ok(plan()),
    audit: { previousSalary: 30000, newBaseSalary: 36000 },
  };

  it("returns the arrears line ids on success and sends the named parameters", async () => {
    const { db, rpcs } = fakeDb(null, { arrears_line_ids: ["line-a"] });
    const res = await callRecordSalaryRevision(db, ARGS);
    expect(res).toEqual({ arrearsLineIds: ["line-a"] });
    expect(rpcs[0]!.fn).toBe("record_salary_revision");
    expect(rpcs[0]!.params).toMatchObject({
      _employee_id: "emp-1",
      _actor_user_id: "user-hr",
      _revised_by: "emp-hr",
      _expected_latest: null,
      _expected_salary: 30000,
    });
    const planSent = rpcs[0]!.params["_plan"] as {
      startingRow: { reason: string } | null;
      arrears: unknown[];
    };
    expect(planSent.startingRow?.reason).toBe(
      "Starting salary (recorded when the first revision was made)",
    );
    expect(planSent.arrears).toEqual([]);
  });

  it("a missing function (PGRST202) gives null, so the old path runs", async () => {
    const { db } = fakeDb({
      code: "PGRST202",
      message: "Could not find the function",
    });
    expect(await callRecordSalaryRevision(db, ARGS)).toBeNull();
  });

  it("a missing function (42883) naming this function gives null", async () => {
    const { db } = fakeDb({
      code: "42883",
      message: "function record_salary_revision(uuid, uuid) does not exist",
    });
    expect(await callRecordSalaryRevision(db, ARGS)).toBeNull();
  });

  it("a 42883 about another function is a real error", async () => {
    const { db } = fakeDb({
      code: "42883",
      message: "function lower(integer) does not exist",
    });
    await expect(callRecordSalaryRevision(db, ARGS)).rejects.toThrow(
      "Could not save employee salary history.",
    );
  });

  it("a P0001 refusal passes its message to the user", async () => {
    const { db } = fakeDb({
      code: "P0001",
      message: "This salary was changed by someone else. Reload and try again.",
    });
    await expect(callRecordSalaryRevision(db, ARGS)).rejects.toThrow(
      "This salary was changed by someone else. Reload and try again.",
    );
  });

  it("any other error throws the fallback and never returns null", async () => {
    const { db } = fakeDb({
      code: "57014",
      message: "canceling statement due to timeout",
    });
    let caught: unknown;
    try {
      await callRecordSalaryRevision(db, ARGS);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe(
      "Could not save employee salary history.",
    );
  });
});

describe("wiring", () => {
  const SRC = path.join(import.meta.dir, "../../src");
  const read = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8");

  it("the server function delegates to the core and raises pending adjustments through the One-Time Earnings store", () => {
    const text = read("lib/employee.functions.ts");
    expect(text).toContain("recordSalaryRevisionCore(");
    expect(text).toContain("supabaseOneTimeLineStore(db)");
    expect(text).toMatch(/kind: "adjustment",[\s\S]*?payrollRunId: null,/);
    expect(text).toContain(
      '"salary.edit",\n        "Only someone with salary permission can revise a salary."',
    );
  });

  it("the dialog asks for an effective date and a reason and lists past revisions", () => {
    const text = read("features/employees/SalaryRevisionDialog.tsx");
    expect(text).toContain('type="date"');
    expect(text).toContain("Reason");
    expect(text).toContain("Past revisions");
    expect(text).toContain("getEmployeeSalaryHistory");
    expect(text).toContain("getSalaryAsOf");
    const hook = read("features/employees/useEmployeeMutations.ts");
    expect(hook).toContain("recordSalaryRevision");
    expect(hook).toContain("reviseSalary");
  });
});

describe("item 4: arrears follow the days actually paid", () => {
  /** A full month at 60,000 with 10 unpaid days paid 40,000. */
  const paidSlip = (gross: number, overtime = 0) => ({
    gross_pay: gross,
    overtime_allowance: overtime,
    base_salary: 60000,
    payable_days: 20,
  });
  const base = {
    employee: { ...EMP, baseSalary: 60000 },
    effectiveFrom: "2026-09-01",
  };

  it("a 10,000 raise on a month with 10 unpaid days adds 6,666.67", () => {
    const p = ok(
      plan({
        ...base,
        newBaseSalary: 70000,
        paidRuns: [{ ...SEP, payslip: paidSlip(40000) }],
      }),
    );
    expect(p.arrears.map((a) => [a.direction, a.amount])).toEqual([
      ["credit", 6666.67],
    ]);
    expect(p.arrears[0]!.reason).toContain("20 payable days");
  });

  it("a cut recovers only the paid share, across months, overtime left out", () => {
    const p = ok(
      plan({
        ...base,
        newBaseSalary: 50000,
        paidRuns: [
          { ...SEP, payslip: paidSlip(40000) },
          { ...OCT, payslip: paidSlip(63000, 3000) },
        ],
      }),
    );
    expect(p.arrears.map((a) => [a.direction, a.amount])).toEqual([
      ["deduction", 6666.67],
      ["deduction", 10000],
    ]);
  });

  it("a month paid nothing raises no arrears", () => {
    const p = ok(
      plan({
        ...base,
        newBaseSalary: 70000,
        paidRuns: [{ ...SEP, payslip: { ...paidSlip(0), payable_days: 0 } }],
      }),
    );
    expect(p.arrears).toEqual([]);
  });

  it("a joiner's month is not prorated twice", () => {
    // Joined 16 September, paid all 15 days: 30,000 of 60,000.
    const p = ok(
      plan({
        employee: { ...EMP, baseSalary: 60000, joinDate: "2026-09-16" },
        effectiveFrom: "2026-09-16",
        newBaseSalary: 70000,
        paidRuns: [{ ...SEP, payslip: paidSlip(30000) }],
      }),
    );
    expect(p.arrears.map((a) => a.amount)).toEqual([5000]);
  });
});
