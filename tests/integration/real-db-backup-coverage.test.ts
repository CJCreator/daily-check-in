/**
 * Audit N10: the backup and restore tools keep their own hand-written table lists, which stopped at
 * migration 0046. Tax declarations, year-to-date tax and salary history were absent from every
 * backup, and a restore would have brought the company back without them. Every table in `public` must be backed up and restorable, so a migration that adds a table
 * cannot ship without updating the lists.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); read-only.
 */
import type postgres from "postgres";
import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { ALL_DATABASE_TABLES, quoteIdent } from "../../scripts/backup-db";
import {
  DEFERRED_RESTORE_COLUMNS,
  RESTORE_EXCLUDED_TABLES,
  RESTORE_TABLE_ORDER,
  replicaRestoreRows,
} from "../../scripts/restore-db";
import {
  assertLoopbackUrl,
  buildDigestSql,
  runDrill,
  seedDrillFixture,
  tableDigests,
} from "../../scripts/dr-drill";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** One row of a raw SQL result; callers narrow the fields they read. */
type Row = Record<string, unknown>;

const drillSourceUrl = process.env["DRILL_SOURCE_DB_URL"];
const drillTargetUrl = process.env["DRILL_TARGET_DB_URL"];

/** Tables deliberately left out of backups. Add here only with a reason. */
const NOT_BACKED_UP: Record<string, string> = {
  cron_secrets:
    "scheduler tokens are re-created from environment settings after a restore",
  rate_limit_hits:
    "short-lived attempt counters (0166); nothing to bring back after a restore",
};

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: backup and restore cover every table",
  () => {
    const publicTables = () =>
      asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`,
      ).then((rows) => rows.map((r) => r.relname as string));

    test("the scan sees the schema (it is not vacuous)", async () => {
      expect((await publicTables()).length).toBeGreaterThan(30);
    });

    test("every public table is in the backup list", async () => {
      const backed = new Set<string>(ALL_DATABASE_TABLES);
      const missing = (await publicTables()).filter(
        (t) => !backed.has(t) && !(t in NOT_BACKED_UP),
      );
      expect(missing).toEqual([]);
    });

    test("every public table is in the restore order", async () => {
      const restored = new Set<string>(RESTORE_TABLE_ORDER);
      const missing = (await publicTables()).filter(
        (t) => !restored.has(t) && !(t in NOT_BACKED_UP),
      );
      expect(missing).toEqual([]);
    });

    test("the two lists agree, and name no table that does not exist", async () => {
      const tables = new Set(await publicTables());
      const backed = new Set<string>(ALL_DATABASE_TABLES);
      const restored = new Set<string>(RESTORE_TABLE_ORDER);
      expect([...backed].filter((t) => !restored.has(t))).toEqual([]);
      expect([...restored].filter((t) => !backed.has(t))).toEqual([]);
      expect([...backed].filter((t) => !tables.has(t))).toEqual([]);
    });

    test("restore order puts every table after the tables it references (deferred columns aside)", async () => {
      const fks = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent, a.attname AS col
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
      );
      const at = (t: string) =>
        (RESTORE_TABLE_ORDER as readonly string[]).indexOf(t);
      const strip = (name: unknown) => String(name).replace(/^public\./, "");
      const violations = fks
        .map((r) => ({
          child: strip(r.child),
          parent: strip(r.parent),
          col: r.col as string,
        }))
        // Self-references and the deliberately deferred columns are written in a second pass.
        .filter((r) => r.child !== r.parent)
        .filter((r) => !DEFERRED_RESTORE_COLUMNS[r.child]?.includes(r.col))
        .filter((r) => at(r.child) !== -1 && at(r.parent) !== -1)
        .filter((r) => at(r.parent) > at(r.child))
        .map((r) => `${r.child}.${r.col} is restored before ${r.parent}`);
      expect(violations).toEqual([]);
    });

    test("every deferred column is a real foreign key, so the list cannot rot", async () => {
      const fks = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT c.conrelid::regclass::text AS child, a.attname AS col
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`,
      );
      const actual = new Set(
        fks.map((r) => `${String(r.child).replace(/^public\./, "")}.${r.col}`),
      );
      const declared = Object.entries(DEFERRED_RESTORE_COLUMNS).flatMap(
        ([t, cols]) => cols.map((c) => `${t}.${c}`),
      );
      expect(declared.filter((d) => !actual.has(d))).toEqual([]);
    });
  },
);

/*
 * REM-010: the restore has to work on the current schema. The pure tests below run everywhere.
 * The drill tests need two local, throwaway, migrated databases, given as loopback URLs:
 *   DRILL_SOURCE_DB_URL  source, seeded by the drill fixture (finalized run, assigned asset, settled F&F)
 *   DRILL_TARGET_DB_URL  target, empty of application data, migrated to the same schema
 * Never point these at a hosted or production database; assertLoopbackUrl refuses any other host.
 */
describe("restore: exclusions and canonical content (pure)", () => {
  test("cron_secrets is excluded from the restore, so no source token reaches the target", () => {
    expect(RESTORE_EXCLUDED_TABLES.has("cron_secrets")).toBe(true);
    expect(
      replicaRestoreRows("cron_secrets", [{ name: "job", token: "secret" }]),
    ).toEqual([]);
  });

  test("app_base_url is blanked on restore; other configuration is kept", () => {
    const rows = [
      { key: "app_base_url", value: "https://prod.example.test" },
      { key: "company_name", value: "Acme" },
    ];
    expect(replicaRestoreRows("app_config", rows)).toEqual([rows[1]!]);
  });

  test("other tables pass through unchanged", () => {
    const rows = [{ id: "e1", name: "A" }];
    expect(replicaRestoreRows("employees", rows)).toEqual(rows);
  });

  test("the digest canonicalises numeric scale and compares timestamps in UTC", () => {
    const { sql } = buildDigestSql(
      "payslips",
      [
        { name: "id", dataType: "uuid" },
        { name: "net_pay", dataType: "numeric" },
        { name: "created_at", dataType: "timestamp with time zone" },
      ],
      ["id"],
    );
    expect(sql).toContain('trim_scale(t."net_pay")');
    expect(sql).toContain("AT TIME ZONE 'UTC'");
    expect(sql).toContain("ORDER BY x.pk_0");
  });

  test("the digest can be limited to named columns (cron_secrets compares names only)", () => {
    const { sql } = buildDigestSql(
      "cron_secrets",
      [
        { name: "name", dataType: "text" },
        { name: "token", dataType: "text" },
      ],
      ["name"],
      { columns: ["name"] },
    );
    expect(sql).not.toContain('"token"');
  });

  test("identifiers are quoted, with embedded quotes doubled", () => {
    expect(quoteIdent('a"b')).toBe('"a""b"');
  });

  test("the drill refuses any database that is not on loopback", () => {
    expect(() =>
      assertLoopbackUrl(
        "postgresql://u:p@db.example.supabase.co:5432/postgres",
      ),
    ).toThrow(/loopback/);
    expect(() =>
      assertLoopbackUrl("postgresql://u:p@127.0.0.1:54329/drill_src"),
    ).not.toThrow();
  });
});

// Intentionally NOT guarded by the CI skip-guard (tests/integration/skip-guard.ts). The drill needs
// two separate loopback databases (a source and a restore target), which CI does not provision, so
// on CI it skips quietly instead of failing the run. Run it locally with both drill URLs set.
describe.skipIf(!drillSourceUrl || !drillTargetUrl)(
  "real Postgres: restore drill (REM-010)",
  () => {
    let report: Awaited<ReturnType<typeof runDrill>>;
    let source: postgres.Sql;
    let target: postgres.Sql;

    const tmpRoot = path.join(
      (import.meta as ImportMeta & { dir: string }).dir,
      "..",
      "..",
      "backups",
    );

    test("setup: connect to the two loopback drill databases", async () => {
      assertLoopbackUrl(drillSourceUrl!);
      assertLoopbackUrl(drillTargetUrl!);
      const { default: postgres } = await import("postgres");
      source = postgres(drillSourceUrl!, { max: 2, onnotice: () => {} });
      target = postgres(drillTargetUrl!, { max: 2, onnotice: () => {} });
      await seedDrillFixture(source);
    }, 120_000);

    test("the drill restores a finalized run, an assigned asset and a settled F&F, and every content digest matches", async () => {
      report = await runDrill({
        source,
        target,
        workRoot: tmpRoot,
      });
      expect(report.mismatches).toEqual([]);
      expect(report.passed).toBe(true);
      expect(report.tablesCompared).toBe(ALL_DATABASE_TABLES.length);
    }, 300_000);

    test("the restored F&F keeps its two different signers", async () => {
      const [row] = await target`
        SELECT status, prepared_by_user_id, confirmed_by_user_id FROM public.fnf_settlements`;
      expect(row.status).toBe("settled");
      expect(row.prepared_by_user_id).toBeTruthy();
      expect(row.confirmed_by_user_id).toBeTruthy();
      expect(row.prepared_by_user_id).not.toBe(row.confirmed_by_user_id);
    });

    test("the restored finalized run keeps its preparer and its status", async () => {
      const [run] = await target`
        SELECT status, prepared_by_user_id FROM public.payroll_runs
         WHERE period_start = '2039-07-01'`;
      expect(run.status).toBe("finalized");
      expect(run.prepared_by_user_id).toBeTruthy();
    });

    test("the restored assigned asset is assigned, with one open assignment", async () => {
      const [asset] = await target`
        SELECT a.status, count(x.id)::int AS open_count FROM public.assets a
          LEFT JOIN public.asset_assignments x
            ON x.asset_id = a.id AND x.returned_on IS NULL AND x.recovered_on IS NULL
         WHERE a.tag = 'DRILL-LAPTOP-1' GROUP BY a.status`;
      expect(asset.status).toBe("assigned");
      expect(asset.open_count).toBe(1);
    });

    test("cron tokens are not the source tokens, and app_base_url is blank in the target", async () => {
      const sourceTokens: string[] = (
        await source`SELECT token FROM public.cron_secrets`
      ).map((r) => r.token);
      const targetTokens: string[] = (
        await target`SELECT token FROM public.cron_secrets`
      ).map((r) => r.token);
      expect(targetTokens.length).toBeGreaterThan(0);
      expect(targetTokens.filter((t) => sourceTokens.includes(t))).toEqual([]);
      const [{ n }] = await target`
        SELECT count(*)::int AS n FROM public.app_config WHERE key = 'app_base_url'`;
      expect(n).toBe(0);
    });

    test("negative control N2: changing one restored payslip changes its table digest", async () => {
      const before = await tableDigests(target, ["payslips"]);
      await target
        .begin(async (tx) => {
          await tx`SET LOCAL session_replication_role = replica`;
          await tx`UPDATE public.payslips SET net_pay = net_pay + 1`;
          const after = await tableDigests(tx, ["payslips"]);
          expect(after.payslips!.digest).not.toBe(before.payslips!.digest);
          throw new RollbackSignal();
        })
        .catch((err: unknown) => {
          if (!(err instanceof RollbackSignal)) throw err;
        });
    });

    test("negative control N1: a plain restore of a finalized payslip is refused by the database", async () => {
      await expect(
        target.begin(async (tx) => {
          await tx`SET LOCAL session_replication_role = origin`;
          await tx`
            INSERT INTO public.payslips (payroll_run_id, employee_id, employee_name, period_start, period_end,
              present_days, paid_holidays, week_offs, on_duty_wfh_days, comp_off_days, casual_leave_days,
              late_arrivals, loss_of_pay_days, payable_days, base_salary, gross_pay, deductions, net_pay,
              deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, total_deductions, basic_wage)
            SELECT r.id, e.id, 'x', r.period_start, r.period_end, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
              FROM public.payroll_runs r, public.employees e
             WHERE r.status = 'finalized' LIMIT 1`;
        }),
      ).rejects.toThrow(/finalized/);
    });

    test("the drill leaves no backup directory behind", () => {
      const leftovers = fs.existsSync(tmpRoot)
        ? fs.readdirSync(tmpRoot).filter((n) => n.startsWith("dr-drill-"))
        : [];
      expect(leftovers).toEqual([]);
    });

    test("teardown", async () => {
      await source.end();
      await target.end();
    });
  },
);

class RollbackSignal extends Error {}
