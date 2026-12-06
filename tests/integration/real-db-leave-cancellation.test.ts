/**
 * WP 4.2: an approved leave is cancelled through a cancellation request and an approver's decision
 * (spec 5.1, L3), never withdrawn by the employee alone. Migration 0083.
 *
 * Covers: a direct withdraw of an approved leave is refused; a cancellation request needs an approver;
 * an approved cancellation removes the attendance entry and restores the balance; a finalized payroll
 * run blocks the request and the approval; a pending request can still be withdrawn.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";
import type postgres from "postgres";

/** The transaction handle passed to the real-database helpers. */
type Tx = postgres.TransactionSql;

type Stage = [approverRole: string, timeoutDays: number | null];

const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();

/** Chain on a fresh attendance code. Run while seeding (connection owner, no SET ROLE). */
async function chainWith(tx: Tx, stages: Stage[]): Promise<string> {
  const [{ code_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label)
    VALUES (${`T${suffix()}`}, 'Test code') RETURNING id AS code_id`;
  const [{ chain_id }] = await tx`
    INSERT INTO public.approval_chains (code_id) VALUES (${code_id}) RETURNING id AS chain_id`;
  await tx`INSERT INTO public.approval_chain_stages ${tx(
    stages.map(([approver_role, timeout_days], i) => ({
      chain_id,
      stage_order: i + 1,
      approver_role,
      timeout_days,
    })),
  )}`;
  return chain_id;
}

async function attach(tx: Tx, requestId: string, chainId: string) {
  await tx`UPDATE public.leave_requests SET chain_id = ${chainId}, current_stage = 1 WHERE id = ${requestId}`;
}

/** The fixture request as approved: attendance entry on the date, one day used. */
async function approvedLeave(tx: Tx, f: Fixture, ownerId: string) {
  await tx`UPDATE public.leave_requests
    SET status = 'approved', visible_status = 'approved', employee_id = ${ownerId}
    WHERE id = ${f.leaveRequestId}`;
  await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state, leave_request_id)
    VALUES (${ownerId}, '2026-09-01', ${f.attendanceCodeId}, 'approved', ${f.leaveRequestId})`;
  await tx`INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days, used_days)
    VALUES (${ownerId}, 2026, ${f.attendanceCodeId}, 5, 1)
    ON CONFLICT (employee_id, code_id, year) DO UPDATE SET used_days = 1`;
}

/** A cancellation the owner has already filed. */
async function filedCancellation(tx: Tx, f: Fixture, ownerId: string) {
  await tx`UPDATE public.leave_requests
    SET cancellation_requested_at = now(), cancellation_requested_by = ${ownerId}
    WHERE id = ${f.leaveRequestId}`;
}

/** A finalized payroll run covering 2026-09-01, with a payslip for the employee. */
async function finalizedPayrollFor(tx: Tx, employeeId: string) {
  const [{ run_id }] = await tx`
    INSERT INTO public.payroll_runs (period_start, period_end, status)
    VALUES ('2026-09-01', '2026-09-30', 'finalized') RETURNING id AS run_id`;
  await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
    VALUES (${run_id}, ${employeeId}, '2026-09-01', '2026-09-30')`;
}

/** Call the function as the current role (authenticated). */
async function transition(
  tx: Tx,
  requestId: string,
  action: string,
  comment: string | null = null,
): Promise<Record<string, unknown>> {
  const [row] = await tx`
    SELECT public.transition_request(${requestId}::uuid, ${action}, ${comment}) AS r`;
  return typeof row.r === "string" ? JSON.parse(row.r) : row.r;
}

/** Run a call in a savepoint. Returns the error message, or null when it succeeded. */
async function refusedBy(tx: Tx, run: (sp: Tx) => Promise<unknown>) {
  return tx
    .savepoint(async (sp: Tx) => {
      await run(sp);
    })
    .then(
      () => null,
      (err: Error) => err.message,
    );
}

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(tx: Tx, read: () => Promise<T>): Promise<T> {
  await tx`RESET ROLE`;
  try {
    return await read();
  } finally {
    await tx.unsafe(`SET LOCAL ROLE authenticated`);
  }
}

async function requestState(tx: Tx, id: string) {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT status, visible_status, cancellation_requested_at IS NOT NULL AS cancel_open
      FROM public.leave_requests WHERE id = ${id}`;
    return row as {
      status: string;
      visible_status: string;
      cancel_open: boolean;
    };
  });
}

async function attendanceCount(tx: Tx, id: string) {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT count(*)::int AS n FROM public.attendance_entries WHERE leave_request_id = ${id}`;
    return row.n as number;
  });
}

async function balanceUsed(tx: Tx, employeeId: string, codeId: string) {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT used_days FROM public.leave_balances
      WHERE employee_id = ${employeeId} AND code_id = ${codeId} AND year = 2026`;
    return Number(row.used_days);
  });
}

async function eventActions(tx: Tx, id: string) {
  return asOwner(tx, async () => {
    const rows = await tx`
      SELECT action FROM public.leave_request_events WHERE request_id = ${id} ORDER BY created_at, id`;
    return rows.map((r) => r.action as string);
  });
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: leave cancellation (WP 4.2)",
  () => {
    test("the employee cannot withdraw an approved leave directly, and nothing changes", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const error = await refusedBy(tx, (sp) =>
            transition(sp, id, "withdraw"),
          );
          return {
            error,
            state: await requestState(tx, id),
            attendance: await attendanceCount(tx, id),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.employeeId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.error).toMatch(
        /needs a cancellation request|Only a pending request/,
      );
      expect(out.state.status).toBe("approved");
      expect(out.attendance).toBe(1);
    });

    test("the employee files a cancellation request, and the leave stays until an approver decides", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(
            tx,
            id,
            "request_cancellation",
            "Plans changed",
          );
          return {
            r,
            state: await requestState(tx, id),
            attendance: await attendanceCount(tx, id),
            events: await eventActions(tx, id),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.employeeId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["manager", null]]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("approved");
      expect(out.r.cancellation).toBe("requested");
      expect(out.state.status).toBe("approved");
      expect(out.state.cancel_open).toBe(true);
      expect(out.attendance).toBe(1);
      expect(out.events).toContain("cancellation_requested");
    });

    test("a cancellation request needs an approver: the requester cannot decide it", async () => {
      let id = "";
      await expect(
        asRole(
          "authenticated",
          (tx) => transition(tx, id, "approve_cancellation"),
          {
            persona: "employee",
            extraSeed: async (tx, f) => {
              await approvedLeave(tx, f, f.employeeId);
              await filedCancellation(tx, f, f.employeeId);
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, [["manager", null]]),
              );
              id = f.leaveRequestId;
            },
          },
        ),
      ).rejects.toThrow(/cannot approve or reject your own request/);
    });

    test("a colleague who is not an approver cannot cancel a teammate's leave", async () => {
      let id = "";
      await expect(
        asRole(
          "authenticated",
          (tx) => transition(tx, id, "approve_cancellation"),
          {
            persona: "employee",
            extraSeed: async (tx, f) => {
              await approvedLeave(tx, f, f.teammateEmployeeId);
              await filedCancellation(tx, f, f.teammateEmployeeId);
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, [["manager", null]]),
              );
              id = f.leaveRequestId;
            },
          },
        ),
      ).rejects.toThrow(/can't act on this step/);
    });

    test("an approved cancellation cancels the leave, removes the attendance entry and restores the balance", async () => {
      let id = "";
      let teammateId = "";
      let codeId = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(
            tx,
            id,
            "approve_cancellation",
            "Approved",
          );
          return {
            r,
            state: await requestState(tx, id),
            attendance: await attendanceCount(tx, id),
            used: await balanceUsed(tx, teammateId, codeId),
            events: await eventActions(tx, id),
          };
        },
        {
          persona: "manager",
          extraSeed: async (tx, f) => {
            teammateId = f.teammateEmployeeId;
            codeId = f.attendanceCodeId;
            await approvedLeave(tx, f, f.teammateEmployeeId);
            await filedCancellation(tx, f, f.teammateEmployeeId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["manager", null]]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("cancelled");
      expect(out.state.status).toBe("cancelled");
      expect(out.state.visible_status).toBe("cancelled");
      expect(out.attendance).toBe(0);
      expect(out.used).toBe(0);
      expect(out.events).toContain("cancellation_approved");
    });

    test("a rejected cancellation keeps the leave, and a reason is required", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const missing = await refusedBy(tx, (sp) =>
            transition(sp, id, "reject_cancellation", " "),
          );
          const r = await transition(
            tx,
            id,
            "reject_cancellation",
            "Team needs cover",
          );
          return {
            missing,
            r,
            state: await requestState(tx, id),
            attendance: await attendanceCount(tx, id),
          };
        },
        {
          persona: "manager",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.teammateEmployeeId);
            await filedCancellation(tx, f, f.teammateEmployeeId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["manager", null]]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.missing).toMatch(/A reason is required/);
      expect(out.r.status).toBe("approved");
      expect(out.r.cancellation).toBe("rejected");
      expect(out.state.status).toBe("approved");
      expect(out.state.cancel_open).toBe(false);
      expect(out.attendance).toBe(1);
    });

    test("a cancellation is refused when the date is in a finalized payroll run", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const error = await refusedBy(tx, (sp) =>
            transition(sp, id, "request_cancellation"),
          );
          return { error, state: await requestState(tx, id) };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.employeeId);
            await finalizedPayrollFor(tx, f.employeeId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.error).toMatch(/Payroll for 2026-09-01 is finalized/);
      expect(out.state.cancel_open).toBe(false);
      expect(out.state.status).toBe("approved");
    });

    test("an approval is refused once payroll for the date is finalized after the request was filed", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const error = await refusedBy(tx, (sp) =>
            transition(sp, id, "approve_cancellation"),
          );
          return {
            error,
            state: await requestState(tx, id),
            attendance: await attendanceCount(tx, id),
          };
        },
        {
          persona: "manager",
          extraSeed: async (tx, f) => {
            await approvedLeave(tx, f, f.teammateEmployeeId);
            await filedCancellation(tx, f, f.teammateEmployeeId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["manager", null]]),
            );
            await finalizedPayrollFor(tx, f.teammateEmployeeId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.error).toMatch(/Payroll for 2026-09-01 is finalized/);
      expect(out.state.status).toBe("approved");
      expect(out.attendance).toBe(1);
    });

    test("the employee can still withdraw a pending request without an approver", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(tx, id, "withdraw");
          return { r, state: await requestState(tx, id) };
        },
        {
          persona: "employee",
          extraSeed: async (_tx, f) => {
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("withdrawn");
      expect(out.state.status).toBe("withdrawn");
    });
  },
);
