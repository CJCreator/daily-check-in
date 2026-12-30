/**
 * Migrations 0152 and 0153: the annual leave rollover and the comp-off expiry, each as one
 * SQL function. These check the rules against a real Postgres, and that browser roles cannot
 * run either function.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();

class Rollback extends Error {}

/** The postgres.js transaction handle the helpers run SQL through. */
type Tx = postgres.TransactionSql;

/**
 * Run `fn` inside one transaction, then roll it back. `seed` runs as the
 * connection owner with triggers off, then the connection is switched to
 * `role` (or left as the owner) for the call under test.
 */
async function inTx<S>(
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

/** Returns the error text of a call that is expected to fail, after rolling back to a savepoint. */
async function failureOf(
  tx: Tx,
  savepoint: string,
  run: () => Promise<unknown>,
) {
  await tx.unsafe(`SAVEPOINT ${savepoint}`);
  let failure = "";
  try {
    await run();
  } catch (err: unknown) {
    failure = err instanceof Error ? err.message : String(err);
  }
  await tx.unsafe(`ROLLBACK TO SAVEPOINT ${savepoint}`);
  return failure;
}

async function codeIdOf(tx: Tx, shortCode: string): Promise<string> {
  const [row] =
    await tx`SELECT id FROM public.attendance_codes WHERE short_code = ${shortCode}`;
  if (!row) throw new Error(`${shortCode} is not in the migrated database`);
  return row.id as string;
}

// ---------------------------------------------------------------------------
// Rollover (migration 0153)
// ---------------------------------------------------------------------------

type RolloverFixture = {
  codeTeam: string;
  codeCcl: string;
  team: string;
  inTeam: string;
  noTeam: string;
  ccl: string;
  inactive: string;
  rehireLate: string;
  rehireEarly: string;
};

/** Every 2026 row closes at 7 (accrued 8, used 1). */
async function seedRollover(tx: Tx): Promise<RolloverFixture> {
  const [{ id: team }] =
    await tx`INSERT INTO public.teams (name) VALUES (${`Rollover ${suffix()}`}) RETURNING id`;
  const codeTeam = await tx`
    INSERT INTO public.attendance_codes (short_code, label, requires_approval)
    VALUES (${`R${suffix().slice(0, 5)}`}, 'Rollover fixture', true) RETURNING id`;
  const codeTeamId = codeTeam[0]!.id as string;
  const codeCcl = await codeIdOf(tx, "CCL");

  await tx`
    INSERT INTO public.leave_rules (code_id, team_id, monthly_allowance, max_carry_forward)
    VALUES (${codeTeamId}, null, 1, 3), (${codeTeamId}, ${team}, 1, 5)`;

  const people = {
    inTeam: { name: "In team", team, active: true, start: null, rehired: null },
    noTeam: {
      name: "No team",
      team: null,
      active: true,
      start: null,
      rehired: null,
    },
    ccl: {
      name: "Comp-off",
      team: null,
      active: true,
      start: null,
      rehired: null,
    },
    inactive: {
      name: "Left",
      team: null,
      active: false,
      start: null,
      rehired: null,
    },
    rehireLate: {
      name: "Rehired late",
      team: null,
      active: true,
      start: "2026-06-01",
      rehired: "2026-12-31T20:00:00Z",
    },
    rehireEarly: {
      name: "Rehired early",
      team: null,
      active: true,
      start: "2026-06-01",
      rehired: "2026-06-05T00:00:00Z",
    },
  } as const;
  const ids: Record<string, string> = {};
  for (const [key, p] of Object.entries(people)) {
    const [{ id }] = await tx`
      INSERT INTO public.employees (name, email, active, team_id, join_date, service_start_date, rehired_at)
      VALUES (${p.name}, ${`roll-${key}-${suffix()}@example.test`}, ${p.active}, ${p.team},
              '2020-01-01'::date, ${p.start}::date, ${p.rehired}::timestamptz)
      RETURNING id`;
    ids[key] = id as string;
  }

  for (const [employee, code] of [
    [ids.inTeam, codeTeamId],
    [ids.noTeam, codeTeamId],
    [ids.ccl, codeCcl],
    [ids.inactive, codeTeamId],
    [ids.rehireLate, codeTeamId],
    [ids.rehireEarly, codeTeamId],
  ] as const) {
    await tx`
      INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days, used_days)
      VALUES (${employee}, ${code}, 2026, 8, 1)`;
  }

  return {
    codeTeam: codeTeamId,
    codeCcl,
    team: team as string,
    inTeam: ids.inTeam!,
    noTeam: ids.noTeam!,
    ccl: ids.ccl!,
    inactive: ids.inactive!,
    rehireLate: ids.rehireLate!,
    rehireEarly: ids.rehireEarly!,
  };
}

/** The carried-forward days of a 2027 row, or null when there is no row. */
async function carryInto2027(
  tx: Tx,
  employee: string,
  code: string,
): Promise<number | null> {
  const rows = await tx`
    SELECT carried_forward_days FROM public.leave_balances
    WHERE employee_id = ${employee} AND code_id = ${code} AND year = 2027`;
  return rows.length === 0 ? null : Number(rows[0]!.carried_forward_days);
}

async function rollover(tx: Tx, from: number, to: number): Promise<number> {
  const [{ n }] =
    await tx`SELECT public.rollover_leave_balances(${from}::int, ${to}::int) AS n`;
  return Number(n);
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: rollover_leave_balances (0153)",
  () => {
    test("carries the closing balance up to the right cap for each person", async () => {
      await inTx("service_role", seedRollover, async (tx, f) => {
        const created = await rollover(tx, 2026, 2027);
        expect(created).toBeGreaterThanOrEqual(5);

        expect(await carryInto2027(tx, f.inTeam, f.codeTeam)).toBe(5); // team rule 5
        expect(await carryInto2027(tx, f.noTeam, f.codeTeam)).toBe(3); // org rule 3
        expect(await carryInto2027(tx, f.ccl, f.codeCcl)).toBe(0); // comp-off target: 0
        expect(await carryInto2027(tx, f.inactive, f.codeTeam)).toBeNull(); // inactive
      });
    });

    test("the service-start floor: a rehire recorded in a later year carries nothing, one recorded in the start year carries the cap", async () => {
      await inTx("service_role", seedRollover, async (tx, f) => {
        await rollover(tx, 2026, 2027);
        expect(await carryInto2027(tx, f.rehireLate, f.codeTeam)).toBe(0);
        expect(await carryInto2027(tx, f.rehireEarly, f.codeTeam)).toBe(3);
      });
    });

    test("a second call creates nothing and does not change a row", async () => {
      await inTx("service_role", seedRollover, async (tx, f) => {
        await rollover(tx, 2026, 2027);
        await tx`UPDATE public.leave_balances SET accrued_days = 4
                 WHERE employee_id = ${f.noTeam} AND code_id = ${f.codeTeam} AND year = 2027`;
        expect(await rollover(tx, 2026, 2027)).toBe(0);
        expect(await carryInto2027(tx, f.noTeam, f.codeTeam)).toBe(3);
      });
    });

    test("refuses years that are not consecutive", async () => {
      await inTx("service_role", seedRollover, async (tx) => {
        const failure = await failureOf(tx, "bad_years", () =>
          rollover(tx, 2026, 2028),
        );
        expect(failure).toMatch(/consecutive years/);
      });
    });

    test("browser roles cannot execute rollover_leave_balances", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        await inTx(role, seedRollover, async (tx) => {
          const failure = await failureOf(tx, "role_rollover", () =>
            rollover(tx, 2026, 2027),
          );
          expect(failure).toMatch(/permission denied/);
        });
      }
    });
  },
);

// ---------------------------------------------------------------------------
// Comp-off expiry (migration 0152)
// ---------------------------------------------------------------------------

/**
 * One employee with accrued 8 and used 1.5 for 2026, five comp-off credits: approved 3, 10 and
 * 17 January (expiry 3, 10, 17 April), pending 24 January, approved 5 December (expiry March 2027).
 */
async function seedExpiry(tx: Tx): Promise<{ employee: string; code: string }> {
  const [{ id: employee }] = await tx`
    INSERT INTO public.employees (name, email, active)
    VALUES ('Expiry fixture', ${`exp-${suffix()}@example.test`}, true) RETURNING id`;
  const code = await codeIdOf(tx, "CCL");
  await tx`
    INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days, used_days)
    VALUES (${employee}, ${code}, 2026, 8, 1.5)`;
  await tx`
    INSERT INTO public.comp_off_credits (employee_id, date, code_id, status, worked_minutes, expires_on)
    VALUES (${employee}, '2026-01-03', ${code}, 'approved', 480, '2026-04-03'),
           (${employee}, '2026-01-10', ${code}, 'approved', 480, '2026-04-10'),
           (${employee}, '2026-01-17', ${code}, 'approved', 480, '2026-04-17'),
           (${employee}, '2026-01-24', ${code}, 'pending', 480, '2026-04-24'),
           (${employee}, '2026-12-05', ${code}, 'approved', 480, '2027-03-05')`;
  return { employee: employee as string, code };
}

async function expire(
  tx: Tx,
  today: string,
): Promise<{ expiredCount: number; decrementedDays: number }> {
  const [{ result }] =
    await tx`SELECT public.expire_stale_comp_off_credits(${today}::date) AS result`;
  const r = result as { expiredCount: number; decrementedDays: number };
  return {
    expiredCount: Number(r.expiredCount),
    decrementedDays: Number(r.decrementedDays),
  };
}

async function creditStatuses(
  tx: Tx,
  employee: string,
): Promise<Record<string, string>> {
  const rows =
    await tx`SELECT date::text AS date, status FROM public.comp_off_credits WHERE employee_id = ${employee}`;
  return Object.fromEntries(
    rows.map((r) => [r.date as string, r.status as string]),
  );
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: expire_stale_comp_off_credits (0152)",
  () => {
    test("expires only the lapsed unused part, and takes it off the balance once", async () => {
      await inTx("service_role", seedExpiry, async (tx, s) => {
        expect(await expire(tx, "2026-06-01")).toEqual({
          expiredCount: 3,
          decrementedDays: 1.5,
        });

        const [{ accrued }] = await tx`
        SELECT accrued_days AS accrued FROM public.leave_balances
        WHERE employee_id = ${s.employee} AND code_id = ${s.code} AND year = 2026`;
        expect(Number(accrued)).toBe(6.5);

        const statuses = await creditStatuses(tx, s.employee);
        expect(statuses["2026-01-03"]).toBe("approved"); // fully used
        expect(statuses["2026-12-05"]).toBe("approved"); // not yet lapsed
        expect(statuses["2026-01-24"]).toBe("expired"); // pending past its date

        expect(await expire(tx, "2026-06-01")).toEqual({
          expiredCount: 0,
          decrementedDays: 0,
        });
      });
    });

    test("browser roles cannot execute expire_stale_comp_off_credits", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        await inTx(role, seedExpiry, async (tx) => {
          const failure = await failureOf(tx, "role_expire", () =>
            expire(tx, "2026-06-01"),
          );
          expect(failure).toMatch(/permission denied/);
        });
      }
    });
  },
);
