/**
 * Onboarding checklist and probation (WP 6.5), against a real Postgres (TEST_DATABASE_URL) with
 * migration 0094. Every case seeds its own rows as the connection owner and rolls back.
 *
 * Matrix: an employee reads only their own tasks; a manager and a team lead read the tasks of
 * people in their scope and nobody else's; HR reads all; a colleague outside the scope is denied;
 * the browser roles write nothing (tasks, templates, settings, reminder ledgers); creation is
 * idempotent per (employee, template key); the probation columns on employees cannot be written
 * by any browser role; templates and settings are readable by HR only.
 */
import { describe, expect, test } from "bun:test";
import type { TransactionSql } from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const run = async (q: PromiseLike<unknown>) => {
  await q;
};

type Ids = { own: string; teammate: string; colleague: string };

/** One row of a raw SQL result; callers narrow the fields they read. */
type Row = Record<string, unknown>;

async function seedTasks(tx: TransactionSql, f: Fixture): Promise<Ids> {
  const add = async (employeeId: string, key: string, owner = "hr") => {
    const [row] = await tx`
      INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on)
      VALUES (${employeeId}, ${key}, ${key}, ${owner}, '2026-09-01')
      RETURNING id`;
    return row.id as string;
  };
  return {
    own: await add(f.employeeId, "own_task", "employee"),
    teammate: await add(f.teammateEmployeeId, "teammate_task", "manager"),
    colleague: await add(f.colleagueEmployeeId, "colleague_task"),
  };
}

const withSeed =
  (keep: (ids: Ids) => void) => async (tx: TransactionSql, f: Fixture) => {
    keep(await seedTasks(tx, f));
  };

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: onboarding checklist",
  () => {
    describe("seed and defaults", () => {
      test("the default checklist has seven active templates with valid owners", async () => {
        const rows = await asRole<Array<{ key: string; owner: string }>>(
          "owner",
          (tx) =>
            tx`SELECT key, owner, category, due_offset_days FROM public.onboarding_task_templates
             WHERE active ORDER BY sort_order`,
        );
        expect(rows.map((r: Row) => r.key)).toEqual([
          "email_and_system_accounts",
          "laptop_and_access_card",
          "id_proof_upload",
          "bank_details",
          "induction_meeting",
          "policy_acknowledgement",
          "thirty_day_check_in",
        ]);
        expect(new Set(rows.map((r: Row) => r.owner))).toEqual(
          new Set(["hr", "manager", "employee"]),
        );
      });

      test("settings default to 6 months and a 7 day reminder", async () => {
        const [row] = await asRole<
          Array<{ probation_months: number; review_reminder_days: number }>
        >(
          "owner",
          (tx) =>
            tx`SELECT probation_months, review_reminder_days FROM public.onboarding_settings`,
        );
        expect(row).toEqual({ probation_months: 6, review_reminder_days: 7 });
      });

      test("settings reject out-of-range values and a second row", async () => {
        await expect(
          asRole("owner", (tx) =>
            run(
              tx`UPDATE public.onboarding_settings SET probation_months = 25`,
            ),
          ),
        ).rejects.toThrow();
        await expect(
          asRole("owner", (tx) =>
            run(tx`INSERT INTO public.onboarding_settings (id) VALUES (false)`),
          ),
        ).rejects.toThrow();
      });

      test("existing people default to confirmed with no probation end date", async () => {
        const [row] = await asRole<
          Array<{
            probation_status: string;
            probation_end_date: string | null;
            probation_confirmed_on: string | null;
          }>
        >(
          "owner",
          (tx, f) =>
            tx`SELECT probation_status, probation_end_date, probation_confirmed_on
             FROM public.employees WHERE id = ${f.employeeId}`,
        );
        expect(row).toEqual({
          probation_status: "confirmed",
          probation_end_date: null,
          probation_confirmed_on: null,
        });
      });

      test("probation status is constrained", async () => {
        await expect(
          asRole("owner", (tx, f) =>
            run(
              tx`UPDATE public.employees SET probation_status = 'maybe' WHERE id = ${f.employeeId}`,
            ),
          ),
        ).rejects.toThrow();
      });

      test("the probation-review cron secret is registered", async () => {
        const rows = await asRole<Array<{ name: string }>>(
          "owner",
          (tx) =>
            tx`SELECT name FROM public.cron_secrets WHERE name = 'probation_review'`,
        );
        expect(rows.length).toBe(1);
      });
    });

    describe("task reads", () => {
      test("an employee sees only their own tasks", async () => {
        let ids!: Ids;
        const rows = await asRole<Array<{ id: string }>>(
          "authenticated",
          (tx) => tx`SELECT id FROM public.onboarding_tasks`,
          { extraSeed: withSeed((i) => (ids = i)) },
        );
        expect(rows.map((r: Row) => r.id)).toEqual([ids.own]);
      });

      test("a colleague's task is not readable by id", async () => {
        let ids!: Ids;
        const rows = await asRole(
          "authenticated",
          (tx) =>
            tx`SELECT id FROM public.onboarding_tasks WHERE id IN (${ids.colleague}, ${ids.teammate})`,
          { extraSeed: withSeed((i) => (ids = i)) },
        );
        expect(rows).toEqual([]);
      });

      for (const persona of ["manager", "team_lead"] as const) {
        test(`a ${persona} sees their own and their team's tasks, not another team's`, async () => {
          let ids!: Ids;
          const rows = await asRole<Array<{ id: string }>>(
            "authenticated",
            (tx) => tx`SELECT id FROM public.onboarding_tasks`,
            { persona, extraSeed: withSeed((i) => (ids = i)) },
          );
          expect(rows.map((r: Row) => r.id).sort()).toEqual(
            [ids.own, ids.teammate].sort(),
          );
        });
      }

      test("HR sees every task", async () => {
        let ids!: Ids;
        const rows = await asRole<Array<{ id: string }>>(
          "authenticated",
          (tx) =>
            tx`SELECT id FROM public.onboarding_tasks WHERE id IN (${ids.own}, ${ids.teammate}, ${ids.colleague})`,
          { persona: "hr_admin", extraSeed: withSeed((i) => (ids = i)) },
        );
        expect(rows.length).toBe(3);
      });

      test("anon sees nothing and cannot even select", async () => {
        await expect(
          asRole(
            "anon",
            (tx) => run(tx`SELECT id FROM public.onboarding_tasks`),
            {
              extraSeed: withSeed(() => {}),
            },
          ),
        ).rejects.toThrow();
      });
    });

    describe("templates, settings and reminder ledgers", () => {
      test("HR reads templates and settings; an employee sees none", async () => {
        const hr = await asRole(
          "authenticated",
          async (tx) => ({
            templates:
              await tx`SELECT key FROM public.onboarding_task_templates`,
            settings:
              await tx`SELECT probation_months FROM public.onboarding_settings`,
          }),
          { persona: "hr_admin" },
        );
        expect(hr.templates.length).toBe(7);
        expect(hr.settings.length).toBe(1);

        const emp = await asRole("authenticated", async (tx) => ({
          templates: await tx`SELECT key FROM public.onboarding_task_templates`,
          settings:
            await tx`SELECT probation_months FROM public.onboarding_settings`,
        }));
        expect(emp.templates).toEqual([]);
        expect(emp.settings).toEqual([]);
      });

      for (const table of [
        "probation_review_notices",
        "onboarding_task_reminders",
      ]) {
        test(`${table} is invisible to signed-in users, HR included`, async () => {
          await expect(
            asRole(
              "authenticated",
              (tx) => run(tx.unsafe(`SELECT * FROM public.${table}`)),
              { persona: "hr_admin" },
            ),
          ).rejects.toThrow();
        });
      }
    });

    describe("browser writes are denied", () => {
      for (const persona of [
        "employee",
        "team_lead",
        "manager",
        "hr_admin",
      ] as const) {
        test(`${persona} cannot insert, update or delete tasks`, async () => {
          let ids!: Ids;
          const seed = withSeed((i) => (ids = i));
          await expect(
            asRole(
              "authenticated",
              (tx, f) =>
                run(
                  tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on)
                   VALUES (${f.employeeId}, 'x', 'x', 'hr', '2026-09-01')`,
                ),
              { persona, extraSeed: seed },
            ),
          ).rejects.toThrow(/permission denied/);
          await expect(
            asRole(
              "authenticated",
              (tx) =>
                run(
                  tx`UPDATE public.onboarding_tasks SET status = 'done', completed_at = now() WHERE id = ${ids.own}`,
                ),
              { persona, extraSeed: seed },
            ),
          ).rejects.toThrow(/permission denied/);
          await expect(
            asRole(
              "authenticated",
              (tx) =>
                run(
                  tx`DELETE FROM public.onboarding_tasks WHERE id = ${ids.own}`,
                ),
              { persona, extraSeed: seed },
            ),
          ).rejects.toThrow(/permission denied/);
        });
      }

      test("HR cannot write templates or settings from the browser", async () => {
        await expect(
          asRole(
            "authenticated",
            (tx) =>
              run(
                tx`UPDATE public.onboarding_task_templates SET active = false`,
              ),
            { persona: "hr_admin" },
          ),
        ).rejects.toThrow(/permission denied/);
        await expect(
          asRole(
            "authenticated",
            (tx) =>
              run(
                tx`UPDATE public.onboarding_settings SET probation_months = 1`,
              ),
            { persona: "hr_admin" },
          ),
        ).rejects.toThrow(/permission denied/);
      });

      test("the service role can write tasks (the server functions' path)", async () => {
        const rows = await asRole("service_role", async (tx, f) => {
          await tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on)
                 VALUES (${f.employeeId}, 'svc', 'svc', 'hr', '2026-09-01')`;
          return tx`SELECT id FROM public.onboarding_tasks WHERE template_key = 'svc'`;
        });
        expect(rows.length).toBe(1);
      });
    });

    describe("task rules", () => {
      test("creation is idempotent per employee and template key", async () => {
        const rows = await asRole("service_role", async (tx, f) => {
          for (let i = 0; i < 3; i += 1) {
            await tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on)
                   VALUES (${f.employeeId}, 'dup', 'dup', 'hr', '2026-09-01')
                   ON CONFLICT (employee_id, template_key) DO NOTHING`;
          }
          return tx`SELECT id FROM public.onboarding_tasks WHERE template_key = 'dup'`;
        });
        expect(rows.length).toBe(1);
      });

      test("a plain duplicate insert is a unique violation", async () => {
        await expect(
          asRole("service_role", async (tx, f) => {
            for (let i = 0; i < 2; i += 1)
              await tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on)
                     VALUES (${f.employeeId}, 'dup', 'dup', 'hr', '2026-09-01')`;
          }),
        ).rejects.toThrow(/unique|duplicate/i);
      });

      test("a closed task needs a completion time and a pending one must not have one", async () => {
        await expect(
          asRole("service_role", (tx, f) =>
            run(
              tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on, status)
               VALUES (${f.employeeId}, 'bad', 'bad', 'hr', '2026-09-01', 'done')`,
            ),
          ),
        ).rejects.toThrow();
        await expect(
          asRole("service_role", (tx, f) =>
            run(
              tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on, completed_at)
               VALUES (${f.employeeId}, 'bad2', 'bad2', 'hr', '2026-09-01', now())`,
            ),
          ),
        ).rejects.toThrow();
      });

      test("owner and status are constrained", async () => {
        await expect(
          asRole("service_role", (tx, f) =>
            run(
              tx`INSERT INTO public.onboarding_tasks (employee_id, template_key, title, owner, due_on)
               VALUES (${f.employeeId}, 'o', 'o', 'janitor', '2026-09-01')`,
            ),
          ),
        ).rejects.toThrow();
      });
    });

    describe("probation columns on employees", () => {
      for (const persona of [
        "employee",
        "team_lead",
        "manager",
        "hr_admin",
      ] as const) {
        test(`${persona} cannot write probation columns from the browser`, async () => {
          for (const patch of [
            "probation_status = 'on_probation'",
            "probation_end_date = '2030-01-01'",
            "probation_confirmed_on = '2030-01-01'",
          ]) {
            await expect(
              asRole(
                "authenticated",
                (tx, f) =>
                  run(
                    tx.unsafe(
                      `UPDATE public.employees SET ${patch} WHERE id = '${f.employeeId}'`,
                    ),
                  ),
                { persona },
              ),
            ).rejects.toThrow(/permission denied/);
          }
        });
      }

      test("a manager cannot change a report's probation either", async () => {
        await expect(
          asRole(
            "authenticated",
            (tx, f) =>
              run(
                tx.unsafe(
                  `UPDATE public.employees SET probation_status = 'confirmed' WHERE id = '${f.teammateEmployeeId}'`,
                ),
              ),
            { persona: "manager" },
          ),
        ).rejects.toThrow(/permission denied/);
      });

      test("the service role sets and clears them", async () => {
        const [row] = await asRole("service_role", async (tx, f) => {
          await tx`UPDATE public.employees
                 SET probation_status = 'on_probation', probation_end_date = '2027-02-27'
                 WHERE id = ${f.employeeId}`;
          return tx`SELECT probation_status, probation_end_date::text AS end
                  FROM public.employees WHERE id = ${f.employeeId}`;
        });
        expect(row).toEqual({
          probation_status: "on_probation",
          end: "2027-02-27",
        });
      });

      test("HR can read a colleague's probation status", async () => {
        const [row] = await asRole<
          Array<{ probation_status: string; probation_end_date: string | null }>
        >(
          "authenticated",
          (tx, f) =>
            tx`SELECT probation_status, probation_end_date FROM public.employees WHERE id = ${f.colleagueEmployeeId}`,
          { persona: "hr_admin" },
        );
        expect(row.probation_status).toBe("confirmed");
      });

      test("a person can read their own probation status", async () => {
        const [row] = await asRole<Array<{ probation_status: string }>>(
          "authenticated",
          (tx, f) =>
            tx`SELECT probation_status FROM public.employees WHERE id = ${f.employeeId}`,
        );
        expect(row.probation_status).toBe("confirmed");
      });
    });
  },
);
