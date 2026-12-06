/**
 * Audit R1 / N8. `trigger_scheduled_route()` used to `RAISE NOTICE` and return whenever the base URL
 * or the job's token was missing. A NOTICE goes to the database log, not to anyone looking at the
 * System Health screen, so a schedule that was never wired up looked exactly like one that is fine.
 * A skipped call must now leave a failed run in `cron_job_runs`, once per reason per day.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";
import type postgres from "postgres";

/** The transaction handle passed to the real-database helpers. */
type Tx = postgres.TransactionSql;

const PATH = "/api/public/cron/leave-accrual";
const failuresFor = (tx: Tx, job: string) =>
  tx`SELECT status, error_message FROM public.cron_job_runs WHERE job_name = ${job} ORDER BY created_at`;
const setBaseUrl = (tx: Tx) =>
  tx`INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://app.example.test')
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`;

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: a skipped scheduled call is visible",
  () => {
    test("no base URL configured: a failed run is recorded that says so", async () => {
      const rows = await asRole("service_role", async (tx) => {
        await tx`DELETE FROM public.app_config WHERE key = 'app_base_url'`;
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', ${PATH})`;
        return failuresFor(tx, "leave_accrual");
      });
      expect(rows.length).toBe(1);
      expect(rows[0].status).toBe("failure");
      expect(rows[0].error_message).toContain("app_base_url");
    });

    test("no token for the job: a failed run is recorded that says so", async () => {
      const rows = await asRole("service_role", async (tx) => {
        await setBaseUrl(tx);
        await tx`DELETE FROM public.cron_secrets WHERE name = 'leave_accrual'`;
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', ${PATH})`;
        return failuresFor(tx, "leave_accrual");
      });
      expect(rows.length).toBe(1);
      expect(rows[0].error_message).toMatch(/token/i);
    });

    test("a path that is not a cron route is refused and recorded", async () => {
      const rows = await asRole("service_role", async (tx) => {
        await setBaseUrl(tx);
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', '@attacker.example/x')`;
        return failuresFor(tx, "leave_accrual");
      });
      expect(rows.length).toBe(1);
      expect(rows[0].error_message).toMatch(/not a cron route/i);
    });

    test("the same problem is recorded once a day, not every time the schedule fires", async () => {
      const rows = await asRole("service_role", async (tx) => {
        await tx`DELETE FROM public.app_config WHERE key = 'app_base_url'`;
        for (let i = 0; i < 5; i++) {
          await tx`SELECT public.trigger_scheduled_route('work_sessions', '/api/public/cron/work-sessions')`;
        }
        return failuresFor(tx, "work_sessions");
      });
      expect(rows.length).toBe(1);
    });

    test("different problems for the same job are each recorded", async () => {
      const rows = await asRole("service_role", async (tx) => {
        await tx`DELETE FROM public.app_config WHERE key = 'app_base_url'`;
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', ${PATH})`;
        await setBaseUrl(tx);
        await tx`DELETE FROM public.cron_secrets WHERE name = 'leave_accrual'`;
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', ${PATH})`;
        return failuresFor(tx, "leave_accrual");
      });
      expect(rows.length).toBe(2);
    });

    test("a correctly configured call records no failure and still sends the request", async () => {
      const { rows, queued } = await asRole("service_role", async (tx) => {
        await setBaseUrl(tx);
        await tx`SELECT public.trigger_scheduled_route('leave_accrual', ${PATH})`;
        return {
          rows: await failuresFor(tx, "leave_accrual"),
          queued: await tx`SELECT url FROM net.http_request_queue`,
        };
      });
      expect(rows.length).toBe(0);
      expect(queued.length).toBe(1);
    });
  },
);
