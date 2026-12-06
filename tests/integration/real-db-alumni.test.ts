/**
 * WP 4.8 (D6): an employee who has settled moves to the `alumni` state with
 * alumni_access_until = settlement + 90 days. Against a real Postgres, an alumni user can read their
 * own published payslip inside that window and loses the read once it closes.
 *
 * The window end is what the RLS helper alumni_access_active reads for `alumni` rows (migration 0081).
 * The 90-day value comes from alumniAccessUntil in src/lib/fnf.ts, which is what finalize writes.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); every case rolls back.
 */
import type postgres from "postgres";
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { alumniAccessUntil } from "../../src/lib/fnf";
import { skipWithoutDb } from "./skip-guard";

const DAY_MS = 24 * 60 * 60 * 1000;
const PAYSLIP_PERIOD = "2031-03-01"; // tags the rows this file plants

/**
 * Plants a published run with a payslip for the signed-in employee, then moves that employee to
 * `alumni`. `daysSinceSettlement` sets when the settlement happened; the window end is computed by
 * the same helper finalize uses, so the test checks the production rule rather than a copy of it.
 */
function alumniWithPayslip(daysSinceSettlement: number) {
  return async (tx: postgres.ISql, f: Fixture) => {
    const [{ run_id }] = await tx`
      INSERT INTO public.payroll_runs (period_start, period_end, status)
      VALUES (${PAYSLIP_PERIOD}, '2031-03-31', 'published') RETURNING id AS run_id`;
    await tx`
      INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
      VALUES (${run_id}, ${f.employeeId}, ${PAYSLIP_PERIOD}, '2031-03-31')`;

    const settledAt = new Date(Date.now() - daysSinceSettlement * DAY_MS);
    const until = alumniAccessUntil(settledAt.toISOString(), 90);
    await tx`
      UPDATE public.employees
      SET offboarding_status = 'alumni',
          alumni_access_until = ${until},
          active = false,
          last_working_day = ${settledAt.toISOString().slice(0, 10)},
          exit_date = ${settledAt.toISOString().slice(0, 10)}
      WHERE id = ${f.employeeId}`;
  };
}

const payslipsSeen = (daysSinceSettlement: number) =>
  asRole(
    "authenticated",
    async (tx) =>
      (
        await tx`SELECT 1 FROM public.payslips WHERE period_start = ${PAYSLIP_PERIOD}`
      ).length,
    { persona: "employee", extraSeed: alumniWithPayslip(daysSinceSettlement) },
  );

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: alumni payslip window (D6)",
  () => {
    test("the alumni window is 90 days from settlement", () => {
      const settled = "2031-01-01T10:00:00.000Z";
      const until = Date.parse(alumniAccessUntil(settled));
      expect(until - Date.parse(settled)).toBe(90 * DAY_MS);
    });

    test("day 89: an alumni user can still read their published payslip", async () => {
      expect(await payslipsSeen(89)).toBe(1);
    });

    test("day 91: the window has closed and the payslip is no longer readable", async () => {
      expect(await payslipsSeen(91)).toBe(0);
    });
  },
);
