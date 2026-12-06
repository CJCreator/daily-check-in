/**
 * WP 4.3: an unmarked past day is corrected by a regularization request. The employee asks, an
 * approver decides (spec 5.2, 6). Migration 0086.
 *
 * Covers: filing for a past day in the window; future, today and older-than-30-day dates refused;
 * a leave code refused; a payroll-locked date refused; an already-marked day refused; filing for a
 * colleague refused; the approver's approval writes the attendance entry and moves no leave balance;
 * the requester cannot approve their own request; a rejection removes nothing that was not already
 * there; an approved correction cannot be cancelled.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** The postgres.js transaction handle that asRole passes to each callback. */
type Tx = postgres.TransactionSql;

const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();

/** A calendar date offset from today in IST (YYYY-MM-DD), as the server computes "today". */
function istDate(offsetDays: number): string {
  const ms = Date.now() + 5.5 * 3_600_000 + offsetDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

const TODAY = istDate(0);
const PAST = istDate(-3);
const OTHER = istDate(-5);
const FUTURE = istDate(2);
const OLD = istDate(-45);

/** A fresh non-leave code (paid_working by default) with an approval route: one manager stage. */
async function paidCodeWithChain(
  tx: Tx,
): Promise<{ codeId: string; chainId: string }> {
  const [{ code_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label)
    VALUES (${`G${suffix()}`}, 'Regularization test') RETURNING id AS code_id`;
  const [{ chain_id }] = await tx`
    INSERT INTO public.approval_chains (code_id) VALUES (${code_id}) RETURNING id AS chain_id`;
  await tx`INSERT INTO public.approval_chain_stages (chain_id, stage_order, approver_role, timeout_days)
    VALUES (${chain_id}, 1, 'manager', NULL)`;
  return { codeId: code_id, chainId: chain_id };
}

/** A finalized payroll run covering the month of `date`, with a payslip for the employee. */
async function finalizedPayrollCovering(
  tx: Tx,
  employeeId: string,
  date: string,
) {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const start = `${date.slice(0, 7)}-01`;
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const [{ run_id }] = await tx`
    INSERT INTO public.payroll_runs (period_start, period_end, status)
    VALUES (${start}, ${end}, 'finalized') RETURNING id AS run_id`;
  await tx`INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
    VALUES (${run_id}, ${employeeId}, ${start}, ${end})`;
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

/** A manager of the team, with a signed-in account, created inside the transaction. */
async function addManager(
  tx: Tx,
  teamId: string,
): Promise<{ userId: string; employeeId: string }> {
  return asOwner(tx, async () => {
    await tx`SET LOCAL session_replication_role = replica`;
    const [{ user_id }] = await tx`
      INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${`mgr-${suffix()}@example.test`})
      RETURNING id AS user_id`;
    const [{ employee_id }] = await tx`
      INSERT INTO public.employees (user_id, name, email, team_id)
      VALUES (${user_id}, 'Fixture Manager', ${`mgr-emp-${suffix()}@example.test`}, ${teamId})
      RETURNING id AS employee_id`;
    await tx`INSERT INTO public.manager_teams (manager_employee_id, team_id) VALUES (${employee_id}, ${teamId})`;
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${user_id}, 'manager')`;
    await tx`SET LOCAL session_replication_role = origin`;
    return { userId: user_id as string, employeeId: employee_id as string };
  });
}

/** Switch the signed-in identity for the rest of this transaction. The role stays authenticated. */
async function becomeUser(tx: Tx, userId: string) {
  await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2" })}, true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', ${userId}, true)`;
}

/** File a correction as the current user. Returns the new request id. */
async function fileRegularization(
  tx: Tx,
  employeeId: string,
  date: string,
  codeId: string,
  reason: string,
): Promise<string> {
  const [row] = await tx`
    SELECT public.request_regularization(${employeeId}::uuid, ${date}::date, ${codeId}::uuid, ${reason}) AS id`;
  return String(row.id);
}

/** Call a function in a savepoint. Returns the error message, or null when it succeeded. */
let savepointCounter = 0;
async function refused(
  tx: Tx,
  run: () => Promise<unknown>,
): Promise<string | null> {
  const name = `sp_regularization_${++savepointCounter}`;
  await tx.unsafe(`SAVEPOINT ${name}`);
  try {
    await run();
    await tx.unsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    return null;
  } catch (err) {
    await tx.unsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    return (err as Error).message;
  }
}

/** Call transition_request as the current user. */
async function transition(
  tx: Tx,
  requestId: string,
  action: string,
  comment: string | null = null,
) {
  const [row] = await tx`
    SELECT public.transition_request(${requestId}::uuid, ${action}, ${comment}) AS r`;
  return typeof row.r === "string" ? JSON.parse(row.r) : row.r;
}

async function requestRow(tx: Tx, id: string) {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT request_kind, status, chain_id, code_id, date::text AS date, note
      FROM public.leave_requests WHERE id = ${id}`;
    return row as {
      request_kind: string;
      status: string;
      chain_id: string | null;
      code_id: string;
      date: string;
      note: string | null;
    };
  });
}

type AttendanceRow = {
  date: string;
  code_id: string;
  approval_state: string;
  leave_request_id: string | null;
};

async function attendanceRows(
  tx: Tx,
  employeeId: string,
): Promise<AttendanceRow[]> {
  return asOwner(tx, async () => {
    const rows = await tx`
      SELECT date::text AS date, code_id, approval_state, leave_request_id
      FROM public.attendance_entries WHERE employee_id = ${employeeId} ORDER BY date, id`;
    return rows.map((r) => ({
      date: r.date as string,
      code_id: r.code_id as string,
      approval_state: r.approval_state as string,
      leave_request_id: (r.leave_request_id as string | null) ?? null,
    }));
  });
}

async function balanceTotals(tx: Tx, employeeId: string) {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT count(*)::int AS n, COALESCE(sum(used_days), 0)::float AS used
      FROM public.leave_balances WHERE employee_id = ${employeeId}`;
    return { n: Number(row.n), used: Number(row.used) };
  });
}

async function regularizationCount(tx: Tx, employeeId: string) {
  return asOwner(tx, async () => {
    const [row] = await tx`
      SELECT count(*)::int AS n FROM public.leave_requests
      WHERE employee_id = ${employeeId} AND request_kind = 'regularization'`;
    return Number(row.n);
  });
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: attendance regularization (WP 4.3)",
  () => {
    test("an employee files for a past day inside the window; the day stays unmarked until approved", async () => {
      let codeId = "";
      let chainId = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const id = await fileRegularization(
            tx,
            f.employeeId,
            PAST,
            codeId,
            "Forgot to mark",
          );
          return {
            id,
            row: await requestRow(tx, id),
            attendance: await attendanceRows(tx, f.employeeId),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx) => {
            const seeded = await paidCodeWithChain(tx);
            codeId = seeded.codeId;
            chainId = seeded.chainId;
          },
        },
      );
      expect(out.row.request_kind).toBe("regularization");
      expect(out.row.status).toBe("pending");
      expect(out.row.date).toBe(PAST);
      expect(out.row.code_id).toBe(codeId);
      expect(out.row.chain_id).toBe(chainId);
      expect(out.row.note).toBe("Forgot to mark");
      // Filing writes no attendance entry: the day is unmarked until the approver decides.
      expect(out.attendance.filter((a) => a.date === PAST)).toHaveLength(0);
    });

    test("a future date, today and a date older than 30 days are refused, and nothing is filed", async () => {
      let codeId = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const future = await refused(tx, () =>
            fileRegularization(tx, f.employeeId, FUTURE, codeId, "Reason"),
          );
          const today = await refused(tx, () =>
            fileRegularization(tx, f.employeeId, TODAY, codeId, "Reason"),
          );
          const old = await refused(tx, () =>
            fileRegularization(tx, f.employeeId, OLD, codeId, "Reason"),
          );
          return {
            future,
            today,
            old,
            count: await regularizationCount(tx, f.employeeId),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
          },
        },
      );
      expect(out.future).toMatch(/last 30 days/);
      expect(out.today).toMatch(/last 30 days/);
      expect(out.old).toMatch(/last 30 days/);
      expect(out.count).toBe(0);
    });

    test("a leave code is refused: leave goes through the leave flow", async () => {
      const error = await asRole(
        "authenticated",
        (tx, f) =>
          refused(tx, () =>
            fileRegularization(
              tx,
              f.employeeId,
              PAST,
              f.attendanceCodeId,
              "Reason",
            ),
          ),
        { persona: "employee" },
      );
      expect(error).toMatch(/leave flow/);
    });

    test("a payroll-locked date is refused", async () => {
      let codeId = "";
      const error = await asRole(
        "authenticated",
        (tx, f) =>
          refused(tx, () =>
            fileRegularization(tx, f.employeeId, PAST, codeId, "Reason"),
          ),
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
            await finalizedPayrollCovering(tx, f.employeeId, PAST);
          },
        },
      );
      expect(error).toMatch(/finalized/);
    });

    test("a day that is already marked is refused", async () => {
      let codeId = "";
      const error = await asRole(
        "authenticated",
        (tx, f) =>
          refused(tx, () =>
            fileRegularization(tx, f.employeeId, PAST, codeId, "Reason"),
          ),
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
            await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state)
            VALUES (${f.employeeId}, ${PAST}, ${f.attendanceCodeId}, 'approved')`;
          },
        },
      );
      expect(error).toMatch(/already marked/);
    });

    test("an employee cannot file a correction for a colleague", async () => {
      let codeId = "";
      const error = await asRole(
        "authenticated",
        (tx, f) =>
          refused(tx, () =>
            fileRegularization(
              tx,
              f.colleagueEmployeeId,
              PAST,
              codeId,
              "Reason",
            ),
          ),
        {
          persona: "employee",
          extraSeed: async (tx) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
          },
        },
      );
      expect(error).toMatch(/only request a correction for yourself/);
    });

    test("the approver's approval writes the attendance entry with the code and moves no leave balance", async () => {
      let codeId = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const before = await balanceTotals(tx, f.employeeId);
          const id = await fileRegularization(
            tx,
            f.employeeId,
            PAST,
            codeId,
            "Forgot to mark",
          );
          const manager = await addManager(tx, f.teamId);
          await becomeUser(tx, manager.userId);
          const r = await transition(tx, id, "approve", "Confirmed");
          return {
            r,
            row: await requestRow(tx, id),
            attendance: await attendanceRows(tx, f.employeeId),
            before,
            after: await balanceTotals(tx, f.employeeId),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
          },
        },
      );
      expect(out.r.status).toBe("approved");
      expect(out.row.status).toBe("approved");
      const entry = out.attendance.find((a) => a.date === PAST);
      expect(entry?.code_id).toBe(codeId);
      expect(entry?.approval_state).toBe("approved");
      expect(entry?.leave_request_id).not.toBeNull();
      expect(out.after).toEqual(out.before);
    });

    test("the requester cannot approve their own correction", async () => {
      let codeId = "";
      const error = await asRole(
        "authenticated",
        async (tx, f) => {
          const id = await fileRegularization(
            tx,
            f.employeeId,
            PAST,
            codeId,
            "Forgot to mark",
          );
          return refused(tx, () => transition(tx, id, "approve"));
        },
        {
          persona: "employee",
          extraSeed: async (tx) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
          },
        },
      );
      expect(error).toMatch(/cannot approve or reject your own request/);
    });

    test("a rejection removes nothing that was not already there", async () => {
      let codeId = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const before = await attendanceRows(tx, f.employeeId);
          const id = await fileRegularization(
            tx,
            f.employeeId,
            PAST,
            codeId,
            "Forgot to mark",
          );
          const afterFiling = await attendanceRows(tx, f.employeeId);
          const manager = await addManager(tx, f.teamId);
          await becomeUser(tx, manager.userId);
          const r = await transition(tx, id, "reject", "No record");
          return {
            r,
            before,
            afterFiling,
            afterReject: await attendanceRows(tx, f.employeeId),
            row: await requestRow(tx, id),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
            await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state)
            VALUES (${f.employeeId}, ${OTHER}, ${f.attendanceCodeId}, 'approved')`;
          },
        },
      );
      expect(out.r.status).toBe("rejected");
      expect(out.row.status).toBe("rejected");
      expect(out.afterFiling).toEqual(out.before);
      expect(out.afterReject).toEqual(out.before);
      expect(
        out.afterReject.some(
          (a) => a.date === OTHER && a.approval_state === "approved",
        ),
      ).toBe(true);
    });

    test("an approved correction cannot be cancelled", async () => {
      let codeId = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const id = await fileRegularization(
            tx,
            f.employeeId,
            PAST,
            codeId,
            "Forgot to mark",
          );
          const manager = await addManager(tx, f.teamId);
          await becomeUser(tx, manager.userId);
          await transition(tx, id, "approve");
          await becomeUser(tx, f.userId);
          const error = await refused(tx, () =>
            transition(tx, id, "request_cancellation", "Changed"),
          );
          return { error, row: await requestRow(tx, id) };
        },
        {
          persona: "employee",
          extraSeed: async (tx) => {
            codeId = (await paidCodeWithChain(tx)).codeId;
          },
        },
      );
      expect(out.error).toMatch(/can't be cancelled/);
      expect(out.row.status).toBe("approved");
    });
  },
);
