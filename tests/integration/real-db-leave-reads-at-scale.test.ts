/** One payroll run reads only the requested days to find which were worked, even for 500 people. */
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { pgSupabase } from "../fixtures/pg-supabase";
import { testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/* eslint-disable @typescript-eslint/no-explicit-any */
setDefaultTimeout(600_000);
const PEOPLE = Number(process.env["PEOPLE"] ?? 500);

describe.skipIf(skipWithoutDb(!!testDbUrl))("scale", () => {
  let sql: any;
  const wipe = () =>
    sql.begin(async (tx: any) => {
      await tx`SET LOCAL session_replication_role = replica`;
      for (const t of [
        "attendance_entries",
        "leave_requests",
        "leave_balances",
      ])
        await tx`DELETE FROM public.${tx(t)} WHERE employee_id IN (SELECT id FROM public.employees WHERE name LIKE 'Scale %')`;
      await tx`DELETE FROM public.employees WHERE name LIKE 'Scale %'`;
    });
  beforeAll(async () => {
    const { default: postgres } = await import("postgres");
    sql = postgres(testDbUrl!, { max: 4, onnotice: () => {} });
    await wipe();
    await sql.begin(async (tx: any) => {
      await tx`SET LOCAL session_replication_role = replica`;
      await tx`INSERT INTO public.employees (name, email, join_date, base_salary)
               SELECT 'Scale ' || i, 'scale-' || i || '@example.test', '2020-01-01', 60000 FROM generate_series(1, ${PEOPLE}::int) i`;
      await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state)
               SELECT e.id, d::date, (SELECT id FROM public.attendance_codes WHERE short_code = 'P'), 'approved'
                 FROM public.employees e, generate_series('2026-01-01'::date, '2026-12-31'::date, '1 day') d
                WHERE e.name LIKE 'Scale %' AND extract(isodow FROM d) < 6`;
      // Ten days of leave a year each, spread over the year.
      await tx`INSERT INTO public.leave_requests (employee_id, code_id, date, slot, status)
               SELECT e.id, (SELECT id FROM public.attendance_codes WHERE short_code = 'CL'),
                      '2026-01-01'::date + ((row_number() OVER (ORDER BY e.id) * 7 + k * 36) % 364)::int, 'full_day', 'approved'
                 FROM public.employees e, generate_series(1, 10) k WHERE e.name LIKE 'Scale %' ON CONFLICT DO NOTHING`;
      await tx`INSERT INTO public.leave_balances (employee_id, code_id, year, accrued_days)
               SELECT e.id, (SELECT id FROM public.attendance_codes WHERE short_code = 'CL'), 2026, 12
                 FROM public.employees e WHERE e.name LIKE 'Scale %'`;
    });
    await sql`ANALYZE public.attendance_entries`;
  });
  afterAll(async () => {
    await wipe();
    await sql.end();
  });

  test("December run", async () => {
    const { loadLeavePools } = await import("@/lib/payroll-inputs.server");
    const db: any = pgSupabase(sql, { role: "service_role" });
    const from = db.from;
    const reads: Record<string, { calls: number; ms: number; rows: number }> =
      {};
    db.from = (table: string) => {
      const q = from(table);
      const then = q.then.bind(q);
      q.then = (ok: any, no: any) => {
        const t0 = performance.now();
        return then((r: any) => {
          const x = (reads[table] ??= { calls: 0, ms: 0, rows: 0 });
          x.calls++;
          x.ms += Math.round(performance.now() - t0);
          x.rows += r.data?.length ?? 0;
          return ok(r);
        }, no);
      };
      return q;
    };
    const codes =
      (await sql`SELECT id, short_code, payroll_treatment FROM public.attendance_codes`) as any[];
    const args: any = {
      codes,
      codeTreatmentMap: Object.fromEntries(
        codes.map((c: any) => [
          c.short_code,
          { treatment: c.payroll_treatment },
        ]),
      ),
      year: 2026,
      from: "2026-12-01",
      asOf: "2026-12-31",
    };
    const t0 = performance.now();
    const { pools } = await loadLeavePools(db, args);
    console.log(
      `SCALE ${PEOPLE} people:`,
      Math.round(performance.now() - t0),
      "ms",
      JSON.stringify(reads),
    );
    // Weekdays were all worked, so only leave asked for on a weekend is still counted.
    const [counted] = (await sql`
      SELECT count(*)::int AS days FROM public.leave_requests r
        JOIN public.employees e ON e.id = r.employee_id
       WHERE e.name LIKE 'Scale %' AND extract(isodow FROM r.date) >= 6`) as any[];
    const used = [...pools.values()].reduce(
      (sum, perCode) => sum + [...perCode.values()][0]!.used,
      0,
    );
    expect(pools.size).toBeGreaterThanOrEqual(PEOPLE);
    expect(used).toBeLessThanOrEqual(counted.days);
    expect(reads["attendance_entries"]!.calls).toBeLessThan(20);
  });
});
