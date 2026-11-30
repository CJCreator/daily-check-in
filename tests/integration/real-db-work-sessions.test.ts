/**
 * WP 4.9 / decision D5 (bug L7). One work session per employee per day, and an overnight
 * shift closes on its start date.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Each case plants its own rows and rolls back.
 * The app writes work sessions through the service-role client, so the cases run as service_role.
 * The overnight case checks the database side: the open-session lookup and the checkout update.
 * The application logic itself is covered by tests/unit/work-sessions.test.ts.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: one work session per employee per day",
  () => {
    test("the unique key refuses a second session for the same employee and day", async () => {
      const code = await asRole("service_role", async (tx, f) => {
        await tx`INSERT INTO public.work_sessions (employee_id, date)
                 VALUES (${f.employeeId}, '2026-10-20')`;
        try {
          await tx`INSERT INTO public.work_sessions (employee_id, date)
                   VALUES (${f.employeeId}, '2026-10-20')`;
          return null;
        } catch (err: any) {
          return err.code as string;
        }
      });
      expect(code).toBe("23505");
    });

    test("the table has exactly one unique key on (employee_id, date) and no multi-punch key", async () => {
      const rows = await asRole<{ conname: string }[]>(
        "owner",
        (tx) =>
          tx`SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.work_sessions'::regclass AND contype = 'u'`,
      );
      const names = rows.map((r: any) => r.conname as string);
      expect(names).not.toContain("work_sessions_employee_date_punch_unique");

      const [{ n }] = await asRole<{ n: number }[]>(
        "owner",
        (tx) =>
          tx`SELECT count(*)::int AS n
           FROM pg_constraint c
           WHERE c.conrelid = 'public.work_sessions'::regclass
             AND c.contype = 'u'
             AND (
               SELECT array_agg(a.attname::text ORDER BY a.attname::text)
               FROM unnest(c.conkey) AS k(attnum)
               JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
             ) = ARRAY['date', 'employee_id']`,
      );
      expect(n).toBe(1);
    });

    test("an overnight session dated its start day is found and closed by a checkout after midnight", async () => {
      const result = await asRole("service_role", async (tx, f) => {
        // The clock trigger (0044) only lets check_in_at sit within 15 minutes of now, so the
        // session is checked in just now but dated the IST day before today, as an overnight
        // session would be. The checkout after midnight then looks at today and yesterday.
        const [planted] = await tx`
          INSERT INTO public.work_sessions (employee_id, date, check_in_at)
          VALUES (${f.employeeId}, (now() AT TIME ZONE 'Asia/Kolkata')::date - 1, now())
          RETURNING id`;

        const [open] = await tx`
          SELECT id FROM public.work_sessions
          WHERE employee_id = ${f.employeeId}
            AND date IN ((now() AT TIME ZONE 'Asia/Kolkata')::date - 1, (now() AT TIME ZONE 'Asia/Kolkata')::date)
            AND check_out_at IS NULL
          ORDER BY date DESC
          LIMIT 1`;

        const [closed] = await tx`
          UPDATE public.work_sessions
          SET check_out_at = now()
          WHERE id = ${open.id}
          RETURNING id, check_out_at`;

        return { plantedId: planted.id, openId: open.id, closed };
      });

      expect(result.openId).toBe(result.plantedId);
      expect(result.closed.id).toBe(result.plantedId);
      expect(result.closed.check_out_at).not.toBeNull();
    });
  },
);
