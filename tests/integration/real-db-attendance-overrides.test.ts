/**
 * Migration 0154: public.apply_attendance_overrides does a whole attendance
 * override in one transaction, or nothing. Covers the day rules (unchanged
 * days are skipped, a half-day row gives back 0.5, a day already given back by
 * withdrawing its request is not given back twice, an approved regularization
 * gives nothing back), the refusals (missing
 * balance row, finalized payroll run), and who may run it.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const YEAR = 2026;
const suffix = () => Math.random().toString(36).slice(2, 8).toUpperCase();

class Rollback extends Error {}

/** The postgres.js transaction handle the helpers run SQL through. */
type Tx = postgres.TransactionSql;

type Seeded = {
  employeeId: string;
  leaveCodeId: string;
  presentCodeId: string;
  unbalancedCodeId: string;
};

/**
 * Run `fn` inside one transaction, then roll it back. `seed` runs as the
 * connection owner with triggers off; then the connection drops to `role`.
 */
async function inTx(
  role: "owner" | "service_role" | "authenticated",
  seed: (tx: Tx) => Promise<Seeded>,
  fn: (tx: Tx, s: Seeded) => Promise<void>,
): Promise<void> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
  try {
    await sql
      .begin(async (tx: Tx) => {
        await tx`SET LOCAL session_replication_role = replica`;
        const s = await seed(tx);
        await tx`SET LOCAL session_replication_role = origin`;
        if (role !== "owner") await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await fn(tx, s);
        throw new Rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
  } finally {
    await sql.end();
  }
}

/**
 * An employee with a leave balance (accrued 8, used 1) for YEAR, and three
 * codes: a leave code that needs approval, a present code, and a second
 * approval code with no balance row for the employee.
 */
async function seedFixture(tx: Tx): Promise<Seeded> {
  const [{ employee_id }] = await tx`
    INSERT INTO public.employees (name, email, active)
    VALUES ('Override Fixture', ${`ovr-${suffix()}@example.test`}, true)
    RETURNING id AS employee_id`;
  const [{ leave_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label, requires_approval)
    VALUES (${`L${suffix()}`}, 'Fixture leave', true)
    RETURNING id AS leave_id`;
  const [{ present_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label, requires_approval)
    VALUES (${`P${suffix()}`}, 'Fixture present', false)
    RETURNING id AS present_id`;
  const [{ unbalanced_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label, requires_approval)
    VALUES (${`U${suffix()}`}, 'Fixture unbalanced leave', true)
    RETURNING id AS unbalanced_id`;
  await tx`
    INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days, used_days)
    VALUES (${employee_id}, ${leave_id}, ${YEAR}, 8, 1)`;
  return {
    employeeId: employee_id,
    leaveCodeId: leave_id,
    presentCodeId: present_id,
    unbalancedCodeId: unbalanced_id,
  };
}

/** A leave request on the 10th, approved for the first half, with its own entry. */
async function seedHalfDayLeave(tx: Tx, s: Seeded): Promise<string> {
  const [{ request_id }] = await tx`
    INSERT INTO public.leave_requests
      (employee_id, date, code_id, status, visible_status, slot)
    VALUES (${s.employeeId}, '2026-11-10', ${s.leaveCodeId}, 'approved', 'approved', 'first_half')
    RETURNING id AS request_id`;
  await tx`
    INSERT INTO public.attendance_entries
      (employee_id, date, code_id, slot, leave_request_id, approval_state)
    VALUES (${s.employeeId}, '2026-11-10', ${s.leaveCodeId}, 'first_half', ${request_id}, 'approved')`;
  await tx`
    INSERT INTO public.attendance_entries
      (employee_id, date, code_id, slot, approval_state)
    VALUES (${s.employeeId}, '2026-11-10', ${s.presentCodeId}, 'second_half', 'approved')`;
  return request_id;
}

async function seedFullDayPresent(tx: Tx, s: Seeded, date: string) {
  await tx`
    INSERT INTO public.attendance_entries (employee_id, date, code_id, slot, approval_state)
    VALUES (${s.employeeId}, ${date}, ${s.presentCodeId}, 'full_day', 'approved')`;
}

type Cell = { employee_id: string; date: string; code_id: string | null };

/** Calls the function as the connection's current role, with a HR admin actor. */
async function applyOverrides(tx: Tx, cells: Cell[]) {
  const payload = cells.map((c) => ({ ...c, metadata: { reason: "fixture" } }));
  const [{ result }] = await tx`
    SELECT public.apply_attendance_overrides(
      gen_random_uuid(), ${cells[0]!.employee_id}::uuid, 'hr_admin'::public.app_role,
      'Superseded by attendance override', 'override_attendance_entry',
      ${tx.json(payload)}
    ) AS result`;
  return result as {
    changed: {
      employee_id: string;
      date: string;
      withdrawn_requests: number;
    }[];
    balances: { employee_id: string; code_id: string; year: number }[];
  };
}

async function usedDays(tx: Tx, s: Seeded): Promise<number> {
  const [row] = await tx`
    SELECT used_days FROM public.leave_balances
    WHERE employee_id = ${s.employeeId} AND code_id = ${s.leaveCodeId} AND year = ${YEAR}`;
  return Number(row.used_days);
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: apply_attendance_overrides (migration 0154)",
  () => {
    test("skips unchanged days, withdraws the request, and moves balances once", async () => {
      await inTx("service_role", seedFixture, async (tx, s) => {
        const requestId = await seedHalfDayLeave(tx, s);
        await seedFullDayPresent(tx, s, "2026-11-11");

        const result = await applyOverrides(tx, [
          {
            employee_id: s.employeeId,
            date: "2026-11-10",
            code_id: s.presentCodeId,
          },
          {
            employee_id: s.employeeId,
            date: "2026-11-11",
            code_id: s.presentCodeId,
          },
          { employee_id: s.employeeId, date: "2026-11-12", code_id: null },
          {
            employee_id: s.employeeId,
            date: "2026-11-13",
            code_id: s.leaveCodeId,
          },
        ]);

        expect(result.changed.map((c) => c.date)).toEqual([
          "2026-11-10",
          "2026-11-13",
        ]);
        expect(result.changed[0]!.withdrawn_requests).toBe(1);

        await tx.unsafe("RESET ROLE");
        const day10 = await tx`
            SELECT slot, code_id FROM public.attendance_entries
            WHERE employee_id = ${s.employeeId} AND date = '2026-11-10'`;
        expect(day10).toHaveLength(1);
        expect(day10[0]!.slot).toBe("full_day");
        expect(day10[0]!.code_id).toBe(s.presentCodeId);

        const [request] = await tx`
            SELECT status FROM public.leave_requests WHERE id = ${requestId}`;
        expect(request!.status).toBe("withdrawn");

        // 1 used, minus the half day given back (0.5), plus the new leave day (1).
        expect(await usedDays(tx, s)).toBe(1.5);

        const audits = await tx`
            SELECT entity_id FROM public.audit_logs
            WHERE action = 'override_attendance_entry'
              AND entity_id LIKE ${s.employeeId + ":%"}`;
        expect(audits).toHaveLength(2);
      });
    });

    test("overriding a pending leave day does not give back a day never deducted", async () => {
      await inTx("service_role", seedFixture, async (tx, s) => {
        // Pending CL: the row is 'applied' and the balance has not moved yet (used stays 1).
        const [{ request_id }] = await tx`
          INSERT INTO public.leave_requests
            (employee_id, date, code_id, status, visible_status, slot)
          VALUES (${s.employeeId}, '2026-11-18', ${s.leaveCodeId}, 'pending', 'applied', 'full_day')
          RETURNING id AS request_id`;
        await tx`
          INSERT INTO public.attendance_entries
            (employee_id, date, code_id, slot, leave_request_id, approval_state)
          VALUES (${s.employeeId}, '2026-11-18', ${s.leaveCodeId}, 'full_day', ${request_id}, 'applied')`;

        await applyOverrides(tx, [
          {
            employee_id: s.employeeId,
            date: "2026-11-18",
            code_id: s.presentCodeId,
          },
        ]);

        await tx.unsafe("RESET ROLE");
        expect(await usedDays(tx, s)).toBe(1);
        const [request] = await tx`
            SELECT status FROM public.leave_requests WHERE id = ${request_id}`;
        expect(request!.status).toBe("withdrawn");
      });
    });

    test("overriding an approved regularization gives back no leave day", async () => {
      await inTx("service_role", seedFixture, async (tx, s) => {
        // A regularization writes an approved entry on a leave-type code but never moves the balance.
        const [{ request_id }] = await tx`
          INSERT INTO public.leave_requests
            (employee_id, date, code_id, status, visible_status, slot, request_kind)
          VALUES (${s.employeeId}, '2026-11-14', ${s.leaveCodeId}, 'approved', 'approved', 'full_day', 'regularization')
          RETURNING id AS request_id`;
        await tx`
          INSERT INTO public.attendance_entries
            (employee_id, date, code_id, slot, leave_request_id, approval_state)
          VALUES (${s.employeeId}, '2026-11-14', ${s.leaveCodeId}, 'full_day', ${request_id}, 'approved')`;

        const result = await applyOverrides(tx, [
          {
            employee_id: s.employeeId,
            date: "2026-11-14",
            code_id: s.presentCodeId,
          },
        ]);

        expect(result.changed[0]!.withdrawn_requests).toBe(1);
        expect(await usedDays(tx, s)).toBe(1);
      });
    });

    test("a missing balance row refuses the whole batch", async () => {
      await inTx("service_role", seedFixture, async (tx, s) => {
        let message = "";
        await tx
          .savepoint(async (sp) => {
            await applyOverrides(sp, [
              {
                employee_id: s.employeeId,
                date: "2026-11-14",
                code_id: s.presentCodeId,
              },
              {
                employee_id: s.employeeId,
                date: "2026-11-15",
                code_id: s.unbalancedCodeId,
              },
            ]);
          })
          .catch((err: Error) => {
            message = err.message;
          });
        expect(message).toMatch(/leave balance row missing/);

        await tx.unsafe("RESET ROLE");
        const rows = await tx`
            SELECT 1 FROM public.attendance_entries
            WHERE employee_id = ${s.employeeId} AND date = '2026-11-14'`;
        expect(rows).toHaveLength(0);
      });
    });

    test("a finalized payroll run covering the date refuses the change", async () => {
      await inTx("service_role", seedFixture, async (tx, s) => {
        // A finalized run is set up as the owner with triggers off, like the seed rows.
        await tx.unsafe("RESET ROLE");
        await tx`SET LOCAL session_replication_role = replica`;
        await tx`
            INSERT INTO public.payroll_runs (period_start, period_end, status)
            VALUES ('2026-11-01', '2026-11-30', 'finalized')`;
        await tx`SET LOCAL session_replication_role = origin`;
        await tx.unsafe("SET LOCAL ROLE service_role");

        let message = "";
        await tx
          .savepoint(async (sp) => {
            await applyOverrides(sp, [
              {
                employee_id: s.employeeId,
                date: "2026-11-16",
                code_id: s.presentCodeId,
              },
            ]);
          })
          .catch((err: Error) => {
            message = err.message;
          });
        expect(message).toMatch(/finalized or published payroll period/);

        await tx.unsafe("RESET ROLE");
        const rows = await tx`
            SELECT 1 FROM public.attendance_entries
            WHERE employee_id = ${s.employeeId} AND date = '2026-11-16'`;
        expect(rows).toHaveLength(0);
      });
    });

    test("an authenticated user cannot execute the function", async () => {
      await inTx("authenticated", seedFixture, async (tx, s) => {
        let message = "";
        await tx
          .savepoint(async (sp) => {
            await applyOverrides(sp, [
              {
                employee_id: s.employeeId,
                date: "2026-11-17",
                code_id: s.presentCodeId,
              },
            ]);
          })
          .catch((err: Error) => {
            message = err.message;
          });
        expect(message).toMatch(/permission denied/i);
      });
    });
  },
);
