/**
 * Payroll lock scope (migration 0087). A leave cancellation is refused when ANY finalized or published
 * payroll run covers the date, whichever employee the payslips belong to. Before 0087 the lock needed a
 * payslip for the leave's employee in that run.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type { Sql } from "postgres";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** The fixture request as approved on 2026-09-01: attendance entry and one day used. */
async function approvedLeave(tx: Sql, f: Fixture, ownerId: string) {
  await tx`UPDATE public.leave_requests
    SET status = 'approved', visible_status = 'approved', employee_id = ${ownerId}
    WHERE id = ${f.leaveRequestId}`;
  await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state, leave_request_id)
    VALUES (${ownerId}, '2026-09-01', ${f.attendanceCodeId}, 'approved', ${f.leaveRequestId})`;
  await tx`INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days, used_days)
    VALUES (${ownerId}, 2026, ${f.attendanceCodeId}, 5, 1)
    ON CONFLICT (employee_id, code_id, year) DO UPDATE SET used_days = 1`;
}

/** A payroll run with the given status covering 2026-09-01, with an optional payslip for one employee. */
async function payrollRun(tx: Sql, status: string, payslipFor: string | null) {
  const [{ run_id }] = await tx`
    INSERT INTO public.payroll_runs (period_start, period_end, status)
    VALUES ('2026-09-01', '2026-09-30', ${status}) RETURNING id AS run_id`;
  if (payslipFor) {
    await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
      VALUES (${run_id}, ${payslipFor}, '2026-09-01', '2026-09-30')`;
  }
}

/** Ask for a cancellation as the signed-in employee. */
async function requestCancellation(
  tx: Sql,
  requestId: string,
): Promise<Record<string, unknown>> {
  const [row] = await tx`
    SELECT public.transition_request(${requestId}::uuid, 'request_cancellation', ${"Plans changed"}) AS r`;
  return typeof row.r === "string" ? JSON.parse(row.r) : row.r;
}

/**
 * Run a call that is expected to fail. An explicit SAVEPOINT keeps the outer transaction usable.
 * Returns the error message, or null when the call succeeded.
 */
async function refusalOf(
  tx: Sql,
  run: () => Promise<unknown>,
): Promise<string | null> {
  await tx.unsafe("SAVEPOINT lock_scope_check");
  try {
    await run();
    await tx.unsafe("RELEASE SAVEPOINT lock_scope_check");
    return null;
  } catch (err) {
    await tx.unsafe("ROLLBACK TO SAVEPOINT lock_scope_check");
    return (err as Error).message;
  }
}

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(tx: Sql, read: () => Promise<T>): Promise<T> {
  await tx`RESET ROLE`;
  try {
    return await read();
  } finally {
    await tx.unsafe(`SET LOCAL ROLE authenticated`);
  }
}

async function cancelOpen(tx: Sql, id: string): Promise<boolean> {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT cancellation_requested_at IS NOT NULL AS open FROM public.leave_requests WHERE id = ${id}`;
    return row.open as boolean;
  });
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: payroll lock scope (migration 0087)",
  () => {
    test("a cancellation is refused when a finalized run covers the date and pays another employee", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const error = await refusalOf(tx, () => requestCancellation(tx, id));
          return { error, open: await cancelOpen(tx, id) };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.employeeId);
            await payrollRun(tx, "finalized", f.teammateEmployeeId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.error).toMatch(/Payroll for 2026-09-01 is finalized/);
      expect(out.open).toBe(false);
    });

    test("a cancellation is refused when a finalized run covers the date even with no payslips", async () => {
      let id = "";
      const error = await asRole(
        "authenticated",
        (tx) => refusalOf(tx, () => requestCancellation(tx, id)),
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.employeeId);
            await payrollRun(tx, "finalized", null);
            id = f.leaveRequestId;
          },
        },
      );
      expect(error).toMatch(/Payroll for 2026-09-01 is finalized/);
    });

    test("a cancellation is allowed when no finalized run covers the date", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await requestCancellation(tx, id);
          return { r, open: await cancelOpen(tx, id) };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.employeeId);
            // A draft run covering the date does not lock it.
            await payrollRun(tx, "draft", f.teammateEmployeeId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.cancellation).toBe("requested");
      expect(out.open).toBe(true);
    });
  },
);
