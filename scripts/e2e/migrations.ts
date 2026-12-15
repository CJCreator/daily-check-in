/**
 * Migration files and the applied-migration ledger (REQ-004, REQ-005).
 *
 * `supabase db reset --local` leaves an empty Supabase database; the project's schema lives in
 * drizzle/migrations/NNNN_*.sql. Each file applied by the e2e tooling is recorded in
 * e2e_meta.applied_migrations so that preflight can compare the ledger with the files on disk,
 * and migrate can fill any gap (set-based, not "greater than the current maximum").
 *
 * Pure helpers (listing, diffing, object extraction) are exported for unit tests; the database
 * functions take a postgres.js client.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const MIGRATIONS_DIR = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
);
export const LEDGER_SCHEMA = "e2e_meta";
export const LEDGER_TABLE = "applied_migrations";

export const MIGRATION_FILE = /^\d{4}_.*\.sql$/;

/**
 * Historical Lovable-sync consolidated snapshots (0065-0076) that repeat the granular migrations
 * next to them. Replaying them on a fresh database fails (e.g. 0066 re-adds
 * leave_requests_status_check), so a from-scratch replay skips them. Shared with
 * tests/integration/apply-migrations.test.ts so the two lists cannot drift.
 *
 * 0074 is NOT skipped: 0079 inserts into document_types, which only 0074 creates before it. The
 * later granular copy (0090) comes after 0079, so skipping 0074 breaks a fresh replay.
 */
export const SQUASHED_SYNC_MIGRATIONS: ReadonlySet<string> = new Set([
  "0065_scope_company_profile_shift_reads.sql",
  "0066_leave_requests_no_direct_insert_revoke_browser_writes_team_lead_role_check.sql",
  "0067_permissions_catalogue.sql",
  "0068_visibility_and_write_authority_on_permissions.sql",
  "0069_app_role_admin_and_hr_policies_on_permissions.sql",
  "0070_drop_unused_helpers_hr_only_employee_writes_transition_request.sql",
  "0071_one_session_atomic_accrual_alumni_state.sql",
  "0072_payroll_immutability_leave_cancellation_fnf_second_person.sql",
  "0073_regularization_payroll_lock_scope_tax_server_writes.sql",
  "0075_data_retention_hr_letters.sql",
  "0076_onboarding_checklist_locations_holiday_calendars.sql",
]);

/**
 * Two files share number 0074. 0074_hr_policies_on_permissions defines has_org_permission, and
 * 0074_employee_documents_asset_register calls it, so the first must run first. Alphabetical order
 * would run them the other way round, so this pair is ordered explicitly.
 */
const SAME_NUMBER_ORDER: readonly string[] = [
  "0074_hr_policies_on_permissions.sql",
  "0074_employee_documents_asset_register.sql",
];

/** Order for migration file names: by name, except the 0074 pair above. */
export function compareMigrationFiles(a: string, b: string): number {
  const ia = SAME_NUMBER_ORDER.indexOf(a);
  const ib = SAME_NUMBER_ORDER.indexOf(b);
  if (ia !== -1 && ib !== -1) return ia - ib;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Migration file names, in order, 0000 first. Squashed sync snapshots are left out. */
export function listMigrationFiles(dir: string = MIGRATIONS_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => MIGRATION_FILE.test(f) && !SQUASHED_SYNC_MIGRATIONS.has(f))
    .sort(compareMigrationFiles);
}

/** Files on disk that the ledger does not contain, in order. Includes gaps below the current maximum. */
export function pendingMigrations(
  files: readonly string[],
  applied: Iterable<string>,
): string[] {
  const done = new Set(applied);
  return [...files].sort(compareMigrationFiles).filter((f) => !done.has(f));
}

/** Where the production schema snapshot lives (structure only, written by scripts/snapshot-prod-schema.ts). */
export const SNAPSHOT_PATH = join(
  MIGRATIONS_DIR,
  "..",
  "..",
  "tests",
  "fixtures",
  "prod-schema.sql",
);
export const SNAPSHOT_APPLIED_PREFIX = "-- applied: ";

/**
 * Migrations whose changes production already has, applied by hand. Production's runner skips them
 * and its ledger does not record them, but the production schema snapshot contains the objects they
 * create (checked 2026-12-15: e.g. reimbursement_claims, guard_payslip_finalized, asset_assignments).
 * The replay must not run them again.
 */
export const APPLIED_BY_HAND_IN_PRODUCTION: ReadonlySet<string> = new Set([
  "0074_employee_documents_asset_register.sql",
  "0078_catch_up_0104_0112_schema.sql",
  "0079_reimbursements.sql",
  "0080_audit_logs_append_only.sql",
  "0081_revoke_role_guarded_and_shift_write.sql",
  "0082_last_admin_guard_unified.sql",
]);

/** Migration names the snapshot already contains, read from its `-- applied:` header lines. */
export function parseSnapshotApplied(snapshotSql: string): string[] {
  return snapshotSql
    .split(/\r?\n/)
    .filter((line) => line.startsWith(SNAPSHOT_APPLIED_PREFIX))
    .map((line) => line.slice(SNAPSHOT_APPLIED_PREFIX.length).trim())
    .filter(Boolean);
}

/**
 * Makes a pg_dump file runnable by the postgres driver. Drops the psql-only lines (`\restrict <key>`,
 * `\unrestrict <key>`) and `CREATE SCHEMA public;`, which fails because the schema already exists.
 */
export function stripPsqlMetaCommands(sql: string): string {
  return sql
    .split(/\r?\n/)
    .filter(
      (line) =>
        !/^\\(un)?restrict\b/.test(line) && line !== "CREATE SCHEMA public;",
    )
    .join("\n");
}

/**
 * Which migrations the production ledger has applied. A file counts as applied when its SHA-256 (of
 * the exact bytes, or the LF / CRLF form) is in the ledger, the same rule as scripts/migrate-supabase.ts.
 */
export function appliedFilesFromLedger(
  files: readonly { name: string; content: string }[],
  ledgerHashes: ReadonlySet<string>,
): string[] {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  return files
    .filter(({ content }) => {
      const lf = content.replace(/\r\n/g, "\n");
      return [content, lf, lf.replace(/\n/g, "\r\n")].some((c) =>
        ledgerHashes.has(sha(c)),
      );
    })
    .map(({ name }) => name);
}

/** Ledger entries that no longer exist on disk (renamed or deleted files). */
export function orphanedLedgerEntries(
  files: readonly string[],
  applied: Iterable<string>,
): string[] {
  const onDisk = new Set(files);
  return [...applied].filter((name) => !onDisk.has(name)).sort();
}

export type CreatedObject = { kind: string; name: string };

/**
 * The objects a migration creates, read from its SQL. Good enough to tell a reader what is missing;
 * not a parser. Matches CREATE [OR REPLACE] [UNIQUE] {TABLE|VIEW|FUNCTION|TYPE|SCHEMA|INDEX|
 * TRIGGER|POLICY|SEQUENCE|EXTENSION|MATERIALIZED VIEW|DOMAIN} [IF NOT EXISTS] name.
 */
export function extractCreatedObjects(sql: string): CreatedObject[] {
  const re =
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:UNIQUE\s+)?(TABLE|MATERIALIZED\s+VIEW|VIEW|FUNCTION|PROCEDURE|TYPE|SCHEMA|INDEX|TRIGGER|POLICY|SEQUENCE|EXTENSION|DOMAIN|ROLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"\n]+"|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:"[^"\n]+"|[A-Za-z_][\w$]*))?)/gi;
  const seen = new Set<string>();
  const out: CreatedObject[] = [];
  for (const m of sql.matchAll(re)) {
    const kind = m[1]!.replace(/\s+/g, " ").toUpperCase();
    const name = m[2]!.replace(/\s*\.\s*/g, ".").replace(/"/g, "");
    const key = `${kind} ${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, name });
  }
  return out;
}

export function describeMigration(
  file: string,
  dir: string = MIGRATIONS_DIR,
): string {
  const objects = extractCreatedObjects(readFileSync(join(dir, file), "utf8"));
  if (objects.length === 0)
    return `${file} (creates no objects; alters, grants or data only)`;
  return `${file} creates: ${objects.map((o) => `${o.kind.toLowerCase()} ${o.name}`).join(", ")}`;
}

// ---------------------------------------------------------------------------------------------
// Database side
// ---------------------------------------------------------------------------------------------

type Sql = {
  unsafe: (query: string) => Promise<unknown>;
  end: () => Promise<void>;
} & ((
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Record<string, unknown>[]>);

export async function connect(databaseUrl: string): Promise<Sql> {
  const { default: postgres } = await import("postgres");
  return postgres(databaseUrl, {
    max: 1,
    onnotice: () => {},
  }) as unknown as Sql;
}

export async function ensureLedger(sql: Sql): Promise<void> {
  await sql.unsafe(`
    CREATE SCHEMA IF NOT EXISTS ${LEDGER_SCHEMA};
    CREATE TABLE IF NOT EXISTS ${LEDGER_SCHEMA}.${LEDGER_TABLE} (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      sha256 text NOT NULL
    );
    REVOKE ALL ON SCHEMA ${LEDGER_SCHEMA} FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON ${LEDGER_SCHEMA}.${LEDGER_TABLE} FROM PUBLIC, anon, authenticated;
  `);
}

/** Names in the ledger. Returns [] when the ledger schema does not exist yet (fresh reset). */
export async function readLedger(sql: Sql): Promise<string[]> {
  const [{ exists }] =
    (await sql`SELECT to_regclass(${`${LEDGER_SCHEMA}.${LEDGER_TABLE}`}) IS NOT NULL AS exists`) as [
      { exists: boolean },
    ];
  if (!exists) return [];
  const rows = await sql.unsafe(
    `SELECT name FROM ${LEDGER_SCHEMA}.${LEDGER_TABLE} ORDER BY name`,
  );
  return (rows as { name: string }[]).map((r) => r.name);
}

async function sha256(text: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Applies `files` in order, stopping at the first failure (psql's ON_ERROR_STOP). Each file runs as
 * one multi-statement query, exactly as tests/integration/apply-migrations.test.ts does, and is
 * recorded in the ledger only after it succeeds.
 *
 * @returns the files that were applied
 */
export async function applyMigrations(
  sql: Sql,
  files: readonly string[],
  options: { dir?: string; log?: (line: string) => void } = {},
): Promise<string[]> {
  const dir = options.dir ?? MIGRATIONS_DIR;
  const log = options.log ?? (() => {});
  await ensureLedger(sql);
  const applied: string[] = [];
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    const started = Date.now();
    try {
      await sql.unsafe(text);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`migration ${file} failed: ${message}`, { cause: err });
    }
    await sql`INSERT INTO e2e_meta.applied_migrations (name, sha256) VALUES (${file}, ${await sha256(text)}) ON CONFLICT (name) DO NOTHING`;
    applied.push(file);
    log(`[migrate] applied ${file} (${Date.now() - started} ms)`);
  }
  return applied;
}
