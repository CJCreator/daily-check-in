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

/** Migration file names, in order, 0000 first. */
export function listMigrationFiles(dir: string = MIGRATIONS_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => MIGRATION_FILE.test(f))
    .sort();
}

/** Files on disk that the ledger does not contain, in order. Includes gaps below the current maximum. */
export function pendingMigrations(
  files: readonly string[],
  applied: Iterable<string>,
): string[] {
  const done = new Set(applied);
  return [...files].sort().filter((f) => !done.has(f));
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
} & ((strings: TemplateStringsArray, ...values: unknown[]) => Promise<any>);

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
    await sql`SELECT to_regclass(${`${LEDGER_SCHEMA}.${LEDGER_TABLE}`}) IS NOT NULL AS exists`;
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
