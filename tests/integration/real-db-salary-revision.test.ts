/**
 * money-1 (migration 0149): record_salary_revision saves a Salary Revision in one call.
 * The plan is checked against the live salary and latest revision, then history, arrears,
 * employees.base_salary and the audit row are written together, or not at all.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Tx = postgres.TransactionSql;

/** Run a call in a savepoint. Returns the error message, or null when it succeeded. */
async function refusedBy(tx: Tx, run: (sp: Tx) => Promise<unknown>) {
  return tx
    .savepoint(async (sp: Tx) => {
      await run(sp);
    })
    .then(
      () => null,
      (err: Error) => err.message,
    );
}

function plan(over: {
  effectiveFrom?: string;
  newSalary: number;
  closeOpenRowTo?: string | null;
  arrearsRunId?: string;
}) {
  return {
    newRow: {
      effective_from: over.effectiveFrom ?? "2026-10-01",
      base_salary: over.newSalary,
      reason: "Bulk salary upload",
    },
    closeOpenRowTo: over.closeOpenRowTo ?? null,
    startingRow: null,
    arrears: over.arrearsRunId
      ? [
          {
            sourceRunId: over.arrearsRunId,
            direction: "credit",
            amount: 500,
            reason: "Salary arrears for September 2026",
          },
        ]
      : [],
  };
}

function call(
  tx: Tx,
  f: Fixture,
  args: {
    expectedLatest: string | null;
    expectedSalary: number | null;
    planJson: ReturnType<typeof plan>;
    employeeId?: string;
  },
) {
  // tx.json() sends a real JSON object; a JSON string would arrive as a JSON string scalar.
  return tx`SELECT public.record_salary_revision(
      ${args.employeeId ?? f.colleagueEmployeeId}::uuid,
      ${f.userId}::uuid,
      ${f.employeeId}::uuid,
      ${args.expectedLatest}::date,
      ${args.expectedSalary}::numeric,
      ${tx.json(args.planJson as postgres.JSONValue)}::jsonb,
      ${tx.json({ previousSalary: args.expectedSalary, newBaseSalary: 0 })}::jsonb
    ) AS result`;
}

async function snapshot(tx: Tx, employeeId: string) {
  await tx`RESET ROLE`;
  const history = await tx`
    SELECT effective_from::text AS effective_from, effective_to::text AS effective_to,
           base_salary::float8 AS base_salary
      FROM public.employee_salary_history
     WHERE employee_id = ${employeeId}
     ORDER BY effective_from`;
  const [emp] = await tx`
    SELECT base_salary::float8 AS base_salary FROM public.employees WHERE id = ${employeeId}`;
  const [{ n: lines }] = await tx`
    SELECT count(*)::int AS n FROM public.payroll_one_time_lines WHERE employee_id = ${employeeId}`;
  const [{ n: audits }] = await tx`
    SELECT count(*)::int AS n FROM public.audit_logs
     WHERE action = 'record_salary_revision' AND entity_id = ${employeeId}`;
  // Back to the role the call under test runs as.
  await tx`SET LOCAL ROLE service_role`;
  return { history: [...history], salary: emp?.base_salary, lines, audits };
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: salary revision in one transaction (migration 0149)",
  () => {
    test("first revision with no history writes the new row, the salary and one audit row", async () => {
      const out = await asRole("service_role", async (tx, f) => {
        const before = await snapshot(tx, f.colleagueEmployeeId);
        await call(tx, f, {
          expectedLatest: null,
          expectedSalary: f.colleagueSalary,
          planJson: plan({ newSalary: 1000000 }),
        });
        return { before, after: await snapshot(tx, f.colleagueEmployeeId) };
      });
      expect(out.before.history).toEqual([]);
      expect(out.after.history).toEqual([
        {
          effective_from: "2026-10-01",
          effective_to: null,
          base_salary: 1000000,
        },
      ]);
      expect(out.after.salary).toBe(1000000);
      expect(out.after.audits).toBe(1);
    });

    test("50,000 from 1 April, then 60,000 from 1 October: old row closed on 30 September, one revision", async () => {
      const out = await asRole(
        "service_role",
        async (tx, f) => {
          await call(tx, f, {
            expectedLatest: "2026-04-01",
            expectedSalary: 50000,
            planJson: plan({ newSalary: 60000, closeOpenRowTo: "2026-09-30" }),
          });
          return snapshot(tx, f.colleagueEmployeeId);
        },
        {
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.employees SET base_salary = 50000 WHERE id = ${f.colleagueEmployeeId}`;
            await tx`INSERT INTO public.employee_salary_history
              (employee_id, effective_from, effective_to, base_salary, reason)
              VALUES (${f.colleagueEmployeeId}, '2026-04-01', NULL, 50000, 'Seed')`;
          },
        },
      );
      expect(out.history).toEqual([
        {
          effective_from: "2026-04-01",
          effective_to: "2026-09-30",
          base_salary: 50000,
        },
        {
          effective_from: "2026-10-01",
          effective_to: null,
          base_salary: 60000,
        },
      ]);
      expect(out.salary).toBe(60000);
      expect(out.audits).toBe(1);
    });

    test("a wrong expected salary is refused and nothing changes", async () => {
      const out = await asRole("service_role", async (tx, f) => {
        const error = await refusedBy(tx, (sp) =>
          call(sp, f, {
            expectedLatest: null,
            expectedSalary: 1,
            planJson: plan({ newSalary: 1000000 }),
          }),
        );
        return { error, after: await snapshot(tx, f.colleagueEmployeeId) };
      });
      expect(out.error).toMatch(/changed by someone else/);
      expect(out.after.history).toEqual([]);
      expect(out.after.salary).toBe(987654);
      expect(out.after.lines).toBe(0);
      expect(out.after.audits).toBe(0);
    });

    test("an arrears line on an unknown run rolls back the history, the salary and the lines", async () => {
      const out = await asRole("service_role", async (tx, f) => {
        const error = await refusedBy(tx, (sp) =>
          call(sp, f, {
            expectedLatest: null,
            expectedSalary: f.colleagueSalary,
            planJson: plan({ newSalary: 1000000, arrearsRunId: randomUUID() }),
          }),
        );
        return { error, after: await snapshot(tx, f.colleagueEmployeeId) };
      });
      expect(out.error).toBeTruthy();
      expect(out.after.history).toEqual([]);
      expect(out.after.salary).toBe(987654);
      expect(out.after.lines).toBe(0);
      expect(out.after.audits).toBe(0);
    });

    test("the signed-in browser role cannot run it", async () => {
      const error = await asRole("authenticated", async (tx, f) =>
        refusedBy(tx, (sp) =>
          call(sp, f, {
            expectedLatest: null,
            expectedSalary: f.colleagueSalary,
            planJson: plan({ newSalary: 1000000 }),
          }),
        ),
      );
      expect(error).toMatch(/permission denied/);
    });
  },
);
