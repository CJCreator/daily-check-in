/**
 * Issues 27, 28, 31 and 32: the nightly leave credit and the year-end carry, run
 * night after night on a real Postgres through the real app code. Every case rolls back.
 */
import * as bunTest from "bun:test";
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { testDbUrl } from "../fixtures/real-db";
import {
  accrueMonthlyLeaveBalances,
  adjustLeaveBalance,
  resetLeaveBalancesForRehire,
  rolloverAnnualBalances,
} from "@/lib/leave-balance.server";
import { skipWithoutDb } from "./skip-guard";

// The local bun:test declarations omit setSystemTime, which Bun exports at runtime.
const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tx = postgres.TransactionSql;
type Db = Parameters<typeof accrueMonthlyLeaveBalances>[0];
class Rollback extends Error {}

function lit(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") return `${lit(JSON.stringify(v))}::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

/** Enough of supabase-js for the leave jobs, run as SQL on one transaction. */
function adapter(tx: Tx): Db {
  // Rows come back as JSON, as PostgREST sends them: dates as text, numerics as numbers.
  const attempt = async (sql: string, asJson = true) => {
    try {
      const rows = await tx.savepoint((sp) =>
        sp.unsafe(
          asJson ? `WITH t AS (${sql}) SELECT row_to_json(t) AS j FROM t` : sql,
        ),
      );
      return {
        rows: Array.from(rows as Iterable<any>, (r) => (asJson ? r.j : r)),
        error: null,
      };
    } catch (err) {
      const e = err as { code?: string; message: string };
      // PostgREST's answer for a function that is not there.
      if (e.code === "42883") {
        return {
          rows: [],
          error: {
            code: "PGRST202",
            message: `Could not find the function: ${e.message}`,
          },
        };
      }
      return { rows: [], error: { code: e.code, message: e.message } };
    }
  };
  const from = (table: string) => {
    let op = "select";
    let cols = "*";
    let returning = false;
    let conflict = "";
    let values: any[] = [];
    let one = false;
    let tail = "";
    const where: string[] = [];
    const run = async () => {
      const filter = where.length ? ` WHERE ${where.join(" AND ")}` : "";
      const back = returning ? ` RETURNING ${cols}` : "";
      let sql = `SELECT ${cols} FROM public.${table}${filter}${tail}`;
      if (op === "update") {
        sql = `UPDATE public.${table} SET ${Object.entries(values[0])
          .map(([k, v]) => `${k} = ${lit(v)}`)
          .join(", ")}${filter}${back}`;
      } else if (op === "delete") {
        sql = `DELETE FROM public.${table}${filter}`;
      } else if (op === "insert") {
        const keys = Object.keys(values[0]);
        sql = `INSERT INTO public.${table} (${keys.join(", ")}) VALUES ${values
          .map((r) => `(${keys.map((k) => lit(r[k])).join(", ")})`)
          .join(", ")}${conflict}${back}`;
      }
      const { rows, error } = await attempt(sql, op === "select" || returning);
      return { data: error ? null : one ? (rows[0] ?? null) : rows, error };
    };
    const q: any = {
      select: (c = "*") => {
        cols = c;
        if (op !== "select") returning = true;
        return q;
      },
      insert: (v: any) => {
        op = "insert";
        values = Array.isArray(v) ? v : [v];
        return q;
      },
      update: (v: any) => {
        op = "update";
        values = [v];
        return q;
      },
      upsert: (v: any, o: { onConflict: string }) => {
        op = "insert";
        values = Array.isArray(v) ? v : [v];
        conflict = ` ON CONFLICT (${o.onConflict}) DO NOTHING`;
        return q;
      },
      gte: (c: string, v: unknown) => (where.push(`${c} >= ${lit(v)}`), q),
      delete: () => {
        op = "delete";
        return q;
      },
      eq: (c: string, v: unknown) => (where.push(`${c} = ${lit(v)}`), q),
      is: (c: string, v: unknown) => (where.push(`${c} IS ${lit(v)}`), q),
      in: (c: string, v: unknown[]) => (
        where.push(v.length ? `${c} IN (${v.map(lit).join(", ")})` : "false"),
        q
      ),
      order: (c: string) => ((tail = ` ORDER BY ${c}`), q),
      range: (a: number, b: number) => (
        (tail += ` LIMIT ${b - a + 1} OFFSET ${a}`),
        q
      ),
      maybeSingle: () => ((one = true), q),
      single: () => ((one = true), q),
      then: (ok: any, bad: any) => run().then(ok, bad),
    };
    return q;
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const list = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`);
    const composite = fn === "lock_leave_balance";
    const { rows, error } = await attempt(
      composite
        ? `SELECT * FROM public.${fn}(${list.join(", ")})`
        : `SELECT public.${fn}(${list.join(", ")}) AS r`,
    );
    return {
      data: error ? null : composite ? (rows[0] ?? null) : rows[0]?.r,
      error,
    };
  };
  return { from, rpc } as unknown as Db;
}

type World = {
  tx: Tx;
  db: Db;
  codeId: string;
  teamA: string;
  teamB: string;
  hrUser: string;
  addPerson: (p?: {
    join?: string;
    team?: string;
    active?: boolean;
  }) => Promise<string>;
  row: (
    employeeId: string,
    year: number,
  ) => Promise<{ carried: number; accrued: number; used: number } | null>;
  setRow: (
    employeeId: string,
    year: number,
    v: { carried?: number; accrued?: number; used?: number },
  ) => Promise<void>;
  /** One night as the two schedules run it: rollover on 1 January, then the leave credit. */
  night: (iso: string, times?: number) => Promise<void>;
  notices: () => Promise<string[]>;
};

async function inWorld(
  rule: {
    monthly: number;
    quota?: number | null;
    cap: number;
    capTeamA?: number;
  },
  fn: (w: World) => Promise<void>,
) {
  const { default: postgres } = await import("postgres");
  const sql = postgres(testDbUrl!, {
    max: 1,
    fetch_types: false,
    onnotice: () => {},
  });
  const id = () => crypto.randomUUID();
  try {
    await sql
      .begin(async (tx) => {
        await tx.unsafe("SET LOCAL session_replication_role = replica");
        await tx.unsafe("UPDATE public.employees SET active = false");
        await tx.unsafe("DELETE FROM public.leave_rules");
        const [codeId, teamA, teamB, hrUser] = [id(), id(), id(), id()];
        await tx.unsafe(`
          INSERT INTO auth.users (id, email) VALUES ('${hrUser}', 'hr-${hrUser}@example.test');
          INSERT INTO public.user_roles (user_id, role) VALUES ('${hrUser}', 'hr_admin');
          INSERT INTO public.employees (user_id, name, email, join_date)
            VALUES ('${hrUser}', 'HR', 'hr-person-${hrUser}@example.test', '2020-04-01');
          INSERT INTO public.teams (id, name) VALUES ('${teamA}', 'A ${teamA}'), ('${teamB}', 'B ${teamB}');
          INSERT INTO public.attendance_codes (id, short_code, label)
            VALUES ('${codeId}', 'T${codeId.slice(0, 5)}', 'Test leave');
          INSERT INTO public.leave_rules (code_id, team_id, monthly_allowance, annual_quota, max_carry_forward)
            VALUES ('${codeId}', NULL, ${rule.monthly}, ${rule.quota ?? "NULL"}, ${rule.cap});
        `);
        if (rule.capTeamA !== undefined) {
          await tx.unsafe(`
            INSERT INTO public.leave_rules (code_id, team_id, monthly_allowance, annual_quota, max_carry_forward)
            VALUES ('${codeId}', '${teamA}', ${rule.monthly}, ${rule.quota ?? "NULL"}, ${rule.capTeamA})`);
        }
        const db = adapter(tx);
        const w: World = {
          tx,
          db,
          codeId,
          teamA,
          teamB,
          hrUser,
          addPerson: async (p = {}) => {
            const e = id();
            await tx.unsafe(`
              INSERT INTO public.employees (id, name, email, team_id, active, join_date)
              VALUES ('${e}', 'Person', '${e}@example.test', '${p.team ?? teamA}', ${p.active ?? true},
                      '${p.join ?? "2020-04-01"}')`);
            return e;
          },
          row: async (e, year) => {
            const [r] = await tx.unsafe(`
              SELECT carried_forward_days c, accrued_days a, used_days u FROM public.leave_balances
              WHERE employee_id = '${e}' AND code_id = '${codeId}' AND year = ${year}`);
            return r
              ? {
                  carried: Number(r.c),
                  accrued: Number(r.a),
                  used: Number(r.u),
                }
              : null;
          },
          setRow: async (e, year, v) => {
            await tx.unsafe(`
              INSERT INTO public.leave_balances (employee_id, code_id, year, carried_forward_days, accrued_days, used_days)
              VALUES ('${e}', '${codeId}', ${year}, ${v.carried ?? 0}, ${v.accrued ?? 0}, ${v.used ?? 0})
              ON CONFLICT (employee_id, code_id, year) DO UPDATE SET
                carried_forward_days = COALESCE(${v.carried ?? "NULL"}, leave_balances.carried_forward_days),
                accrued_days = COALESCE(${v.accrued ?? "NULL"}, leave_balances.accrued_days),
                used_days = COALESCE(${v.used ?? "NULL"}, leave_balances.used_days),
                -- now() is fixed inside one transaction: say that this change came later.
                updated_at = now() + interval '1 second'`);
          },
          night: async (iso, times = 1) => {
            const [y, m, d] = iso.split("-").map(Number) as [
              number,
              number,
              number,
            ];
            for (let i = 0; i < times; i++) {
              if (m === 1 && d === 1)
                await rolloverAnnualBalances(db, y - 1, y);
              await accrueMonthlyLeaveBalances(db, y, m);
            }
          },
          notices: async () => {
            const rows = await tx.unsafe(`
              SELECT message FROM public.notifications
              WHERE type = 'leave_carry_forward_changed' AND user_id = '${hrUser}' ORDER BY created_at`);
            return rows.map((r) => String(r["message"]));
          },
        };
        await fn(w);
        throw new Rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
  } finally {
    await sql.end();
  }
}

/** Every date from `from` to `to`, inclusive. */
function nights(from: string, to: string): string[] {
  const out: string[] = [];
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= Date.parse(`${to}T00:00:00Z`);
    t += 86_400_000
  ) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

const DROP_0153 =
  "DROP FUNCTION public.rollover_leave_balances(integer, integer)";

describe.skipIf(skipWithoutDb(!!testDbUrl))("nightly leave credit", () => {
  for (const with0153 of [true, false]) {
    test(`one credit a month over 65 nights, twice a night, across 1 January (0153 ${with0153 ? "applied" : "missing"})`, async () => {
      await inWorld({ monthly: 1, cap: 3 }, async (w) => {
        if (!with0153) await w.tx.unsafe(DROP_0153);
        const regular = await w.addPerson();
        const leaver = await w.addPerson({ active: false });
        await w.setRow(regular, 2026, { accrued: 11, used: 6 });
        await w.setRow(leaver, 2026, { accrued: 5 });
        for (const d of nights("2026-12-01", "2027-02-03")) {
          await w.night(d, 2);
        }
        expect(await w.row(regular, 2026)).toEqual({
          carried: 0,
          accrued: 12,
          used: 6,
        });
        expect(await w.row(regular, 2027)).toEqual({
          carried: 3,
          accrued: 2,
          used: 0,
        });
        expect(await w.row(leaver, 2027)).toBeNull();
        expect(await w.notices()).toEqual([]);
      });
    }, 120_000);
  }

  test("someone added on 16 January gets January's share once", async () => {
    await inWorld({ monthly: 1, cap: 3 }, async (w) => {
      for (const d of nights("2027-01-01", "2027-01-15")) await w.night(d);
      const joiner = await w.addPerson({ join: "2027-01-16" });
      for (const d of nights("2027-01-17", "2027-01-31")) await w.night(d);
      expect((await w.row(joiner, 2027))!.accrued).toBe(0.5);
    });
  }, 60_000);

  test("someone who joined on 15 January but was added on the 31st gets January's share", async () => {
    await inWorld({ monthly: 1, cap: 3 }, async (w) => {
      const e = await w.addPerson({ join: "2027-01-15" });
      for (const d of nights("2027-02-01", "2027-02-05")) await w.night(d);
      // Half a day for January, one day for February.
      expect((await w.row(e, 2027))!.accrued).toBe(1.5);
    });
  }, 60_000);

  test("a higher allowance set mid-month does not credit the month twice", async () => {
    await inWorld({ monthly: 1, cap: 3 }, async (w) => {
      const e = await w.addPerson();
      await w.night("2027-03-01");
      await w.tx.unsafe("UPDATE public.leave_rules SET monthly_allowance = 2");
      for (const d of nights("2027-03-10", "2027-03-31")) await w.night(d);
      expect((await w.row(e, 2027))!.accrued).toBe(1);
    });
  }, 60_000);

  test("a balance above the yearly limit is never cut, and the limit stops new credit", async () => {
    await inWorld({ monthly: 1, quota: 12, cap: 3 }, async (w) => {
      const [high, near] = [await w.addPerson(), await w.addPerson()];
      await w.setRow(high, 2027, { accrued: 15 });
      await w.setRow(near, 2027, { accrued: 11.5 });
      for (const d of nights("2027-04-01", "2027-05-02")) await w.night(d);
      expect((await w.row(high, 2027))!.accrued).toBe(15);
      expect((await w.row(near, 2027))!.accrued).toBe(12);
    });
  }, 60_000);

  test("opening balance typed on the day someone is added is not topped up overnight", async () => {
    // Typed on 11 January, as far as the app can tell.
    setSystemTime(new Date("2027-01-11T06:00:00Z"));
    await inWorld({ monthly: 1, cap: 3 }, async (w) => {
      const e = await w.addPerson({ join: "2020-04-01" });
      await adjustLeaveBalance(w.db, {
        employeeId: e,
        codeId: w.codeId,
        year: 2027,
        actorUserId: w.hrUser,
        reason: "Opening balance",
        accruedDays: 8,
      });
      await w.night("2027-01-12");
      expect((await w.row(e, 2027))!.accrued).toBe(8);
    });
    setSystemTime();
  }, 60_000);

  test("a rehire recorded in January for 10 February earns nothing for January", async () => {
    await inWorld({ monthly: 1, cap: 3 }, async (w) => {
      const e = await w.addPerson({ join: "2020-04-01" });
      await w.tx.unsafe(
        `UPDATE public.employees SET service_start_date = '2027-02-10', rehired_at = '2027-01-20T06:00:00Z' WHERE id = '${e}'`,
      );
      await resetLeaveBalancesForRehire(w.db, e, "2027-02-10", {
        year: 2027,
        month: 1,
      });
      const onRehire = (await w.row(e, 2027))!.accrued;
      await w.night("2027-01-21");
      expect((await w.row(e, 2027))!.accrued).toBe(onRehire);
    });
  }, 60_000);
});

describe.skipIf(skipWithoutDb(!!testDbUrl))("carried days", () => {
  for (const with0153 of [true, false]) {
    test(`December leave settled after the rollover is put right once (0153 ${with0153 ? "applied" : "missing"})`, async () => {
      await inWorld({ monthly: 1, cap: 5 }, async (w) => {
        if (!with0153) await w.tx.unsafe(DROP_0153);
        const e = await w.addPerson();
        await w.setRow(e, 2026, { accrued: 12, used: 9 });
        await w.night("2027-01-01");
        expect((await w.row(e, 2027))!.carried).toBe(3);
        await w.setRow(e, 2026, { used: 11 });
        for (const d of nights("2027-01-02", "2027-01-05")) await w.night(d);
        expect((await w.row(e, 2027))!.carried).toBe(1);
        expect(await w.notices()).toHaveLength(1);
      });
    }, 60_000);
  }

  test("a carried number HR typed is left alone all January and February", async () => {
    await inWorld({ monthly: 1, cap: 5 }, async (w) => {
      const e = await w.addPerson();
      await w.setRow(e, 2026, { accrued: 12, used: 9 });
      await w.night("2027-01-01");
      await adjustLeaveBalance(w.db, {
        employeeId: e,
        codeId: w.codeId,
        year: 2027,
        actorUserId: w.hrUser,
        reason: "Agreed with the CEO",
        carriedForwardDays: 7,
      });
      for (const d of nights("2027-01-02", "2027-02-28")) await w.night(d);
      expect((await w.row(e, 2027))!.carried).toBe(7);
    });
  }, 120_000);

  test("moving to another team in January keeps the days already carried", async () => {
    await inWorld({ monthly: 1, cap: 0, capTeamA: 5 }, async (w) => {
      const e = await w.addPerson({ team: w.teamA });
      await w.setRow(e, 2026, { accrued: 12, used: 7 });
      await w.night("2027-01-01");
      expect((await w.row(e, 2027))!.carried).toBe(5);
      await w.tx.unsafe(
        `UPDATE public.employees SET team_id = '${w.teamB}' WHERE id = '${e}'`,
      );
      await w.night("2027-01-12");
      expect((await w.row(e, 2027))!.carried).toBe(5);
    });
  }, 60_000);

  test("a new carry limit set in January does not rewrite days already carried", async () => {
    await inWorld({ monthly: 1, cap: 5 }, async (w) => {
      const people = [await w.addPerson(), await w.addPerson()];
      for (const e of people) await w.setRow(e, 2026, { accrued: 12, used: 7 });
      await w.night("2027-01-01");
      await w.tx.unsafe("UPDATE public.leave_rules SET max_carry_forward = 0");
      await w.night("2027-01-20");
      expect(
        await Promise.all(
          people.map(async (e) => (await w.row(e, 2027))!.carried),
        ),
      ).toEqual([5, 5]);
    });
  }, 60_000);

  test("a 20-day yearly allowance (1.67 a month) sends HR no false notices", async () => {
    await inWorld({ monthly: 1.67, cap: 10 }, async (w) => {
      const e = await w.addPerson();
      await w.setRow(e, 2026, { accrued: 20.04, used: 15 });
      for (const d of nights("2027-01-01", "2027-01-10")) await w.night(d);
      expect((await w.row(e, 2027))!.carried).toBe(5.04);
      expect(await w.notices()).toEqual([]);
    });
  }, 60_000);
});

describe.skipIf(skipWithoutDb(!!testDbUrl))("typed opening balances", () => {
  const type8 = (w: World, employeeId: string) =>
    adjustLeaveBalance(w.db, {
      employeeId,
      codeId: w.codeId,
      year: new Date().getFullYear(),
      actorUserId: w.hrUser,
      reason: "Opening balance",
      accruedDays: 8,
    });
  const now = new Date(Date.now() + 330 * 60_000);
  const [y, m] = [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const day = (year: number, month: number, d: number) =>
    new Date(Date.UTC(year, month - 1, d)).toISOString().slice(0, 10);

  test("stays as typed this month and gains one day next month", async () => {
    await inWorld({ monthly: 1, cap: 30 }, async (w) => {
      const e = await w.addPerson();
      await type8(w, e);
      await w.night(day(y, m, 28));
      expect((await w.row(e, y))!.accrued).toBe(8);
      await w.night(day(y, m + 1, 1));
      const next = new Date(Date.UTC(y, m, 1)).getUTCFullYear();
      const row = (await w.row(e, next))!;
      expect(next === y ? row.accrued : row.carried + row.accrued).toBe(9);
    });
  }, 60_000);

  test("typed before this change shipped, is not topped up by the first run", async () => {
    await inWorld({ monthly: 1, cap: 30 }, async (w) => {
      const e = await w.addPerson();
      await type8(w, e);
      // As the old code left it: the audit entry, and no month marked.
      await w.tx.unsafe(
        `DELETE FROM public.leave_accrual_log WHERE employee_id = '${e}'`,
      );
      await w.night(day(y, m, 28));
      expect((await w.row(e, y))!.accrued).toBe(8);
    });
  }, 60_000);
});
