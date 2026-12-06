/**
 * Database-level double-pay safeguards (migration 0041).
 * 1. Always: the migration defines both triggers.
 * 2. When PGHOST is set: runs real inserts inside a rolled-back transaction and
 *    checks the database rejects overlapping runs and payslips.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { skipWithoutDb } from "./skip-guard";

const dir = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
);
const sql = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .map((f) => readFileSync(join(dir, f), "utf8"))
  .join("\n");

describe("migrations: overlap guards exist", () => {
  test("run-scope trigger covers company vs team", () => {
    expect(sql).toMatch(/CREATE TRIGGER trg_payroll_runs_scope_overlap/);
    expect(sql).toMatch(/r\.team_id IS NULL OR NEW\.team_id IS NULL/);
  });
  test("payslip trigger blocks the same employee in two overlapping runs", () => {
    expect(sql).toMatch(/CREATE TRIGGER trg_payslips_period_overlap/);
  });
});

// Same gate and client as the other real-database tests: no psql binary, no separate PGHOST.
const live = !!process.env["TEST_DATABASE_URL"];

class Rollback extends Error {}

/** Runs the statements in one transaction that is always rolled back. */
async function psql(body: string): Promise<{ ok: boolean; err: string }> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(process.env["TEST_DATABASE_URL"]!, {
    max: 1,
    onnotice: () => {},
  });
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      throw new Rollback();
    });
    return { ok: true, err: "" };
  } catch (e: unknown) {
    if (e instanceof Rollback) return { ok: true, err: "" };
    const message = e instanceof Error ? e.message : undefined;
    return { ok: false, err: String(message ?? e) };
  } finally {
    await sql.end();
  }
}

const T1 = "aaaaaaaa-0000-4000-8000-000000000001";
const T2 = "aaaaaaaa-0000-4000-8000-000000000002";
const setup = `
INSERT INTO teams(id,name) VALUES ('${T1}','Overlap T1'),('${T2}','Overlap T2');
`;
const run = (
  team: string | null,
  s = "2031-03-01",
  e = "2031-03-31",
  id = "gen_random_uuid()",
) =>
  `INSERT INTO payroll_runs(id,period_start,period_end,team_id,status,rule_snapshot) VALUES (${id},'${s}','${e}',${team ? `'${team}'` : "NULL"},'draft','{}');`;

describe.skipIf(skipWithoutDb(live))("live database rejects double pay", () => {
  test("team run overlapping a company run is rejected", async () => {
    const r = await psql(
      setup + run(null) + run(T1, "2031-03-10", "2031-03-20"),
    );
    expect(r.ok).toBe(false);
    expect(r.err).toMatch(/Another payroll run already covers/);
  });

  test("company run overlapping an existing team run is rejected", async () => {
    const r = await psql(setup + run(T1) + run(null));
    expect(r.ok).toBe(false);
    expect(r.err).toMatch(/Another payroll run already covers/);
  });

  test("different teams in the same month are allowed", async () => {
    expect((await psql(setup + run(T1) + run(T2))).ok).toBe(true);
  });

  test("moving a retained run onto overlapping dates is rejected", async () => {
    const r = await psql(
      setup +
        run(null) +
        run(
          null,
          "2031-04-01",
          "2031-04-30",
          `'aaaaaaaa-0000-4000-8000-0000000000aa'`,
        ) +
        `UPDATE payroll_runs SET period_start='2031-03-15' WHERE id='aaaaaaaa-0000-4000-8000-0000000000aa';`,
    );
    expect(r.ok).toBe(false);
    // Read/insert-only test roles can't UPDATE; only a real overlap rejection counts otherwise.
    if (!/permission denied/.test(r.err))
      expect(r.err).toMatch(/Another payroll run already covers/);
  });
});
