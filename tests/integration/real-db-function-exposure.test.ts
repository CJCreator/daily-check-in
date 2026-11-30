/**
 * Audit finding N7 (and the real state of F10 / migration 0030).
 *
 * Postgres grants EXECUTE on every new function to PUBLIC, and anon inherits it. Migration 0030
 * ran `REVOKE EXECUTE ... FROM anon` on eight helpers, which removes only anon's *explicit* entry,
 * so all of them stayed callable by anonymous users through PUBLIC. Worse, `trigger_scheduled_route`
 * builds its URL as `app_base_url || path` and sends the job's cron bearer token in the request, so
 * an anonymous caller could pass a path such as `@attacker.example/x`, turning the URL's host into
 * the attacker's and receiving the token (which authenticates every cron endpoint).
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Row = Record<string, unknown>;

/** Functions an unauthenticated visitor legitimately calls (the sign-in page asks whether sign-up is open). */
const ANON_ALLOWED = ["signup_open"];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: function execute privileges",
  () => {
    // Functions that belong to an extension (btree_gist puts ~200 in public) are excluded: on a hosted
    // database they are owned by a superuser, so the migration role cannot change them, and they are not
    // the application's own surface. Every function the application defines is still covered.
    test("anonymous users can execute only the allow-listed public functions", async () => {
      const rows = await asRole<{ proname: string }[]>(
        "service_role",
        (tx) => tx`
        SELECT p.proname
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prokind = 'f'
          AND has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT EXISTS (
            SELECT 1 FROM pg_depend d
            WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
        ORDER BY 1`,
      );
      const names = [...new Set(rows.map((r: any) => r.proname as string))];
      expect(names.filter((n) => !ANON_ALLOWED.includes(n))).toEqual([]);
    });

    test("anon really can call signup_open (the allow-list is not vacuous)", async () => {
      const rows = await asRole<{ open: boolean }[]>(
        "anon",
        (tx) => tx`SELECT public.signup_open() AS open`,
      );
      expect(rows.length).toBe(1);
    });

    for (const fn of ["trigger_scheduled_route", "purge_stale_bulk_uploads"]) {
      for (const role of ["anon", "authenticated"] as const) {
        test(`${role} cannot execute ${fn}`, async () => {
          const [{ allowed }] = await asRole<{ allowed: boolean }[]>(
            "service_role",
            (tx) => tx`
            SELECT has_function_privilege(${role}, p.oid, 'EXECUTE') AS allowed
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = ${fn}`,
          );
          expect(allowed).toBe(false);
        });
      }
    }

    test("an anonymous caller cannot make the database send a cron token to a host of their choosing", async () => {
      let queued: any[] = [];
      await expect(
        asRole("anon", async (tx) => {
          // Ops has configured the base URL, as the R1 checklist requires.
          await tx.unsafe("RESET ROLE");
          await tx`INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://app.example.test')
                   ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
          await tx.unsafe("SET LOCAL ROLE anon");
          try {
            await tx`SELECT public.trigger_scheduled_route('leave_accrual', '@attacker.example/steal')`;
          } finally {
            // Look at what was queued for sending, whether or not the call was allowed.
            await tx.unsafe("RESET ROLE");
            queued =
              await tx`SELECT url FROM net.http_request_queue WHERE url LIKE '%attacker.example%'`;
          }
        }),
      ).rejects.toThrow(/permission denied/i);
      expect(queued).toEqual([]);
    });

    test("even a privileged caller cannot point the helper at another host: only cron routes are accepted", async () => {
      const queued = await asRole<Row[]>("service_role", async (tx) => {
        await tx`INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://app.example.test')
               ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
        for (const path of [
          "@attacker.example/steal",
          "//attacker.example/steal",
          "/api/public/cron/../../admin",
          "/somewhere/else",
          "",
        ]) {
          await tx`SELECT public.trigger_scheduled_route('leave_accrual', ${path})`;
        }
        return tx`SELECT url FROM net.http_request_queue`;
      });
      expect(queued).toEqual([]);
    });

    test("a valid cron path is still sent, to the configured host, with the job's token", async () => {
      const queued = await asRole<Row[]>("service_role", async (tx) => {
        await tx`INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://app.example.test')
               ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', '/api/public/cron/leave-accrual')`;
        return tx`SELECT url, headers->>'Authorization' AS auth FROM net.http_request_queue`;
      });
      expect(queued.length).toBe(1);
      expect(queued[0].url).toBe(
        "https://app.example.test/api/public/cron/leave-accrual",
      );
      expect(queued[0].auth).toMatch(/^Bearer [0-9a-f]{16,}/);
    });

    test("service_role can still run the scheduled-route helper (the cron path keeps working)", async () => {
      const rows = await asRole<unknown[]>(
        "service_role",
        (tx) =>
          tx`SELECT public.trigger_scheduled_route('leave_accrual', '/api/public/cron/leave-accrual')`,
      );
      expect(rows.length).toBe(1);
    });

    test("signed-in users can still execute the RLS helpers their policies depend on", async () => {
      // If this fails, hardening the grants broke row-level security for everyone.
      const rows = await asRole<unknown[]>(
        "authenticated",
        (tx) =>
          tx`SELECT public.has_role(auth.uid(), 'hr_admin') AS a, public.current_employee_id() AS e, public.can('payroll.run', null) AS i, public.can_view_employee(null) AS v`,
      );
      expect(rows.length).toBe(1);
    });

    // REM-041 (DB-21): no role needs EXECUTE on a trigger function. The trigger still fires.
    test("no trigger function is executable by anon or authenticated", async () => {
      const rows = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT p.oid::regprocedure::text AS fn,
               has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype
          AND (has_function_privilege('anon', p.oid, 'EXECUTE')
               OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))`,
      );
      expect(rows.map((r: any) => r.fn)).toEqual([]);
    });

    // REM-041 (DB-21): every invoker function in public pins its search_path.
    test("every invoker function in public has a fixed search_path", async () => {
      const rows = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT p.oid::regprocedure::text AS fn
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prokind = 'f' AND NOT p.prosecdef AND p.proconfig IS NULL
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
            WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`,
      );
      expect(rows.map((r: any) => r.fn)).toEqual([]);
    });

    // REM-041 (DB-20): the payslip-file helper answers for the caller's session, never for an id the caller passes.
    test("can_access_payslip_file ignores a caller-supplied user id (HR admin with a random id still gets true)", async () => {
      const [{ ok }] = await asRole<Row[]>(
        "authenticated",
        (tx) =>
          tx`SELECT public.can_access_payslip_file('00000000-0000-0000-0000-000000000000'::uuid, 'probe.pdf') AS ok`,
        { persona: "hr_admin" },
      );
      expect(ok).toBe(true);
    });

    test("an employee gets false from the helper for another user's id", async () => {
      const [{ ok }] = await asRole<Row[]>(
        "authenticated",
        (tx, f) =>
          tx`SELECT public.can_access_payslip_file(${f.colleagueEmployeeId}::uuid, 'probe.pdf') AS ok`,
        { persona: "employee" },
      );
      expect(ok).toBe(false);
    });

    test("only signed-in users may execute the payslip-file helper", async () => {
      const rows = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT has_function_privilege('anon', 'public.can_access_payslip_file(uuid,text)'::regprocedure, 'EXECUTE') AS anon_x,
               has_function_privilege('authenticated', 'public.can_access_payslip_file(uuid,text)'::regprocedure, 'EXECUTE') AS auth_x`,
      );
      expect(rows[0]).toEqual({ anon_x: false, auth_x: true });
    });
  },
);
