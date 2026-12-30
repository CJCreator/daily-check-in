/**
 * WP 6.9 data retention against a real Postgres (TEST_DATABASE_URL). Covers who may read and write
 * the policies, the statutory floor, dry-run versus purge counts, the rows that must be kept
 * (younger than the floor, open payroll run, employee not archived) and audit_logs, which is never
 * a retention type. Every case rolls back.
 */
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { describe, expect, test } from "bun:test";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

type Planted = {
  archivedId: string;
  oldEntry: string;
  youngEntry: string;
  openRunEntry: string;
  closedRunEntry: string;
};

/** Plants an archived employee with records of several ages, as the connection owner. */
async function plant(tx: postgres.ISql, f: Fixture): Promise<Planted> {
  const [{ id: archivedId }] = await tx`
    INSERT INTO public.employees (name, email, team_id, offboarding_status)
    VALUES ('Archived Person', ${`archived-${f.userId}@example.test`}, ${f.teamId}, 'settled_and_archived')
    RETURNING id`;
  const entry = async (employeeId: string, date: string) => {
    const [{ id }] = await tx`
      INSERT INTO public.attendance_entries (employee_id, date, code_id)
      VALUES (${employeeId}, ${date}, ${f.attendanceCodeId}) RETURNING id`;
    return id as string;
  };
  const oldEntry = await entry(archivedId, daysAgo(3000));
  const youngEntry = await entry(archivedId, daysAgo(1000));
  // Draft run covering one old day: its rows are still needed. A published run does not protect.
  const openDay = daysAgo(4000);
  const closedDay = daysAgo(4100);
  await tx`INSERT INTO public.payroll_runs (period_start, period_end, status)
           VALUES (${openDay}, ${openDay}, 'draft')`;
  await tx`INSERT INTO public.payroll_runs (period_start, period_end, status)
           VALUES (${closedDay}, ${closedDay}, 'published')`;
  const openRunEntry = await entry(archivedId, openDay);
  const closedRunEntry = await entry(archivedId, closedDay);
  // An active employee's old entry must survive everything.
  await entry(f.employeeId, daysAgo(3000));
  await tx`INSERT INTO public.work_sessions (employee_id, date, check_in_at)
           VALUES (${archivedId}, ${daysAgo(3000)}, now() - interval '3000 days')`;
  await tx`INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days)
           VALUES (${archivedId}, 2001, ${f.attendanceCodeId}, 3)`;
  await tx`INSERT INTO public.notifications (user_id, type, message, created_at)
           VALUES (${f.userId}, 'test', 'old news', now() - interval '3000 days')`;
  await tx`INSERT INTO public.audit_logs (actor_user_id, action, entity_type, created_at)
           VALUES (${f.userId}, 'ancient.entry', 'fixture', now() - interval '9000 days')`;
  return { archivedId, oldEntry, youngEntry, openRunEntry, closedRunEntry };
}

const exists = async (tx: postgres.ISql, table: string, id: string) =>
  (await tx.unsafe(`SELECT 1 FROM public.${table} WHERE id = $1`, [id]))
    .length === 1;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: data retention",
  () => {
    describe("who can read the policies and runs", () => {
      const read = (persona: Persona) =>
        asRole(
          "authenticated",
          async (tx) => ({
            policies:
              await tx`SELECT record_type FROM public.retention_policies`,
            runs: await tx`SELECT id FROM public.retention_runs`,
          }),
          {
            persona,
            extraSeed: (tx) =>
              tx`INSERT INTO public.retention_runs (mode, counts) VALUES ('dry_run', '{}')`,
          },
        );

      for (const persona of ["employee", "team_lead", "manager"] as Persona[]) {
        test(`${persona} sees no policies and no runs`, async () => {
          const r = await read(persona);
          expect(r.policies.length).toBe(0);
          expect(r.runs.length).toBe(0);
        });
      }

      test("a holder of settings.manage (hr_admin) sees both", async () => {
        const r = await read("hr_admin");
        expect(r.policies.length).toBeGreaterThanOrEqual(11);
        expect(r.runs.length).toBeGreaterThanOrEqual(1);
      });

      test("anon sees nothing and cannot even select", async () => {
        await expect(
          asRole("anon", (tx) => tx`SELECT * FROM public.retention_policies`),
        ).rejects.toThrow();
      });
    });

    describe("who can write", () => {
      for (const persona of ["employee", "manager", "hr_admin"] as Persona[]) {
        test(`${persona} cannot write policies directly (writes go through the server function)`, async () => {
          await expect(
            asRole(
              "authenticated",
              (tx) =>
                tx`UPDATE public.retention_policies SET retention_days = 99999 WHERE record_type = 'notifications'`,
              { persona },
            ),
          ).rejects.toThrow();
          await expect(
            asRole(
              "authenticated",
              (tx) => tx`DELETE FROM public.retention_runs`,
              { persona },
            ),
          ).rejects.toThrow();
          await expect(
            asRole(
              "authenticated",
              (tx) =>
                tx`INSERT INTO public.retention_runs (mode) VALUES ('execute')`,
              { persona },
            ),
          ).rejects.toThrow();
        });
      }

      test("the service role (the server function) can change a period", async () => {
        const rows = await asRole<Array<{ retention_days: number }>>(
          "service_role",
          (tx) => tx`UPDATE public.retention_policies SET retention_days = 500
                   WHERE record_type = 'notifications' RETURNING retention_days`,
        );
        expect(rows[0].retention_days).toBe(500);
      });
    });

    describe("the statutory floor is enforced by the database", () => {
      test("seeded floors: 8 years for payroll and tax, 3 years for attendance and leave", async () => {
        const rows = await asRole<
          Array<{
            record_type: string;
            statutory_minimum_days: number;
            retention_days: number;
          }>
        >(
          "service_role",
          (tx) =>
            tx`SELECT record_type, statutory_minimum_days, retention_days FROM public.retention_policies`,
        );
        const by = Object.fromEntries(
          rows.map((r) => [r.record_type, r.statutory_minimum_days]),
        );
        for (const t of [
          "payroll_runs",
          "payslips",
          "fnf_settlements",
          "employee_tax_declarations",
        ]) {
          expect(by[t]).toBe(2920);
        }
        for (const t of [
          "attendance_entries",
          "work_sessions",
          "leave_requests",
          "leave_balances",
        ]) {
          expect(by[t]).toBe(1095);
        }
        for (const r of rows) {
          expect(r.retention_days).toBeGreaterThanOrEqual(
            r.statutory_minimum_days,
          );
        }
      });

      test("a period below the minimum is rejected, even for the service role", async () => {
        await expect(
          asRole(
            "service_role",
            (
              tx,
            ) => tx`UPDATE public.retention_policies SET retention_days = 1094
                     WHERE record_type = 'attendance_entries'`,
          ),
        ).rejects.toThrow(/statutory_floor/);
      });

      test("exactly the minimum is allowed", async () => {
        const rows = await asRole<Array<{ retention_days: number }>>(
          "service_role",
          (tx) => tx`UPDATE public.retention_policies SET retention_days = 1095
                   WHERE record_type = 'attendance_entries' RETURNING retention_days`,
        );
        expect(rows[0].retention_days).toBe(1095);
      });

      test("the minimum cannot be lowered by an API role", async () => {
        await expect(
          asRole(
            "service_role",
            (
              tx,
            ) => tx`UPDATE public.retention_policies SET statutory_minimum_days = 0
                     WHERE record_type = 'payslips'`,
          ),
        ).rejects.toThrow(/migration/);
      });

      test("record types cannot be added, renamed or removed by an API role", async () => {
        await expect(
          asRole(
            "service_role",
            (tx) =>
              tx`INSERT INTO public.retention_policies (record_type, label, retention_days) VALUES ('x', 'x', 10)`,
          ),
        ).rejects.toThrow(/migration/);
        await expect(
          asRole(
            "service_role",
            (tx) =>
              tx`DELETE FROM public.retention_policies WHERE record_type = 'payslips'`,
          ),
        ).rejects.toThrow(/migration/);
      });

      test("a migration (the owner) can change the minimum", async () => {
        const rows = await asRole<Array<{ statutory_minimum_days: number }>>(
          "owner",
          (
            tx,
          ) => tx`UPDATE public.retention_policies SET statutory_minimum_days = 1200, retention_days = 2000
                   WHERE record_type = 'leave_balances' RETURNING statutory_minimum_days`,
        );
        expect(rows[0].statutory_minimum_days).toBe(1200);
      });

      test("a type without an executor cannot be switched on", async () => {
        await expect(
          asRole(
            "service_role",
            (tx) =>
              tx`UPDATE public.retention_policies SET enabled = true WHERE record_type = 'payslips'`,
          ),
        ).rejects.toThrow(/enabled_needs_executor/);
      });
    });

    describe("audit_logs is never a retention type", () => {
      test("no policy row can name it", async () => {
        await expect(
          asRole(
            "owner",
            (tx) =>
              tx`INSERT INTO public.retention_policies (record_type, label, retention_days) VALUES ('audit_logs', 'Audit', 99999)`,
          ),
        ).rejects.toThrow(/never_audit/);
      });

      test("the candidate selector refuses it", async () => {
        await expect(
          asRole(
            "service_role",
            (tx) =>
              tx`SELECT * FROM public.retention_candidates('audit_logs', '2999-01-01')`,
          ),
        ).rejects.toThrow(/never subject to retention/);
      });

      test("no seeded policy and no run touches it", async () => {
        const r = await asRole(
          "service_role",
          async (tx) => {
            const policies =
              await tx`SELECT record_type FROM public.retention_policies`;
            await tx`SELECT public.retention_run('dry_run', NULL)`;
            await tx`SELECT public.retention_run('execute', gen_random_uuid())`;
            const left =
              await tx`SELECT 1 FROM public.audit_logs WHERE action = 'ancient.entry'`;
            return { policies, left };
          },
          { extraSeed: async (tx, f) => void (await plant(tx, f)) },
        );
        expect(
          r.policies.map((p: { record_type: string }) => p.record_type),
        ).not.toContain("audit_logs");
        expect(r.left.length).toBe(1);
      });
    });

    describe("functions are not callable from the browser", () => {
      test("authenticated and anon cannot run a retention function", async () => {
        for (const role of ["authenticated", "anon"] as const) {
          await expect(
            asRole(
              role,
              (tx) => tx`SELECT public.retention_run('dry_run', NULL)`,
            ),
          ).rejects.toThrow();
        }
      });
    });

    test("the failed notice log is trimmed after 90 days (item 64)", async () => {
      const left = await asRole("service_role", async (tx, f) => {
        await tx`INSERT INTO public.system_events (kind, detail, created_at) VALUES
                 ('cliq_not_sent', 'old', now() - interval '100 days'),
                 ('cliq_not_sent', 'recent', now() - interval '10 days')`;
        await tx`SELECT public.retention_run('dry_run', ${f.userId})`;
        await tx`SELECT public.retention_run('execute', ${f.userId})`;
        return tx`SELECT detail FROM public.system_events`;
      });
      expect(left.map((r: { detail: string }) => r.detail)).toEqual(["recent"]);
    });

    test("the clean-up still runs when the failed notice log is missing (item 64)", async () => {
      const update = readFileSync(
        "drizzle/migrations/0184_system_events_retention.sql",
        "utf8",
      );
      const runs = await asRole("owner", async (tx, f) => {
        await tx`DROP TABLE public.system_events`;
        await tx.unsafe(update);
        await tx`SELECT public.retention_run('dry_run', ${f.userId})`;
        await tx`SELECT public.retention_run('execute', ${f.userId})`;
        return tx`SELECT counts FROM public.retention_runs WHERE mode = 'execute' AND started_by = ${f.userId}`;
      });
      expect(
        runs.map(
          (r: { counts: Record<string, number> }) => r.counts.system_events,
        ),
      ).toEqual([0]);
    });

    describe("dry run then purge", () => {
      test("a purge is refused without a fresh dry run", async () => {
        await expect(
          asRole(
            "service_role",
            (tx, f) => tx`SELECT public.retention_run('execute', ${f.userId})`,
          ),
        ).rejects.toThrow(/fresh dry run/);
      });

      test("a purge is refused when the settings changed after the dry run", async () => {
        await expect(
          asRole("service_role", async (tx, f) => {
            await tx`SELECT public.retention_run('dry_run', ${f.userId})`;
            await tx`UPDATE public.retention_policies SET updated_at = now() + interval '1 second'
                   WHERE record_type = 'notifications'`;
            await tx`SELECT public.retention_run('execute', ${f.userId})`;
          }),
        ).rejects.toThrow(/fresh dry run/);
      });

      test("dry run counts equal purge counts, and the right rows go", async () => {
        let planted!: Planted;
        const r = await asRole(
          "service_role",
          async (tx, f) => {
            const [dry] =
              await tx`SELECT public.retention_run('dry_run', ${f.userId}) AS r`;
            const dryCount =
              await tx`SELECT count(*)::int AS n FROM public.attendance_entries`;
            const [exec] =
              await tx`SELECT public.retention_run('execute', ${f.userId}) AS r`;
            const left = {
              old: await exists(tx, "attendance_entries", planted.oldEntry),
              young: await exists(tx, "attendance_entries", planted.youngEntry),
              open: await exists(
                tx,
                "attendance_entries",
                planted.openRunEntry,
              ),
              closed: await exists(
                tx,
                "attendance_entries",
                planted.closedRunEntry,
              ),
            };
            const archived =
              await tx`SELECT record_type, source_id FROM public.retention_archive`;
            const activeKept =
              await tx`SELECT 1 FROM public.attendance_entries WHERE employee_id = ${f.employeeId}`;
            const audit =
              await tx`SELECT actor_user_id, metadata FROM public.audit_logs WHERE action = 'retention_purge'`;
            const sessions =
              await tx`SELECT 1 FROM public.work_sessions WHERE employee_id = ${planted.archivedId}`;
            const balances =
              await tx`SELECT 1 FROM public.leave_balances WHERE employee_id = ${planted.archivedId}`;
            const notes =
              await tx`SELECT 1 FROM public.notifications WHERE message = 'old news'`;
            const runs =
              await tx`SELECT mode, counts FROM public.retention_runs ORDER BY started_at, mode DESC`;
            return {
              dry: dry.r,
              exec: exec.r,
              dryCount,
              left,
              archived,
              activeKept,
              audit,
              sessions,
              balances,
              notes,
              runs,
              f,
            };
          },
          {
            extraSeed: async (tx, f) => {
              planted = await plant(tx, f);
            },
          },
        );

        expect(r.exec.counts).toEqual(r.dry.counts);
        expect(r.dry.counts.attendance_entries).toBeGreaterThanOrEqual(2);
        expect(r.left).toEqual({
          old: false,
          young: true,
          open: true,
          closed: false,
        });
        // Payroll-related types are never part of a run.
        for (const t of [
          "payroll_runs",
          "payslips",
          "fnf_settlements",
          "employee_tax_declarations",
          "audit_logs",
        ]) {
          expect(Object.keys(r.exec.counts)).not.toContain(t);
        }
        // Archive policies copied the rows first.
        expect(
          r.archived.some(
            (a: { source_id: string }) => a.source_id === planted.oldEntry,
          ),
        ).toBe(true);
        // The active employee's old entry is untouched.
        expect(r.activeKept.length).toBe(1);
        expect(r.sessions.length).toBe(0);
        expect(r.balances.length).toBe(0);
        // notifications is a purge type: gone, and not archived.
        expect(r.notes.length).toBe(0);
        expect(
          r.archived.some(
            (a: { record_type: string }) => a.record_type === "notifications",
          ),
        ).toBe(false);
        // The purge is audited as critical, with the counts, by the requesting admin.
        expect(r.audit.length).toBe(1);
        expect(r.audit[0].actor_user_id).toBe(r.f.userId);
        expect(r.audit[0].metadata.critical).toBe(true);
        expect(r.audit[0].metadata.counts).toEqual(r.exec.counts);
        // Both runs are recorded.
        expect(r.runs.map((x: { mode: string }) => x.mode).sort()).toEqual([
          "dry_run",
          "execute",
        ]);
      });

      test("a dry run changes nothing and writes no audit row", async () => {
        let planted!: Planted;
        const r = await asRole(
          "service_role",
          async (tx) => {
            await tx`SELECT public.retention_run('dry_run', NULL)`;
            return {
              old: await exists(tx, "attendance_entries", planted.oldEntry),
              archive: await tx`SELECT 1 FROM public.retention_archive`,
              audit:
                await tx`SELECT 1 FROM public.audit_logs WHERE action = 'retention_purge'`,
            };
          },
          { extraSeed: async (tx, f) => void (planted = await plant(tx, f)) },
        );
        expect(r.old).toBe(true);
        expect(r.archive.length).toBe(0);
        expect(r.audit.length).toBe(0);
      });
    });

    describe("records younger than the floor are kept", () => {
      test("even at the minimum period, a 1000-day-old attendance entry survives", async () => {
        let planted!: Planted;
        const left = await asRole(
          "service_role",
          async (tx, f) => {
            await tx`UPDATE public.retention_policies SET retention_days = 1095, updated_at = now() - interval '1 hour'
                   WHERE record_type IN ('attendance_entries', 'work_sessions')`;
            await tx`SELECT public.retention_run('dry_run', ${f.userId})`;
            await tx`SELECT public.retention_run('execute', ${f.userId})`;
            return {
              young: await exists(tx, "attendance_entries", planted.youngEntry),
              old: await exists(tx, "attendance_entries", planted.oldEntry),
            };
          },
          { extraSeed: async (tx, f) => void (planted = await plant(tx, f)) },
        );
        expect(left.young).toBe(true);
        expect(left.old).toBe(false);
      });

      test("an employee who is not archived keeps every record, however old", async () => {
        let entryId = "";
        const kept = await asRole(
          "service_role",
          async (tx, f) => {
            await tx`SELECT public.retention_run('dry_run', ${f.userId})`;
            await tx`SELECT public.retention_run('execute', ${f.userId})`;
            return exists(tx, "attendance_entries", entryId);
          },
          {
            extraSeed: async (tx, f) => {
              const [{ id }] = await tx`
              INSERT INTO public.attendance_entries (employee_id, date, code_id)
              VALUES (${f.teammateEmployeeId}, ${daysAgo(5000)}, ${f.attendanceCodeId}) RETURNING id`;
              entryId = id;
              // In the alumni window: not archived yet.
              await tx`UPDATE public.employees SET offboarding_status = 'alumni' WHERE id = ${f.teammateEmployeeId}`;
            },
          },
        );
        expect(kept).toBe(true);
      });

      test("payslips and payroll runs are never removed", async () => {
        const kept = await asRole("service_role", async (tx, f) => {
          await tx`SELECT public.retention_run('dry_run', ${f.userId})`;
          await tx`SELECT public.retention_run('execute', ${f.userId})`;
          return {
            slip: await exists(tx, "payslips", f.payslipId),
            run: await exists(tx, "payroll_runs", f.payrollRunId),
          };
        });
        expect(kept).toEqual({ slip: true, run: true });
      });
    });

    describe("the weekly job", () => {
      test("is scheduled and has a token", async () => {
        const [secret] = await asRole<Array<{ n: number }>>(
          "service_role",
          (tx) =>
            tx`SELECT count(*)::int AS n FROM public.cron_secrets WHERE name = 'retention'`,
        );
        expect(secret.n).toBe(1);
      });
    });
  },
);
