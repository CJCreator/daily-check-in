/**
 * HR's per-person confirmations on a payroll run ("Confirm no salary", "Allow zero salary")
 * against a real Postgres, so the table's own unique index and guard triggers are exercised.
 * These calls commit, so the suite deletes its own rows.
 */
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  mock,
  setDefaultTimeout,
  test,
} from "bun:test";

import { pgSupabase } from "../fixtures/pg-supabase";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

let adminClient: ReturnType<typeof pgSupabase> | null = null;
let realAdminModule: Record<string, unknown> = {};

setDefaultTimeout(60_000);

const MONTH = "2019-04";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: confirming no salary on a payroll run",
  () => {
    let sql: any;
    let payroll: typeof import("@/lib/payroll.server");
    let teamId: string;
    let hr: { id: string; userId: string };
    let away: { id: string; userId: string };
    let unpaid: { id: string; userId: string };

    const asHr = () => ({
      supabase: pgSupabase(sql, {
        role: "authenticated",
        userId: hr.userId,
      }) as any,
      userId: hr.userId,
    });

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
      adminClient = pgSupabase(sql, {
        role: "service_role",
        storage: new Map(),
      });

      const tag = Math.random().toString(36).slice(2, 10);
      await sql.begin(async (tx: any) => {
        await tx`SET LOCAL session_replication_role = replica`;
        [{ id: teamId }] = await tx`
          INSERT INTO public.teams (name) VALUES (${`No Attendance ${tag}`}) RETURNING id`;
        const person = async (
          key: string,
          salary: number,
          team: string | null,
        ) => {
          const email = `no-att-${key}-${tag}@example.test`;
          const [{ id: userId }] = await tx`
            INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${email}) RETURNING id`;
          const [{ id }] = await tx`
            INSERT INTO public.employees
              (user_id, name, email, team_id, join_date, base_salary,
               is_pf_eligible, is_esi_eligible)
            VALUES (${userId}, ${`No Attendance ${key}`}, ${email}, ${team},
                    '2018-01-01', ${salary}, false, false)
            RETURNING id`;
          return { id: id as string, userId: userId as string };
        };
        hr = await person("Preparer", 60000, null);
        await tx`INSERT INTO public.user_roles (user_id, role)
                 VALUES (${hr.userId}, 'hr_admin'::public.app_role)`;
        away = await person("Away", 60000, teamId);
        unpaid = await person("Unpaid", 0, teamId);
      });
    });

    afterAll(async () => {
      const people = [hr, away, unpaid].filter(Boolean);
      const ids = people.map((p) => p.id);
      const userIds = people.map((p) => p.userId);
      await sql.begin(async (tx: any) => {
        await tx`SET LOCAL session_replication_role = replica`;
        const runs = await tx`
          SELECT id FROM public.payroll_runs WHERE team_id = ${teamId}`;
        for (const { id } of runs) {
          await tx`DELETE FROM public.payslips WHERE payroll_run_id = ${id}`;
          await tx`DELETE FROM public.payroll_run_overrides WHERE payroll_run_id = ${id}`;
          await tx`DELETE FROM public.payroll_runs WHERE id = ${id}`;
        }
        await tx`DELETE FROM public.payroll_ytd_accumulators WHERE employee_id IN ${tx(ids)}`;
        await tx`DELETE FROM public.notifications WHERE user_id IN ${tx(userIds)}`;
        await tx`DELETE FROM public.audit_logs WHERE actor_user_id IN ${tx(userIds)}`;
        await tx`DELETE FROM public.user_roles WHERE user_id IN ${tx(userIds)}`;
        await tx`DELETE FROM public.employees WHERE id IN ${tx(ids)}`;
        await tx`DELETE FROM public.teams WHERE id = ${teamId}`;
        await tx`DELETE FROM auth.users WHERE id IN ${tx(userIds)}`;
      });
      mock.module(
        "@/integrations/supabase/client.server",
        () => realAdminModule,
      );
      await sql.end();
    });

    test("zero salary and no attendance are confirmed separately, then the run finalizes", async () => {
      const { runId } = await payroll.createPayrollRunCore(
        { month: MONTH, teamId },
        asHr(),
      );
      const confirm = (
        employeeId: string,
        kind: "missing_salary" | "no_attendance",
      ) =>
        payroll.overrideBlockerCore(
          { runId, employeeId, leaveRequestId: null, kind, note: null },
          asHr(),
        );
      const held = async () =>
        (await payroll.listRunBlockersCore({ runId }, asHr()))
          .map((b) => `${b.kind}:${b.employee_id}`)
          .sort();

      expect(await held()).toEqual(
        [
          `missing_salary:${unpaid.id}`,
          `no_attendance:${away.id}`,
          `no_attendance:${unpaid.id}`,
        ].sort(),
      );

      // Twice each: a second click must not fail or add a row.
      await confirm(unpaid.id, "missing_salary");
      await confirm(unpaid.id, "missing_salary");
      await payroll.calculatePayrollRunCore({ runId }, asHr());
      // Awaited directly: `expect().rejects` can stall the database driver under Bun.
      const refused = await payroll
        .finalizePayrollRunCore({ runId }, asHr())
        .then(
          () => "finalized",
          (e: Error) => e.message,
        );
      expect(refused).toContain(
        "No Attendance Away has no approved attendance",
      );

      await confirm(away.id, "no_attendance");
      await confirm(away.id, "no_attendance");
      expect(await held()).toEqual([]);
      await payroll.finalizePayrollRunCore({ runId }, asHr());

      const rows = await sql`
        SELECT employee_id, kind FROM public.payroll_run_overrides
         WHERE payroll_run_id = ${runId}`;
      expect(rows.map((r: any) => `${r.kind}:${r.employee_id}`).sort()).toEqual(
        [`missing_salary:${unpaid.id}`, `no_attendance:${away.id}`].sort(),
      );
      const slips = await sql`
        SELECT net_pay::float8 AS net FROM public.payslips
         WHERE payroll_run_id = ${runId}`;
      expect(slips.map((s: any) => s.net)).toEqual([0, 0]);
    });
  },
);
