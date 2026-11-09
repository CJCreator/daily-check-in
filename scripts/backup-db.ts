/**
 * Database Backup CLI
 * Exports every application table to JSON files as ONE consistent snapshot (a single
 * REPEATABLE READ, READ ONLY transaction over a direct Postgres connection), then writes a sha256
 * manifest. Files are created readable by the owner only: they hold PII and salary data.
 * Usage: BACKUP_DATABASE_URL=postgresql://... bun scripts/backup-db.ts
 *
 * executeBackup (PostgREST, one request per table) is kept for its unit tests only. It is not a
 * consistent snapshot and the CLI does not use it (REM-010, DB-16).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import postgres from "postgres";

import { fetchAll } from "../src/lib/fetch-all";

/** Any query handle: a connection or a transaction. */
export type Db = postgres.ISql<any>;

/** Quote a SQL identifier. Table and column names here come from the code, never from users. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export const ALL_DATABASE_TABLES = [
  "app_config",
  "permissions",
  "role_permissions",
  "approval_chain_stages",
  "approval_chains",
  "asset_assignments",
  "assets",
  "attendance_codes",
  "attendance_entries",
  "audit_logs",
  "bulk_upload_batches",
  "bulk_upload_rows",
  "clearance_checkpoints_catalog",
  "comp_off_credits",
  "company_holidays",
  "company_profile",
  "cron_job_runs",
  "cron_secrets",
  "document_expiry_notices",
  "document_types",
  "employee_documents",
  "employee_salary_history",
  "employee_tax_declarations",
  "employees",
  "fnf_clearances",
  "fnf_settings",
  "fnf_settlements",
  "issued_letters",
  "leave_accrual_log",
  "letter_counters",
  "letter_templates",
  "leave_balances",
  "leave_request_events",
  "leave_requests",
  "leave_rules",
  "locations",
  "manager_teams",
  "notification_emails_sent",
  "notification_templates",
  "notifications",
  "onboarding_settings",
  "onboarding_task_reminders",
  "onboarding_task_templates",
  "onboarding_tasks",
  "payroll_run_overrides",
  "payroll_runs",
  "payroll_ytd_accumulators",
  "payslips",
  "probation_review_notices",
  "reimbursement_categories",
  "reimbursement_claims",
  "reimbursement_events",
  "retention_archive",
  "retention_policies",
  "retention_runs",
  "salary_rules",
  "teams",
  "user_roles",
  "work_breaks",
  "work_patterns",
  "work_session_corrections",
  "work_sessions",
  "work_shift_settings",
] as const;

export interface TableManifestEntry {
  count: number;
  sha256: string;
  bytes: number;
  file: string;
}

export interface BackupManifest {
  version: string;
  timestamp: string;
  totalTables: number;
  tables: Record<string, TableManifestEntry>;
}

export interface BackupOptions {
  client: SupabaseClient<any, any, any>;
  outputDir: string;
  tables?: readonly string[];
}

/**
 * LEGACY, unit-tested only. One PostgREST request per table, so the tables are not a consistent
 * snapshot (DB-16). The CLI uses executeSnapshotBackup instead.
 */
export async function executeBackup(
  options: BackupOptions,
): Promise<BackupManifest> {
  const { client, outputDir, tables = ALL_DATABASE_TABLES } = options;

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const manifestTables: Record<string, TableManifestEntry> = {};

  for (const table of tables) {
    // 1. Exact count verification
    const countRes = await client
      .from(table)
      .select("*", { count: "exact", head: true });

    if (countRes.error) {
      throw new Error(
        `Failed to obtain exact row count for table ${table}: ${countRes.error.message}`,
      );
    }

    const expectedCount = countRes.count ?? 0;

    // 2. Paginated fetch to prevent silent 1000-row truncation (F35/F19)
    const rows = await fetchAll<Record<string, unknown>>((rangeFrom, rangeTo) =>
      client.from(table).select("*").range(rangeFrom, rangeTo),
    );

    if (rows.length !== expectedCount) {
      throw new Error(
        `Row count mismatch for table ${table}: exact count reported ${expectedCount}, but fetchAll retrieved ${rows.length}`,
      );
    }

    // 3. Serialize and calculate sha256 checksum
    const jsonContent = JSON.stringify(rows, null, 2);
    const hash = crypto
      .createHash("sha256")
      .update(jsonContent, "utf-8")
      .digest("hex");
    const fileName = `${table}.json`;
    const filePath = path.join(outputDir, fileName);

    fs.writeFileSync(filePath, jsonContent, "utf-8");

    manifestTables[table] = {
      count: rows.length,
      sha256: hash,
      bytes: Buffer.byteLength(jsonContent, "utf-8"),
      file: fileName,
    };
  }

  const manifest: BackupManifest = {
    version: "1.0",
    timestamp: new Date().toISOString(),
    totalTables: Object.keys(manifestTables).length,
    tables: manifestTables,
  };

  fs.writeFileSync(
    path.join(outputDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf-8",
  );

  return manifest;
}

/** Primary-key columns of a public table, in key order. */
export async function primaryKeyColumns(
  db: Db,
  table: string,
): Promise<string[]> {
  const rows = await db.unsafe(
    `SELECT a.attname AS col
       FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = to_regclass($1) AND i.indisprimary
      ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [`public.${quoteIdent(table)}`],
  );
  return rows.map((r: any) => String(r.col));
}

/**
 * Writes one JSON file per table and a manifest, reading through `db`. Pass a transaction that was
 * opened as REPEATABLE READ READ ONLY and every table is read from the same snapshot.
 * Each file holds the rows as a JSON array (the same shape PostgREST returns) and is checked
 * against its exact count before the manifest is written.
 */
export async function writeSnapshot(
  db: Db,
  outputDir: string,
  tables: readonly string[] = ALL_DATABASE_TABLES,
): Promise<BackupManifest> {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const manifestTables: Record<string, TableManifestEntry> = {};

  for (const table of tables) {
    const ident = `public.${quoteIdent(table)}`;
    const [{ n }] = await db.unsafe(`SELECT count(*)::int AS n FROM ${ident}`);
    const pk = await primaryKeyColumns(db, table);
    const orderBy = pk.length
      ? ` ORDER BY ${pk.map((c) => `t.${quoteIdent(c)}`).join(", ")}`
      : "";
    const [{ body }] = await db.unsafe(
      `SELECT coalesce(json_agg(t${orderBy}), '[]'::json)::text AS body FROM ${ident} AS t`,
    );

    const parsed: unknown[] = JSON.parse(body);
    if (parsed.length !== n) {
      throw new Error(
        `Row count mismatch for table ${table}: exact count reported ${n}, but the snapshot holds ${parsed.length}`,
      );
    }

    const fileName = `${table}.json`;
    fs.writeFileSync(path.join(outputDir, fileName), body, {
      encoding: "utf-8",
      mode: 0o600,
    });
    manifestTables[table] = {
      count: parsed.length,
      sha256: crypto.createHash("sha256").update(body, "utf-8").digest("hex"),
      bytes: Buffer.byteLength(body, "utf-8"),
      file: fileName,
    };
  }

  const manifest: BackupManifest = {
    version: "2.0",
    timestamp: new Date().toISOString(),
    totalTables: Object.keys(manifestTables).length,
    tables: manifestTables,
  };
  fs.writeFileSync(
    path.join(outputDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    { encoding: "utf-8", mode: 0o600 },
  );
  return manifest;
}

/**
 * The backup: every table from one REPEATABLE READ, READ ONLY transaction on a direct connection,
 * in UTC. `sql` must not be a pooled PostgREST or Supabase REST client.
 */
export async function executeSnapshotBackup(options: {
  sql: postgres.Sql<any>;
  outputDir: string;
  tables?: readonly string[];
}): Promise<BackupManifest> {
  const { sql, outputDir, tables = ALL_DATABASE_TABLES } = options;
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    await tx.unsafe("SET LOCAL TIME ZONE 'UTC'");
    return writeSnapshot(tx, outputDir, tables);
  });
}

async function main() {
  const databaseUrl = process.env.BACKUP_DATABASE_URL;
  if (!databaseUrl) {
    console.error(
      "Error: Missing BACKUP_DATABASE_URL. Use a direct Postgres connection (see docs/runbooks/backup-restore.md).",
    );
    process.exit(1);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.resolve(
    process.cwd(),
    "backups",
    `backup-${timestamp}`,
  );

  console.log(`[Backup] Starting snapshot export into: ${backupDir}`);

  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    const manifest = await executeSnapshotBackup({
      sql,
      outputDir: backupDir,
      tables: ALL_DATABASE_TABLES,
    });

    console.log("\n SUCCESS: All tables exported from one snapshot.");
    for (const [table, meta] of Object.entries(manifest.tables)) {
      console.log(
        `  - ${table}: ${meta.count} rows (sha256: ${meta.sha256.slice(0, 10)}...)`,
      );
    }
    console.log(`\nArchive and manifest located at: ${backupDir}`);
  } catch (err: any) {
    console.error(
      `\n FAILED: Backup terminated with error:`,
      err.message || err,
    );
    process.exit(1);
  } finally {
    await sql.end();
  }
}

if (import.meta.main || process.argv[1]?.includes("backup-db")) {
  main().catch((err) => {
    console.error("Backup script unexpected failure:", err);
    process.exit(1);
  });
}
