/**
 * A whole payroll run through the real server functions against a real Postgres: create,
 * calculate, recalculate, finalize, publish, and two people publishing at the same moment.
 * The Supabase client is tests/fixtures/pg-supabase.ts, so the triggers, constraints and database
 * functions are the real ones. Storage is in memory.
 *
 * Unlike the other real-database suites these calls commit, so the suite deletes its own rows.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setDefaultTimeout,
  test,
} from "bun:test";

import { pgSupabase, type PgStorage } from "../fixtures/pg-supabase";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

let adminClient: ReturnType<typeof pgSupabase> | null = null;
let realAdminModule: Record<string, unknown> = {};

type Person = { id: string; userId: string; name: string };
type World = {
  teamId: string;
  hr: Person;
  confirmer: Person;
  full: Person;
  absent: Person;
};

// Every server call is many round trips, and this machine or CI may be busy.
setDefaultTimeout(60_000);

const MONTH = "2019-03";
const DAYS = 31;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: a whole payroll run",
  () => {
    let sql: any;
    let payroll: typeof import("@/lib/payroll.server");
    let storage: PgStorage;
    let world: World;

    const asUser = (userId: string) => ({
      supabase: pgSupabase(sql, { role: "authenticated", userId }) as any,
      userId,
    });

    async function seedWorld(): Promise<World> {
      const tag = Math.random().toString(36).slice(2, 10);
      return sql.begin(async (tx: any) => {
        await tx`SET LOCAL session_replication_role = replica`;
        const [{ id: teamId }] = await tx`
          INSERT INTO public.teams (name) VALUES (${`Run Flow ${tag}`}) RETURNING id`;
        const person = async (
          key: string,
          opts: { role?: string; team?: boolean },
        ): Promise<Person> => {
          const email = `run-flow-${key}-${tag}@example.test`;
          const name = `Run Flow ${key}`;
          const [{ id: userId }] = await tx`
            INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${email}) RETURNING id`;
          const [{ id }] = await tx`
            INSERT INTO public.employees
              (user_id, name, email, team_id, join_date, base_salary,
               is_pf_eligible, is_esi_eligible)
            VALUES (${userId}, ${name}, ${email}, ${opts.team ? teamId : null},
                    '2018-01-01', 60000, false, false)
            RETURNING id`;
          if (opts.role)
            await tx`INSERT INTO public.user_roles (user_id, role)
                     VALUES (${userId}, ${opts.role}::public.app_role)`;
          return { id, userId, name };
        };
        const hr = await person("Preparer", { role: "hr_admin" });
        const confirmer = await person("Confirmer", { role: "hr_admin" });
        const full = await person("Full", { team: true });
        const absent = await person("Absent", { team: true });
        const [{ id: presentCode }] = await tx`
          SELECT id FROM public.attendance_codes WHERE short_code = 'P'`;
        for (const p of [full, absent]) {
          await tx`INSERT INTO public.employee_salary_history
                     (employee_id, base_salary, effective_from)
                   VALUES (${p.id}, 60000, '2018-01-01')`;
          await tx`INSERT INTO public.attendance_entries
                     (employee_id, date, code_id, approval_state)
                   SELECT ${p.id}, d::date, ${presentCode}, 'approved'
                     FROM generate_series(${`${MONTH}-01`}::date,
                                          ${`${MONTH}-${DAYS}`}::date, '1 day') d
                    WHERE ${p === full} OR extract(day FROM d) NOT IN (4, 5)`;
        }
        return { teamId, hr, confirmer, full, absent };
      });
    }

    async function removeWorld(w: World) {
      const people = [w.hr, w.confirmer, w.full, w.absent];
      const ids = people.map((p) => p.id);
      const userIds = people.map((p) => p.userId);
      await sql.begin(async (tx: any) => {
        await tx`SET LOCAL session_replication_role = replica`;
        const runs = await tx`
          SELECT id FROM public.payroll_runs WHERE team_id = ${w.teamId}`;
        for (const { id } of runs) {
          await tx`DELETE FROM public.payment_batches WHERE payroll_run_id = ${id}`;
          await tx`DELETE FROM public.payslips WHERE payroll_run_id = ${id}`;
          await tx`DELETE FROM public.payroll_run_overrides WHERE payroll_run_id = ${id}`;
          await tx`DELETE FROM public.payroll_runs WHERE id = ${id}`;
        }
        for (const table of [
          "payslips",
          "attendance_entries",
          "employee_salary_history",
          "payroll_ytd_accumulators",
          "leave_requests",
          "leave_balances",
        ])
          await tx`DELETE FROM public.${tx(table)} WHERE employee_id IN ${tx(ids)}`;
        await tx`DELETE FROM public.notifications WHERE user_id IN ${tx(userIds)}`;
        await tx`DELETE FROM public.audit_logs WHERE actor_user_id IN ${tx(userIds)}`;
        await tx`DELETE FROM public.user_roles WHERE user_id IN ${tx(userIds)}`;
        await tx`DELETE FROM public.employees WHERE id IN ${tx(ids)}`;
        await tx`DELETE FROM public.teams WHERE id = ${w.teamId}`;
        await tx`DELETE FROM auth.users WHERE id IN ${tx(userIds)}`;
      });
    }

    const slips = (runId: string) => sql`
      SELECT employee_id, gross_pay::float8 AS gross_pay, net_pay::float8 AS net_pay,
             loss_of_pay_days::float8 AS lop, pdf_url
        FROM public.payslips WHERE payroll_run_id = ${runId}`;

    const runRow = async (runId: string) =>
      (
        await sql`SELECT status, prepared_by_user_id, confirmed_by_user_id
                    FROM public.payroll_runs WHERE id = ${runId}`
      )[0];

    beforeAll(async () => {
      const { default: postgres } = await import("postgres");
      sql = postgres(testDbUrl!, { max: 4, onnotice: () => {} });
      realAdminModule = {
        ...(await import("@/integrations/supabase/client.server")),
      };
      mock.module("@/integrations/supabase/client.server", () => ({
        supabaseAdmin: new Proxy(
          {},
          { get: (_t, p) => (adminClient as any)[p] },
        ),
      }));
      payroll = await import("@/lib/payroll.server");
    });

    beforeEach(async () => {
      if (world) await removeWorld(world);
      storage = new Map();
      adminClient = pgSupabase(sql, { role: "service_role", storage });
      world = await seedWorld();
    });

    afterAll(async () => {
      if (world) await removeWorld(world);
      mock.module(
        "@/integrations/supabase/client.server",
        () => realAdminModule,
      );
      await sql.end();
    });

    async function calculatedRun(): Promise<string> {
      const created = await payroll.createPayrollRunCore(
        { month: MONTH, teamId: world.teamId },
        asUser(world.hr.userId),
      );
      await payroll.calculatePayrollRunCore(
        { runId: created.runId },
        asUser(world.hr.userId),
      );
      return created.runId;
    }

    async function finalizedRun(): Promise<string> {
      const runId = await calculatedRun();
      await payroll.finalizePayrollRunCore({ runId }, asUser(world.hr.userId));
      return runId;
    }

    test("draft, recalculate, finalize and publish", async () => {
      const runId = await calculatedRun();
      const first = await slips(runId);
      const bySlip = (rows: any[], p: Person) =>
        rows.find((r) => r.employee_id === p.id);
      expect(first).toHaveLength(2);
      expect(bySlip(first, world.full).gross_pay).toBe(60000);
      expect(bySlip(first, world.absent).lop).toBe(2);
      expect(bySlip(first, world.absent).gross_pay).toBe(56000);

      await payroll.calculatePayrollRunCore({ runId }, asUser(world.hr.userId));
      const again = await slips(runId);
      expect(again).toHaveLength(2);
      expect(bySlip(again, world.absent).net_pay).toBe(
        bySlip(first, world.absent).net_pay,
      );

      await payroll.finalizePayrollRunCore({ runId }, asUser(world.hr.userId));
      expect((await runRow(runId)).status).toBe("finalized");

      const published = await payroll.publishPayrollRunCore(
        { runId },
        asUser(world.confirmer.userId),
      );
      expect(published.count).toBe(2);
      expect(published.pdfLinkWarning).toBeNull();
      const run = await runRow(runId);
      expect(run.status).toBe("published");
      expect(run.prepared_by_user_id).toBe(world.hr.userId);
      expect(run.confirmed_by_user_id).toBe(world.confirmer.userId);
      for (const slip of await slips(runId))
        expect(storage.has(`payslips/${slip.pdf_url}`)).toBe(true);

      const [{ n }] = await sql`
        SELECT count(*)::int AS n FROM public.notifications
         WHERE type = 'payslip_published'
           AND user_id IN (${world.full.userId}, ${world.absent.userId})`;
      expect(n).toBe(2);
    });

    test("publishing again after it is published changes nothing", async () => {
      const runId = await finalizedRun();
      await payroll.publishPayrollRunCore(
        { runId },
        asUser(world.confirmer.userId),
      );
      const before = await slips(runId);
      await expect(
        payroll.publishPayrollRunCore(
          { runId },
          asUser(world.confirmer.userId),
        ),
      ).rejects.toThrow("Finalize the run before publishing it.");
      expect(await slips(runId)).toEqual(before);
      expect(storage.size).toBe(2);
    });

    test("two publishes at once leave every payslip with its PDF", async () => {
      const runId = await finalizedRun();
      // Both attempts write their PDFs before either runs the publish step.
      let arrived = 0;
      let release = () => {};
      const bothArrived = new Promise<void>((resolve) => (release = resolve));
      const gated = () => {
        const context = asUser(world.confirmer.userId);
        const { rpc } = context.supabase;
        context.supabase.rpc = async (name: string, args: unknown) => {
          if (name === "publish_payroll_run") {
            if (++arrived === 2) release();
            await bothArrived;
          }
          return rpc(name, args);
        };
        return context;
      };

      const results = await Promise.allSettled([
        payroll.publishPayrollRunCore({ runId }, gated()),
        payroll.publishPayrollRunCore({ runId }, gated()),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((await runRow(runId)).status).toBe("published");
      const rows = await slips(runId);
      expect(rows).toHaveLength(2);
      for (const slip of rows) {
        expect(slip.pdf_url).toBeTruthy();
        expect(storage.has(`payslips/${slip.pdf_url}`)).toBe(true);
      }
      // The refused attempt cleared up after itself.
      expect(storage.size).toBe(2);
    });

    test("an employee can read the file their published payslip points at", async () => {
      const runId = await finalizedRun();
      await payroll.publishPayrollRunCore(
        { runId },
        asUser(world.confirmer.userId),
      );
      const [slip] = await sql`
        SELECT pdf_url FROM public.payslips
         WHERE payroll_run_id = ${runId} AND employee_id = ${world.full.id}`;
      const canRead = async (userId: string, path: string) =>
        (
          await asUser(userId).supabase.rpc("can_access_payslip_file", {
            _user_id: userId,
            _object_name: path,
          })
        ).data;
      expect(await canRead(world.full.userId, slip.pdf_url)).toBe(true);
      expect(await canRead(world.absent.userId, slip.pdf_url)).toBe(false);
    });

    test("a reopened run whose bank sheet was downloaded is not half deleted", async () => {
      const runId = await finalizedRun();
      const hr = asUser(world.hr.userId);
      await payroll.reopenPayrollRunCore(
        { runId, reason: "Attendance was wrong" },
        hr,
      );
      await sql`
        INSERT INTO public.payment_batches
          (payroll_run_id, status, employee_count, total_amount, created_by,
           cancelled_by, cancelled_at, cancel_reason)
        VALUES (${runId}, 'cancelled', 2, 1000, ${world.hr.userId},
                ${world.hr.userId}, now(), 'Wrong file')`;

      await expect(payroll.deletePayrollRunCore({ runId }, hr)).rejects.toThrow(
        "bank sheet",
      );
      expect(await slips(runId)).toHaveLength(2);
    });

    test("a reopened run can be deleted in one step", async () => {
      const runId = await finalizedRun();
      const hr = asUser(world.hr.userId);
      await payroll.reopenPayrollRunCore(
        { runId, reason: "Attendance was wrong" },
        hr,
      );

      await payroll.deletePayrollRunCore({ runId }, hr);
      expect(await runRow(runId)).toBeUndefined();
      expect(await slips(runId)).toHaveLength(0);
    });

    test("saving the file link on a published payslip cannot change its amounts", async () => {
      const runId = await finalizedRun();
      await payroll.publishPayrollRunCore(
        { runId },
        asUser(world.confirmer.userId),
      );
      // As between publishing and saving the link: published, no file yet.
      await sql.begin(async (tx: any) => {
        await tx`SET LOCAL session_replication_role = replica`;
        await tx`UPDATE public.payslips SET pdf_url = NULL
                  WHERE payroll_run_id = ${runId}`;
      });
      const change = async () => {
        await sql`UPDATE public.payslips SET pdf_url = 'a.pdf', net_pay = 1
                   WHERE payroll_run_id = ${runId}`;
      };
      await expect(change()).rejects.toThrow("published payroll run");

      await sql`UPDATE public.payslips SET pdf_url = 'a.pdf'
                 WHERE payroll_run_id = ${runId}`;
      expect((await slips(runId)).map((r: any) => r.pdf_url)).toEqual([
        "a.pdf",
        "a.pdf",
      ]);
    });
  },
);
