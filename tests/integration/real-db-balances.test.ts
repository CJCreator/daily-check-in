/**
 * WP 4.7 (migration 0080): atomic leave accrual and comp-off approval.
 *
 * Covers L9: the accrual claim and the balance update are one SQL call, so a
 * failure rolls back the claim and the month can be retried. Also checks the
 * annual-quota cap, the comp-off approval step (pending to approved, one
 * approval only, no approval after expiry), and that browser roles cannot
 * execute either function.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const YEAR = 2026;
const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();

class Rollback extends Error {}

/** The postgres.js transaction handle the helpers run SQL through. */
type Tx = postgres.TransactionSql;

type Seeded = { employeeId: string; codeId: string };

/**
 * Run `fn` inside one transaction, then roll it back. `seed` runs as the
 * connection owner with triggers off, then the connection is switched to
 * `role` (or left as the owner) for the call under test.
 */
async function inTx<S extends Seeded = Seeded>(
  role: "owner" | "service_role" | "authenticated" | "anon",
  seed: (tx: Tx) => Promise<S>,
  fn: (tx: Tx, s: S) => Promise<void>,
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

/** An employee, a leave code, a balance row for YEAR, and an approver id. */
async function seedBalance(tx: Tx, accrued: number): Promise<Seeded> {
  const [{ employee_id }] = await tx`
    INSERT INTO public.employees (name, email, active)
    VALUES ('Balance Fixture', ${`bal-${suffix()}@example.test`}, true)
    RETURNING id AS employee_id`;
  const [{ code_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label)
    VALUES (${`T${suffix().slice(0, 5)}`}, 'Fixture leave')
    RETURNING id AS code_id`;
  await tx`
    INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days)
    VALUES (${employee_id}, ${code_id}, ${YEAR}, ${accrued})`;
  return { employeeId: employee_id, codeId: code_id };
}

async function balanceOf(tx: Tx, s: Seeded): Promise<number> {
  const [row] = await tx`
    SELECT accrued_days FROM public.leave_balances
    WHERE employee_id = ${s.employeeId} AND code_id = ${s.codeId} AND year = ${YEAR}`;
  return Number(row.accrued_days);
}

async function accrue(
  tx: Tx,
  s: Seeded,
  month: number,
  amount: number,
  quota: number | null,
): Promise<boolean> {
  const [row] = await tx`
    SELECT public.accrue_leave_slot(
      ${s.employeeId}::uuid, ${s.codeId}::uuid, ${YEAR}::int, ${month}::int,
      ${amount}::numeric, ${quota}::numeric) AS credited`;
  return row.credited === true;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: accrue_leave_slot (L9)",
  () => {
    test("credits a month once, and a repeat call for the same month is a no-op", async () => {
      await inTx(
        "service_role",
        (tx) => seedBalance(tx, 0),
        async (tx, s) => {
          expect(await accrue(tx, s, 6, 1, null)).toBe(true);
          expect(await accrue(tx, s, 6, 1, null)).toBe(false);
          expect(await balanceOf(tx, s)).toBe(1);
          expect(await accrue(tx, s, 7, 1, null)).toBe(true);
          expect(await balanceOf(tx, s)).toBe(2);
        },
      );
    });

    test("caps accrued days at the annual quota", async () => {
      await inTx(
        "service_role",
        (tx) => seedBalance(tx, 7),
        async (tx, s) => {
          expect(await accrue(tx, s, 6, 5, 8)).toBe(true);
          expect(await balanceOf(tx, s)).toBe(8);
        },
      );
    });

    test("a failed balance update rolls back the claim, so the month can be retried", async () => {
      // No balance row for this employee and code: the balance update finds nothing and
      // the function raises. The claim must roll back with it.
      await inTx(
        "service_role",
        async (tx) => {
          const s = await seedBalance(tx, 0);
          await tx`DELETE FROM public.leave_balances WHERE employee_id = ${s.employeeId}`;
          return s;
        },
        async (tx, s) => {
          // Explicit savepoint: the wrapper form never settled here (the client waited on
          // a reply that never came), so the failing call is run between SAVEPOINT and
          // ROLLBACK TO SAVEPOINT by hand.
          await tx.unsafe("SAVEPOINT claim_attempt");
          let failure = "";
          try {
            await accrue(tx, s, 6, 1, null);
          } catch (err: unknown) {
            failure = err instanceof Error ? err.message : String(err);
          }
          await tx.unsafe("ROLLBACK TO SAVEPOINT claim_attempt");
          expect(failure).toMatch(/leave balance row missing/);

          const [{ n }] = await tx`
          SELECT count(*)::int AS n FROM public.leave_accrual_log
          WHERE employee_id = ${s.employeeId} AND code_id = ${s.codeId}
            AND year = ${YEAR} AND month = 6`;
          expect(n).toBe(0);
        },
      );
    });

    test("browser roles cannot execute accrue_leave_slot", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        await inTx(
          role,
          (tx) => seedBalance(tx, 0),
          async (tx, s) => {
            await tx.unsafe("SAVEPOINT role_attempt");
            let failure = "";
            try {
              await accrue(tx, s, 6, 1, null);
            } catch (err: unknown) {
              failure = err instanceof Error ? err.message : String(err);
            }
            await tx.unsafe("ROLLBACK TO SAVEPOINT role_attempt");
            expect(failure).toMatch(/permission denied/);
          },
        );
      }
    });
  },
);

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: approve_comp_off_credit (WP 4.7)",
  () => {
    async function seedCredit(
      tx: Tx,
      opts: { status?: string; expiresOn: string },
    ): Promise<Seeded & { creditId: string }> {
      const s = await seedBalance(tx, 0);
      const [{ credit_id }] = await tx`
      INSERT INTO public.comp_off_credits
        (employee_id, date, code_id, status, worked_minutes, expires_on)
      VALUES (${s.employeeId}, ${`${YEAR}-01-25`}, ${s.codeId},
              ${opts.status ?? "pending"}, 480, ${opts.expiresOn}::date)
      RETURNING id AS credit_id`;
      return { ...s, creditId: credit_id };
    }

    test("approving a pending credit records the approver and adds one day", async () => {
      await inTx(
        "service_role",
        (tx) => seedCredit(tx, { expiresOn: "2099-01-01" }),
        async (tx, s) => {
          const approverId = "00000000-0000-0000-0000-0000000000a1";
          const [{ ok }] = await tx`
          SELECT public.approve_comp_off_credit(${s.creditId}::uuid, ${approverId}::uuid) AS ok`;
          expect(ok).toBe(true);

          const [credit] = await tx`
          SELECT status, approved_by FROM public.comp_off_credits WHERE id = ${s.creditId}`;
          expect(credit.status).toBe("approved");
          expect(credit.approved_by).toBe(approverId);
          expect(await balanceOf(tx, s)).toBe(1);
        },
      );
    });

    test("a credit can be approved only once", async () => {
      await inTx(
        "service_role",
        (tx) => seedCredit(tx, { expiresOn: "2099-01-01" }),
        async (tx, s) => {
          const approverId = "00000000-0000-0000-0000-0000000000a1";
          await tx`SELECT public.approve_comp_off_credit(${s.creditId}::uuid, ${approverId}::uuid)`;
          await tx.unsafe("SAVEPOINT already_approved");
          let failure = "";
          try {
            await tx`SELECT public.approve_comp_off_credit(${s.creditId}::uuid, ${approverId}::uuid)`;
          } catch (err: unknown) {
            failure = err instanceof Error ? err.message : String(err);
          }
          await tx.unsafe("ROLLBACK TO SAVEPOINT already_approved");
          expect(failure).toMatch(/Only a pending comp-off credit/);
          expect(await balanceOf(tx, s)).toBe(1);
        },
      );
    });

    test("an expired credit cannot be approved and adds nothing", async () => {
      await inTx(
        "service_role",
        (tx) => seedCredit(tx, { expiresOn: "2000-01-01" }),
        async (tx, s) => {
          const approverId = "00000000-0000-0000-0000-0000000000a1";
          await tx.unsafe("SAVEPOINT expired_credit");
          let failure = "";
          try {
            await tx`SELECT public.approve_comp_off_credit(${s.creditId}::uuid, ${approverId}::uuid)`;
          } catch (err: unknown) {
            failure = err instanceof Error ? err.message : String(err);
          }
          await tx.unsafe("ROLLBACK TO SAVEPOINT expired_credit");
          expect(failure).toMatch(/expired/);
          expect(await balanceOf(tx, s)).toBe(0);
        },
      );
    });

    test("browser roles cannot execute approve_comp_off_credit", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        await inTx(
          role,
          (tx) => seedCredit(tx, { expiresOn: "2099-01-01" }),
          async (tx, s) => {
            await tx.unsafe("SAVEPOINT role_approve");
            let failure = "";
            try {
              await tx`SELECT public.approve_comp_off_credit(${s.creditId}::uuid, ${"00000000-0000-0000-0000-0000000000a1"}::uuid)`;
            } catch (err: unknown) {
              failure = err instanceof Error ? err.message : String(err);
            }
            await tx.unsafe("ROLLBACK TO SAVEPOINT role_approve");
            expect(failure).toMatch(/permission denied/);
          },
        );
      }
    });
  },
);
