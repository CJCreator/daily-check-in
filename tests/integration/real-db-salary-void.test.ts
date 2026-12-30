/**
 * Item 6 (migration 0174): void_salary_revision withdraws a wrong salary revision.
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Tx = postgres.TransactionSql;

/** 66,000 since April; a 600,000 typo effective 1 December with one pending arrears line. */
async function seedTypo(
  tx: Tx,
  f: Fixture,
  over: { withAudit?: boolean } = {},
) {
  const id = f.colleagueEmployeeId;
  await tx`UPDATE public.employees SET base_salary = 600000 WHERE id = ${id}`;
  await tx`INSERT INTO public.employee_salary_history
    (employee_id, effective_from, effective_to, base_salary, reason, created_at)
    VALUES (${id}, '2026-04-01', '2026-11-30', 66000, 'Seed', '2026-04-01'),
           (${id}, '2026-12-01', NULL, 600000, 'Typo', '2026-12-10')`;
  const [{ id: paidRun }] = await tx`INSERT INTO public.payroll_runs
    (period_start, period_end, status, calculated_at)
    VALUES ('2026-10-01', '2026-10-31', 'published', '2026-11-01') RETURNING id`;
  await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end, base_salary)
    VALUES (${paidRun}, ${id}, '2026-10-01', '2026-10-31', 66000)`;
  const [{ id: line }] = await tx`INSERT INTO public.payroll_one_time_lines
    (employee_id, kind, direction, amount, reason, source_run_id, created_by)
    VALUES (${id}, 'adjustment', 'credit', 100, 'Salary arrears for October 2026', ${paidRun}, ${f.userId})
    RETURNING id`;
  if (over.withAudit !== false)
    await tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (${f.userId}, 'record_salary_revision', 'employee_salary_history', ${id},
        ${tx.json({ effectiveFrom: "2026-12-01", newBaseSalary: 600000, previousSalary: 66000, arrearsLineIds: [line] })})`;
}

async function addRun(tx: Tx, f: Fixture, status: string) {
  const [{ id }] = await tx`INSERT INTO public.payroll_runs
    (period_start, period_end, status, calculated_at)
    VALUES ('2026-12-01', '2026-12-31', ${status}, '2026-12-20') RETURNING id`;
  await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end, base_salary)
    VALUES (${id}, ${f.colleagueEmployeeId}, '2026-12-01', '2026-12-31', 600000)`;
  return id as string;
}

async function voidLatest(tx: Tx, f: Fixture, effectiveFrom = "2026-12-01") {
  const [row] = await tx`SELECT id FROM public.employee_salary_history
    WHERE employee_id = ${f.colleagueEmployeeId} AND effective_from = ${effectiveFrom}`;
  return tx
    .savepoint(async (sp: Tx) => {
      const [out] = await sp`SELECT public.void_salary_revision(
        ${f.colleagueEmployeeId}::uuid, ${row!.id}::uuid, ${f.userId}::uuid,
        'Typed one zero too many') AS result`;
      return { result: out!.result, error: null as string | null };
    })
    .catch((err: Error) => ({ result: null, error: err.message }));
}

async function snapshot(tx: Tx, employeeId: string) {
  const history =
    await tx`SELECT effective_from::text AS f, effective_to::text AS t,
    base_salary::float8 AS s FROM public.employee_salary_history
    WHERE employee_id = ${employeeId} ORDER BY effective_from`;
  const [emp] =
    await tx`SELECT base_salary::float8 AS s FROM public.employees WHERE id = ${employeeId}`;
  const [{ n: lines }] =
    await tx`SELECT count(*)::int AS n FROM public.payroll_one_time_lines
    WHERE employee_id = ${employeeId}`;
  const [{ n: audits }] =
    await tx`SELECT count(*)::int AS n FROM public.audit_logs
    WHERE action = 'void_salary_revision' AND entity_id = ${employeeId}`;
  return {
    history: history.map((h) => ({ ...h })),
    salary: emp!.s,
    lines,
    audits,
  };
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: withdraw a salary revision (migration 0174)",
  () => {
    test("removes the revision and its arrears, restores the salary and flags the draft run", async () => {
      let draft = "";
      const out = await asRole(
        "owner",
        async (tx, f) => {
          const done = await voidLatest(tx, f);
          const [run] =
            await tx`SELECT needs_recalc FROM public.payroll_runs WHERE id = ${draft}`;
          return {
            ...done,
            run,
            after: await snapshot(tx, f.colleagueEmployeeId),
          };
        },
        {
          extraSeed: async (tx, f) => {
            await seedTypo(tx, f);
            draft = await addRun(tx, f, "draft");
          },
        },
      );
      expect(out.error).toBeNull();
      expect(out.after).toEqual({
        history: [{ f: "2026-04-01", t: null, s: 66000 }],
        salary: 66000,
        lines: 0,
        audits: 1,
      });
      expect(out.run!.needs_recalc).toBe(true);
    });

    for (const status of ["finalized", "published"])
      test(`is refused once a ${status} run paid it`, async () => {
        const out = await asRole(
          "owner",
          async (tx, f) => ({
            ...(await voidLatest(tx, f)),
            after: await snapshot(tx, f.colleagueEmployeeId),
          }),
          {
            extraSeed: async (tx, f) => {
              await seedTypo(tx, f);
              await addRun(tx, f, status);
            },
          },
        );
        expect(out.error).toContain("already been used");
        expect(out.after.salary).toBe(600000);
        expect(out.after.lines).toBe(1);
        expect(out.after.audits).toBe(0);
      });

    test("only the latest revision can be withdrawn", async () => {
      const out = await asRole(
        "owner",
        async (tx, f) => voidLatest(tx, f, "2026-04-01"),
        { extraSeed: seedTypo },
      );
      expect(out.error).toContain("Only the latest");
    });

    test("is refused when the arrears can't be traced to an audit row", async () => {
      const out = await asRole("owner", async (tx, f) => voidLatest(tx, f), {
        extraSeed: async (tx, f) => {
          await seedTypo(tx, f, { withAudit: false });
          await tx`UPDATE public.employee_salary_history SET created_at = now()
              WHERE employee_id = ${f.colleagueEmployeeId} AND base_salary = 600000`;
        },
      });
      expect(out.error).toContain("incomplete");
    });

    test("the signed-in browser role cannot run it", async () => {
      const out = await asRole("authenticated", async (tx, f) =>
        tx
          .savepoint(async (sp: Tx) => {
            await sp`SELECT public.void_salary_revision(${f.colleagueEmployeeId}::uuid,
                ${f.colleagueEmployeeId}::uuid, ${f.userId}::uuid, 'Not allowed')`;
            return null;
          })
          .catch((err: Error) => err.message),
      );
      expect(out).toContain("permission denied");
    });
  },
);
