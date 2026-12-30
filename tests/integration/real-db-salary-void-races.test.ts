/** Withdrawing a salary revision (0174, 0176) against a real Postgres. Leaves nothing behind. */
import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const REASON = "Typed one zero too many";

async function run(tx: any, id: string, status: string, month = "2026-12") {
  const [{ id: runId }] = await tx`INSERT INTO public.payroll_runs
    (period_start, period_end, status, calculated_at)
    VALUES (${month + "-01"}::date, (${month + "-01"}::date + interval '1 month - 1 day')::date,
            ${status}, now() + interval '1 minute') RETURNING id`;
  await tx`INSERT INTO public.payslips
    (payroll_run_id, employee_id, period_start, period_end, base_salary)
    SELECT ${runId}, ${id}, period_start, period_end, 600000
      FROM public.payroll_runs WHERE id = ${runId}`;
  return runId as string;
}

/** 66,000 since April, then a real 0149 revision to 600,000 from 1 December with one arrears line. */
async function revise(tx: any, id: string, actor: string) {
  await tx`UPDATE public.employees SET base_salary = 66000 WHERE id = ${id}`;
  await tx`INSERT INTO public.employee_salary_history
    (employee_id, effective_from, base_salary, reason, created_at)
    VALUES (${id}, '2026-04-01', 66000, 'Seed', '2026-04-01')`;
  const [{ id: paid }] = await tx`INSERT INTO public.payroll_runs
    (period_start, period_end, status, calculated_at)
    VALUES ('2026-10-01', '2026-10-31', 'published', '2026-11-01') RETURNING id`;
  const before = await state(tx, id);
  await tx`SELECT public.record_salary_revision(${id}::uuid, ${actor}::uuid, NULL::uuid,
    '2026-04-01'::date, 66000::numeric,
    ${tx.json({
      newRow: {
        effective_from: "2026-12-01",
        base_salary: 600000,
        reason: "Typo",
      },
      closeOpenRowTo: "2026-11-30",
      startingRow: null,
      arrears: [
        {
          sourceRunId: paid,
          direction: "credit",
          amount: 100,
          reason: "Salary arrears for October 2026",
        },
      ],
    })}::jsonb,
    ${tx.json({ previousSalary: 66000, newBaseSalary: 600000, effectiveFrom: "2026-12-01" })}::jsonb)`;
  return before;
}

async function state(tx: any, id: string) {
  const [row] = await tx`SELECT
    (SELECT base_salary::float8 FROM public.employees WHERE id = ${id}) AS salary,
    (SELECT count(*)::int FROM public.payroll_one_time_lines WHERE employee_id = ${id}) AS lines,
    (SELECT jsonb_agg(jsonb_build_array(effective_from, effective_to, base_salary)
       ORDER BY effective_from) FROM public.employee_salary_history WHERE employee_id = ${id}) AS history`;
  return { ...row };
}

const latest = async (tx: any, id: string) =>
  (
    await tx`SELECT id FROM public.employee_salary_history WHERE employee_id = ${id}
    ORDER BY effective_from DESC LIMIT 1`
  )[0].id as string;

const withdraw = (tx: any, id: string, revision: string, actor: string) =>
  tx.savepoint(
    (sp: any) =>
      sp`SELECT public.void_salary_revision(${id}::uuid, ${revision}::uuid, ${actor}::uuid, ${REASON}) AS r`,
  );

const message = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: Error) => e.message,
  );

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "item 6: withdrawing a salary revision",
  () => {
    test("a revision made by 0149 is undone to exactly the state before it", async () => {
      const r = await asRole("owner", async (tx, f: Fixture) => {
        const id = f.colleagueEmployeeId;
        const before = await revise(tx, id, f.userId);
        const during = await state(tx, id);
        await withdraw(tx, id, await latest(tx, id), f.userId);
        return { before, during, after: await state(tx, id) };
      });
      expect(r.during.lines).toBe(1);
      expect(r.during.salary).toBe(600000);
      expect(r.after).toEqual(r.before);
    });

    test("arrears sitting in a draft run go too; in a finalized run they block it", async () => {
      for (const status of ["draft", "finalized"]) {
        const r = await asRole("owner", async (tx, f) => {
          const id = f.colleagueEmployeeId;
          await revise(tx, id, f.userId);
          await tx`SET LOCAL session_replication_role = replica`;
          // November is before the revision date, so only the arrears line can block it.
          const [{ id: nov }] = await tx`INSERT INTO public.payroll_runs
          (period_start, period_end, status, calculated_at)
          VALUES ('2026-11-01', '2026-11-30', ${status}, now() + interval '1 minute') RETURNING id`;
          await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end, base_salary)
          VALUES (${nov}, ${id}, '2026-11-01', '2026-11-30', 66000)`;
          await tx`UPDATE public.payroll_one_time_lines SET payroll_run_id = ${nov} WHERE employee_id = ${id}`;
          await tx`SET LOCAL session_replication_role = origin`;
          const error = await message(
            withdraw(tx, id, await latest(tx, id), f.userId),
          );
          const [{ needs_recalc }] =
            await tx`SELECT needs_recalc FROM public.payroll_runs WHERE id = ${nov}`;
          return { error, needs_recalc, lines: (await state(tx, id)).lines };
        });
        if (status === "draft")
          expect(r).toEqual({ error: null, needs_recalc: true, lines: 0 });
        else
          expect(r.error).toContain("arrears from this revision have already");
      }
    });

    test("a settled final settlement blocks it", async () => {
      const error = await asRole("owner", async (tx, f) => {
        const id = f.colleagueEmployeeId;
        await revise(tx, id, f.userId);
        await tx`SET LOCAL session_replication_role = replica`;
        await tx`INSERT INTO public.fnf_settlements (employee_id, resignation_date, last_working_day, status)
        VALUES (${id}, '2026-11-15', '2026-12-15', 'settled')`;
        await tx`SET LOCAL session_replication_role = origin`;
        return message(withdraw(tx, id, await latest(tx, id), f.userId));
      });
      expect(error).toContain("final settlement");
    });

    test("0174, 0175 and 0176 can be run twice", async () => {
      await asRole("owner", async (tx) => {
        for (const file of [
          "0174_void_salary_revision",
          "0175_employee_documents_3mb",
          "0176_finalize_refuses_needs_recalc",
        ])
          for (let i = 0; i < 2; i++)
            await tx.unsafe(
              readFileSync(`drizzle/migrations/${file}.sql`, "utf8"),
            );
      });
    });

    /** Commits real rows (two connections must see them), then removes them. */
    async function committed(
      fn: (ctx: {
        a: any;
        b: any;
        id: string;
        hr: string;
        revision: string;
        draft: string;
      }) => Promise<void>,
    ) {
      const a = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
      const b = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
      const hr = randomUUID();
      let id = "";
      const runs: string[] = [];
      try {
        const seeded = await a.begin(async (tx: any) => {
          await tx`SET LOCAL session_replication_role = replica`;
          await tx`INSERT INTO auth.users (id, email) VALUES (${hr}, ${hr + "@example.test"})`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${hr}, 'hr_admin')`;
          await tx`INSERT INTO public.employees (user_id, name, email) VALUES (${hr}, 'Review HR', ${hr + "@example.test"})`;
          [{ id }] =
            await tx`INSERT INTO public.employees (name, email) VALUES ('Review Person', ${randomUUID() + "@example.test"}) RETURNING id`;
          await revise(tx, id, hr);
          return {
            revision: await latest(tx, id),
            draft: await run(tx, id, "draft"),
          };
        });
        const all =
          await a`SELECT id FROM public.payroll_runs WHERE period_start IN ('2026-10-01', '2026-12-01')`;
        runs.push(...all.map((r: any) => r.id));
        await fn({ a, b, id, hr, ...seeded });
      } finally {
        await a.begin(async (tx: any) => {
          await tx`SET LOCAL session_replication_role = replica`;
          await tx`DELETE FROM public.payroll_one_time_lines WHERE employee_id = ${id}`;
          await tx`DELETE FROM public.payslips WHERE employee_id = ${id}`;
          await tx`DELETE FROM public.payroll_runs WHERE id = ANY (${runs}::uuid[])`;
          await tx`DELETE FROM public.employee_salary_history WHERE employee_id = ${id}`;
          await tx`DELETE FROM public.employees WHERE id = ${id} OR user_id = ${hr}`;
          await tx`DELETE FROM public.user_roles WHERE user_id = ${hr}`;
          await tx`DELETE FROM public.audit_logs WHERE actor_user_id = ${hr}`;
          await tx`DELETE FROM auth.users WHERE id = ${hr}`;
        });
        await a.end();
        await b.end();
      }
    }

    test("two people withdrawing at once: the second is refused", async () => {
      await committed(async ({ a, b, id, hr, revision }) => {
        let second: Promise<string | null> = Promise.resolve(null);
        await a.begin(async (tx: any) => {
          await withdraw(tx, id, revision, hr);
          second = message(
            b.begin((tb: any) => withdraw(tb, id, revision, hr)) as any,
          );
          await new Promise((done) => setTimeout(done, 400));
        });
        expect(await second).toContain("Only the latest");
        expect((await state(a, id)).salary).toBe(66000);
      });
    });

    test("a finalize that was waiting on a withdrawal must not go through", async () => {
      await committed(async ({ a, b, id, hr, revision, draft }) => {
        let finalize: Promise<string | null> = Promise.resolve(null);
        await a.begin(async (tx: any) => {
          await withdraw(tx, id, revision, hr);
          finalize = message(
            b.begin(async (tb: any) => {
              await tb`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: hr, role: "authenticated", aal: "aal2" })}, true),
                            set_config('request.jwt.claim.sub', ${hr}, true)`;
              await tb`SET LOCAL ROLE authenticated`;
              await tb`SELECT public.finalize_payroll_run(${draft}::uuid)`;
            }) as any,
          );
          await new Promise((done) => setTimeout(done, 400));
        });
        const error = await finalize;
        const [r] =
          await a`SELECT r.status, r.needs_recalc, p.base_salary::float8 AS payslip_salary, e.base_salary::float8 AS current_salary
        FROM public.payroll_runs r JOIN public.payslips p ON p.payroll_run_id = r.id
        JOIN public.employees e ON e.id = p.employee_id WHERE r.id = ${draft}`;
        expect(error).toContain("Recalculate it");
        expect(r!["status"]).toBe("draft");
      });
    });
  },
);
