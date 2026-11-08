/**
 * Database Restore CLI
 * Verifies sha256 checksums from the backup manifest, then restores every table in one transaction
 * over a direct Postgres connection, with user triggers switched off for that transaction only
 * (session_replication_role = replica). Triggers guard the finalized payroll, two-person F&F and
 * asset rules; a restore must write the backup's rows as they are, so it does not run them.
 * Foreign keys are not checked in replica mode, so an orphan check runs before the commit.
 *
 * Usage: RESTORE_DATABASE_URL=postgresql://... bun scripts/restore-db.ts <path-to-backup-dir>
 *
 * The restore role must be allowed to SET session_replication_role. On a hosted project this is
 * an owner dependency (REM-008 G0); the restore refuses to write if the setting does not take.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import postgres from "postgres";

import type { BackupManifest } from "./backup-db";
import { primaryKeyColumns, quoteIdent, type Db } from "./backup-db";

/**
 * Dependency-ordered tables for foreign key integrity: every table comes after the tables it
 * references. Columns that reference *forward* (a cycle, or a self-reference) are listed in
 * DEFERRED_RESTORE_COLUMNS and restored in a second pass. tests/integration/real-db-backup-coverage
 * checks this order against the live schema, so a new table or foreign key cannot slip past it.
 */
/** Tables restored with ON CONFLICT DO NOTHING because a trigger refuses UPDATE on them. */
export const INSERT_ONLY_TABLES: ReadonlySet<string> = new Set(["audit_logs"]);

/**
 * Tables never written back. cron_secrets holds the scheduler's bearer tokens: the restored
 * database keeps its own, freshly generated tokens, which are rotated again after the restore.
 */
export const RESTORE_EXCLUDED_TABLES: ReadonlySet<string> = new Set([
  "cron_secrets",
]);

/**
 * Configuration keys blanked on restore. app_base_url points at the environment the backup came
 * from; a restored copy must not call its scheduled routes. Removed rather than set to '': the
 * scheduled-route functions only test for NULL, so an empty string would be sent as a URL.
 */
export const BLANKED_CONFIG_KEYS: Readonly<Record<string, readonly string[]>> =
  {
    app_config: ["app_base_url"],
  };

export const RESTORE_TABLE_ORDER = [
  "app_config",
  "permissions",
  "role_permissions",
  "company_profile",
  "locations",
  "company_holidays",
  "attendance_codes",
  "teams",
  "salary_rules",
  "employees",
  "assets",
  "asset_assignments",
  "retention_policies",
  "retention_runs",
  "retention_archive",
  "document_types",
  "employee_documents",
  "document_expiry_notices",
  "onboarding_settings",
  "onboarding_task_templates",
  "onboarding_tasks",
  "onboarding_task_reminders",
  "probation_review_notices",
  "letter_templates",
  "letter_counters",
  "issued_letters",
  "user_roles",
  "manager_teams",
  "approval_chains",
  "approval_chain_stages",
  "leave_rules",
  "work_shift_settings",
  "fnf_settings",
  "clearance_checkpoints_catalog",
  "work_sessions",
  "work_breaks",
  "leave_requests",
  "attendance_entries",
  "leave_request_events",
  "leave_balances",
  "leave_accrual_log",
  "comp_off_credits",
  "payroll_runs",
  "payroll_run_overrides",
  "payslips",
  "reimbursement_categories",
  "reimbursement_claims",
  "reimbursement_events",
  "fnf_settlements",
  "fnf_clearances",
  "notification_templates",
  "notifications",
  "notification_emails_sent",
  "audit_logs",
  "bulk_upload_batches",
  "bulk_upload_rows",
  "cron_secrets",
  "cron_job_runs",
  "employee_salary_history",
  "employee_tax_declarations",
  "payroll_ytd_accumulators",
  "work_patterns",
  "work_session_corrections",
] as const;

/**
 * Tables whose rows the migrations themselves create (default team, attendance codes, rules, ...),
 * with the column that identifies a row. A freshly migrated database already holds these under new
 * ids, so upserting the backup's rows would collide with their unique keys, and other tables'
 * references would point at ids that do not exist. They are reconciled instead: rows the backup
 * does not contain are removed, then the backup's rows are written.
 */
export const SEEDED_CONFIG_TABLES: Record<string, string> = {
  attendance_codes: "id",
  clearance_checkpoints_catalog: "id",
  company_profile: "id",
  cron_secrets: "name",
  document_types: "id",
  fnf_settings: "id",
  letter_templates: "key",
  leave_rules: "id",
  locations: "id",
  notification_templates: "id",
  onboarding_settings: "id",
  onboarding_task_templates: "id",
  reimbursement_categories: "id",
  retention_policies: "record_type",
  salary_rules: "id",
  teams: "id",
  work_shift_settings: "id",
};

/**
 * Every table the migrations populate. The replica-mode restore reconciles these by primary key:
 * rows the backup does not contain are removed, then the backup's rows are written. SEEDED_CONFIG_TABLES
 * lists most of them; permissions and role_permissions (33 and 69 rows at migration 0098) were
 * missing, so a restore into a migrated database was refused (REM-010).
 */
export const REPLICA_SEEDED_TABLES: ReadonlySet<string> = new Set([
  ...Object.keys(SEEDED_CONFIG_TABLES),
  "permissions",
  "role_permissions",
]);

/**
 * Foreign-key columns that cannot be satisfied in table order: teams and employees reference each
 * other, and employees reference their managers. They are written as NULL first and filled in once
 * every table is present.
 */
export const DEFERRED_RESTORE_COLUMNS: Record<string, string[]> = {
  teams: ["lead_employee_id"],
  employees: ["reporting_manager_id", "skip_level_manager_id", "hr_contact_id"],
  employee_documents: ["replaces_document_id"],
};

type Row = Record<string, unknown>;

/** The row as it is first inserted: deferred foreign-key columns are written as NULL. */
export function firstPassRow(table: string, row: Row): Row {
  const out: Row = { ...row };
  for (const column of DEFERRED_RESTORE_COLUMNS[table] ?? []) {
    if (column in out) out[column] = null;
  }
  return out;
}

/** Whether the row differs from its first-pass form, i.e. needs completing in the second pass. */
export function needsSecondPass(table: string, row: Row): boolean {
  const first = firstPassRow(table, row);
  return Object.keys(row).some((key) => first[key] !== row[key]);
}

/**
 * The rows the replica-mode restore writes for a table: none for an excluded table, and the
 * blanked configuration keys removed.
 */
export function replicaRestoreRows(table: string, rows: Row[]): Row[] {
  if (RESTORE_EXCLUDED_TABLES.has(table)) return [];
  const blanked = BLANKED_CONFIG_KEYS[table];
  if (!blanked) return rows;
  return rows.filter((row) => !blanked.includes(String(row["key"])));
}

export interface RestoreOptions {
  client: SupabaseClient<any, any, any>;
  backupDir: string;
  /**
   * A restore is for an empty database. By default it refuses to run when any business table
   * already holds rows, because upserting a backup over live data can silently overwrite it.
   */
  allowNonEmpty?: boolean;
}

export interface RestoreResult {
  tablesRestored: number;
  totalRowsRestored: number;
  summary: Record<string, number>;
}

/**
 * Reads the manifest and verifies the sha256 of every file before anything is written. Returns the
 * manifest and a reader for each table's rows.
 */
export function verifyBackup(backupDir: string): {
  manifest: BackupManifest;
  readRows: (table: string) => Row[];
} {
  const manifestPath = path.join(backupDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found in backup directory: ${manifestPath}`);
  }

  const manifest: BackupManifest = JSON.parse(
    fs.readFileSync(manifestPath, "utf-8"),
  );

  for (const [table, meta] of Object.entries(manifest.tables)) {
    const filePath = path.join(backupDir, meta.file || `${table}.json`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing backup file for table ${table}: ${filePath}`);
    }

    const fileContent = fs.readFileSync(filePath, "utf-8");
    const calculatedHash = crypto
      .createHash("sha256")
      .update(fileContent, "utf-8")
      .digest("hex");

    if (calculatedHash !== meta.sha256) {
      throw new Error(
        `Checksum mismatch for table ${table}: expected ${meta.sha256}, calculated ${calculatedHash}. Aborting restore.`,
      );
    }
  }

  const readRows = (table: string): Row[] => {
    const meta = manifest.tables[table]!;
    return JSON.parse(
      fs.readFileSync(
        path.join(backupDir, meta.file || `${table}.json`),
        "utf-8",
      ),
    );
  };

  return { manifest, readRows };
}

export async function executeRestore(
  options: RestoreOptions,
): Promise<RestoreResult> {
  const { client, backupDir, allowNonEmpty = false } = options;

  // Phase 1: Verify checksums of all tables before any mutations
  const { manifest, readRows } = verifyBackup(backupDir);

  const summary: Record<string, number> = {};
  let totalRowsRestored = 0;

  const manifestTables = Object.keys(manifest.tables);

  // Phase 1b: refuse to write over live data. Seeded configuration tables are expected to hold
  // rows (the migrations put them there); everything else must be empty.
  if (!allowNonEmpty) {
    const occupied: string[] = [];
    for (const table of manifestTables) {
      if (table in SEEDED_CONFIG_TABLES) continue;
      const res = await client
        .from(table)
        .select("*", { count: "exact", head: true });
      if (res.error) {
        throw new Error(
          `Could not inspect ${table} before restoring: ${res.error.message}`,
        );
      }
      if ((res.count ?? 0) > 0) occupied.push(`${table} (${res.count})`);
    }
    if (occupied.length > 0) {
      throw new Error(
        `Refusing to restore over existing data in: ${occupied.join(", ")}. ` +
          `A restore is for an empty database; pass allowNonEmpty to override.`,
      );
    }
  }

  // Phase 1c: reconcile migration-seeded configuration with the backup's.
  for (const [table, key] of Object.entries(SEEDED_CONFIG_TABLES)) {
    if (!(table in manifest.tables)) continue;
    const backedUp = readRows(table);
    if (backedUp.length === 0) continue;
    const keep = new Set(backedUp.map((r) => String(r[key])));
    const existing = await client.from(table).select(key);
    if (existing.error) {
      throw new Error(
        `Could not read seeded rows of ${table}: ${existing.error.message}`,
      );
    }
    const stale = ((existing.data ?? []) as Row[])
      .map((r) => r[key] as string | number)
      .filter((value) => !keep.has(String(value)));
    for (let i = 0; i < stale.length; i += 100) {
      const res = await client
        .from(table)
        .delete()
        .in(key, stale.slice(i, i + 100));
      if (res.error) {
        throw new Error(
          `Could not replace seeded rows of ${table}: ${res.error.message}`,
        );
      }
    }
  }

  // Phase 2: Insert data in dependency order
  // Collect any remaining tables in manifest not explicitly in RESTORE_TABLE_ORDER
  const orderedTables = [
    ...RESTORE_TABLE_ORDER.filter((t) => t in manifest.tables),
    ...Object.keys(manifest.tables).filter(
      (t) => !(RESTORE_TABLE_ORDER as readonly string[]).includes(t),
    ),
  ];

  for (const table of orderedTables) {
    const rows: Row[] = readRows(table);

    if (rows.length === 0) {
      summary[table] = 0;
      continue;
    }

    // Insert or upsert in batches of 500
    const BATCH_SIZE = 500;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows
        .slice(i, i + BATCH_SIZE)
        .map((row) => firstPassRow(table, row));
      // audit_logs is append-only (migration 0097): insert missing rows, never update.
      const res = INSERT_ONLY_TABLES.has(table)
        ? await client
            .from(table)
            .upsert(batch, { onConflict: "id", ignoreDuplicates: true })
        : await client.from(table).upsert(batch);
      if (res.error) {
        throw new Error(
          `Failed to restore batch into table ${table} at offset ${i}: ${res.error.message}`,
        );
      }
    }

    // Verify post-restore count
    const verifyCountRes = await client
      .from(table)
      .select("*", { count: "exact", head: true });

    if (verifyCountRes.error) {
      throw new Error(
        `Failed to verify restored count for ${table}: ${verifyCountRes.error.message}`,
      );
    }

    const currentCount = verifyCountRes.count ?? 0;
    if (currentCount < rows.length) {
      throw new Error(
        `Restored row count discrepancy for ${table}: expected at least ${rows.length}, found ${currentCount}`,
      );
    }

    summary[table] = rows.length;
    totalRowsRestored += rows.length;
  }

  // Phase 3: complete the deferred foreign-key columns. An UPDATE of just those columns, not an
  // upsert, so the insert half does not run again for rows that already exist.
  for (const table of orderedTables) {
    for (const row of readRows(table)) {
      if (!needsSecondPass(table, row)) continue;
      const first = firstPassRow(table, row);
      const patch: Row = {};
      for (const key of Object.keys(row)) {
        if (first[key] !== row[key]) patch[key] = row[key];
      }
      const res = await client
        .from(table)
        .update(patch)
        .eq("id", row["id"] as string);
      if (res.error) {
        throw new Error(
          `Failed to complete row ${String(row["id"])} of ${table}: ${res.error.message}`,
        );
      }
    }
  }

  return {
    tablesRestored: orderedTables.length,
    totalRowsRestored,
    summary,
  };
}

/** Column names of a public table, in table order. */
async function columnNames(db: Db, table: string): Promise<string[]> {
  const rows = await db.unsafe(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table],
  );
  return rows.map((r: any) => String(r.column_name));
}

async function sessionReplicationRole(db: Db): Promise<string> {
  const [{ role }] = await db.unsafe(
    "SELECT current_setting('session_replication_role') AS role",
  );
  return String(role);
}

/**
 * Foreign keys in public that point at a missing row, as "constraint (count)" strings. Empty when
 * the restored data is referentially whole. Rows with a NULL in any key column are not checked,
 * which matches how PostgreSQL itself enforces foreign keys (MATCH SIMPLE).
 */
export async function orphanedForeignKeys(db: Db): Promise<string[]> {
  const fks: any[] = await db.unsafe(`
    SELECT c.conname,
           c.conrelid::regclass::text AS child,
           c.confrelid::regclass::text AS parent,
           ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(num, ord)
                   JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num
                  ORDER BY k.ord) AS child_cols,
           ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(num, ord)
                   JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.num
                  ORDER BY k.ord) AS parent_cols
      FROM pg_constraint c
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
     ORDER BY 1`);
  const orphans: string[] = [];
  for (const fk of fks) {
    const childCols: string[] = fk.child_cols;
    const parentCols: string[] = fk.parent_cols;
    const present = childCols
      .map((c) => `c.${quoteIdent(c)} IS NOT NULL`)
      .join(" AND ");
    const matches = childCols
      .map((c, i) => `p.${quoteIdent(parentCols[i]!)} = c.${quoteIdent(c)}`)
      .join(" AND ");
    const [{ n }] = await db.unsafe(
      `SELECT count(*)::int AS n FROM ${fk.child} AS c
        WHERE ${present} AND NOT EXISTS (SELECT 1 FROM ${fk.parent} AS p WHERE ${matches})`,
    );
    if (n > 0) orphans.push(`${fk.conname} (${n})`);
  }
  return orphans;
}

export interface ReplicaRestoreOptions {
  /** A direct connection. The restore is one transaction on it. */
  sql: postgres.Sql<any>;
  backupDir: string;
  /** See RestoreOptions.allowNonEmpty. */
  allowNonEmpty?: boolean;
}

/**
 * The restore: every table in one transaction, with user triggers off for that transaction only.
 * Order: verify checksums (no writes), refuse a non-empty target, reconcile seeded configuration,
 * insert in dependency order, complete the deferred columns, leave replica mode, check for orphans,
 * then rotate cron tokens and blank app_base_url. Any failure rolls the whole restore back.
 */
export async function executeReplicaRestore(
  options: ReplicaRestoreOptions,
): Promise<RestoreResult> {
  const { sql, backupDir, allowNonEmpty = false } = options;
  const { manifest, readRows } = verifyBackup(backupDir);
  const orderedTables = [
    ...RESTORE_TABLE_ORDER.filter((t) => t in manifest.tables),
    ...Object.keys(manifest.tables).filter(
      (t) => !(RESTORE_TABLE_ORDER as readonly string[]).includes(t),
    ),
  ];
  const summary: Record<string, number> = {};
  let totalRowsRestored = 0;

  return sql.begin(async (tx) => {
    try {
      await tx.unsafe("SET LOCAL session_replication_role = replica");
    } catch (err: any) {
      throw new Error(
        `Could not enter replica mode (SET session_replication_role): ${err?.message ?? err}. ` +
          `The restore role must be allowed to set it (docs/runbooks/backup-restore.md, gate G0).`,
      );
    }
    if ((await sessionReplicationRole(tx)) !== "replica") {
      throw new Error(
        "Could not enter replica mode: session_replication_role did not change.",
      );
    }

    if (!allowNonEmpty) {
      const occupied: string[] = [];
      for (const table of orderedTables) {
        if (
          REPLICA_SEEDED_TABLES.has(table) ||
          RESTORE_EXCLUDED_TABLES.has(table)
        )
          continue;
        const [{ n }] = await tx.unsafe(
          `SELECT count(*)::int AS n FROM public.${quoteIdent(table)}`,
        );
        if (n > 0) occupied.push(`${table} (${n})`);
      }
      if (occupied.length > 0) {
        throw new Error(
          `Refusing to restore over existing data in: ${occupied.join(", ")}. ` +
            `A restore is for an empty database; pass allowNonEmpty to override.`,
        );
      }
    }

    // Migration-seeded configuration: remove the rows the backup does not contain (matched by
    // primary key). A table the backup holds no rows for keeps its seeded rows, as before.
    for (const table of REPLICA_SEEDED_TABLES) {
      if (!(table in manifest.tables) || RESTORE_EXCLUDED_TABLES.has(table))
        continue;
      const backedUp = readRows(table);
      if (backedUp.length === 0) continue;
      const pk = await primaryKeyColumns(tx, table);
      if (pk.length === 0) {
        throw new Error(
          `Seeded table ${table} has no primary key to reconcile on.`,
        );
      }
      const t = `public.${quoteIdent(table)}`;
      const match = pk
        .map((c) => `r.${quoteIdent(c)} = d.${quoteIdent(c)}`)
        .join(" AND ");
      await tx.unsafe(
        `DELETE FROM ${t} AS d
          WHERE NOT EXISTS (SELECT 1 FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb) AS r WHERE ${match})`,
        [tx.json(backedUp as any)],
      );
    }

    // Insert in dependency order, with deferred columns NULL.
    for (const table of orderedTables) {
      const rows = replicaRestoreRows(table, readRows(table));
      summary[table] = rows.length;
      if (RESTORE_EXCLUDED_TABLES.has(table)) continue;
      if (rows.length === 0) continue;

      const t = `public.${quoteIdent(table)}`;
      const pk = await primaryKeyColumns(tx, table);
      let conflict = "";
      if (pk.length > 0 && INSERT_ONLY_TABLES.has(table)) {
        conflict = `ON CONFLICT (${pk.map(quoteIdent).join(", ")}) DO NOTHING`;
      } else if (pk.length > 0 && REPLICA_SEEDED_TABLES.has(table)) {
        const others = (await columnNames(tx, table)).filter(
          (c) => !pk.includes(c),
        );
        conflict = others.length
          ? `ON CONFLICT (${pk.map(quoteIdent).join(", ")}) DO UPDATE SET ${others
              .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
              .join(", ")}`
          : `ON CONFLICT (${pk.map(quoteIdent).join(", ")}) DO NOTHING`;
      }
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows
          .slice(i, i + 500)
          .map((row) => firstPassRow(table, row));
        await tx.unsafe(
          `INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb) ${conflict}`,
          [tx.json(batch as any)],
        );
      }
      const [{ n }] = await tx.unsafe(`SELECT count(*)::int AS n FROM ${t}`);
      if (n !== rows.length) {
        throw new Error(
          `Restored row count discrepancy for ${table}: expected ${rows.length}, found ${n}`,
        );
      }
      totalRowsRestored += rows.length;
    }

    // Complete the deferred foreign-key columns, now that every referenced row exists.
    for (const table of orderedTables) {
      const deferred = DEFERRED_RESTORE_COLUMNS[table];
      if (!deferred || RESTORE_EXCLUDED_TABLES.has(table)) continue;
      const rows = readRows(table).filter((r) => needsSecondPass(table, r));
      if (rows.length === 0) continue;
      const t = `public.${quoteIdent(table)}`;
      const pk = await primaryKeyColumns(tx, table);
      const set = deferred
        .map((c) => `${quoteIdent(c)} = r.${quoteIdent(c)}`)
        .join(", ");
      const join = pk
        .map((c) => `t.${quoteIdent(c)} = r.${quoteIdent(c)}`)
        .join(" AND ");
      for (let i = 0; i < rows.length; i += 500) {
        await tx.unsafe(
          `UPDATE ${t} AS t SET ${set}
             FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb) AS r
            WHERE ${join}`,
          [tx.json(rows.slice(i, i + 500) as any)],
        );
      }
    }

    // Back to enforcing triggers and foreign keys before the checks.
    await tx.unsafe("SET LOCAL session_replication_role = origin");
    if ((await sessionReplicationRole(tx)) !== "origin") {
      throw new Error(
        "Could not leave replica mode before the post-restore checks.",
      );
    }

    const orphans = await orphanedForeignKeys(tx);
    if (orphans.length > 0) {
      throw new Error(
        `Restore left rows that point at missing rows: ${orphans.join(", ")}. Nothing was committed.`,
      );
    }

    // Post-restore hygiene: cron tokens are never the backup's, and app_base_url is blank.
    await tx.unsafe(
      "UPDATE public.cron_secrets SET token = encode(gen_random_bytes(32), 'hex')",
    );
    for (const [table, keys] of Object.entries(BLANKED_CONFIG_KEYS)) {
      for (const key of keys) {
        await tx.unsafe(
          `DELETE FROM public.${quoteIdent(table)} WHERE key = $1`,
          [key],
        );
      }
    }

    return {
      tablesRestored: orderedTables.length,
      totalRowsRestored,
      summary,
    };
  });
}

async function main() {
  const backupDirArg = process.argv[2];
  if (!backupDirArg) {
    console.error(
      "Usage: RESTORE_DATABASE_URL=... bun scripts/restore-db.ts <path_to_backup_directory>",
    );
    process.exit(1);
  }

  const backupDir = path.resolve(process.cwd(), backupDirArg);
  if (!fs.existsSync(backupDir)) {
    console.error(`Backup directory does not exist: ${backupDir}`);
    process.exit(1);
  }

  const databaseUrl = process.env.RESTORE_DATABASE_URL;
  if (!databaseUrl) {
    console.error(
      "Error: Missing RESTORE_DATABASE_URL. Use a direct Postgres connection to an empty, migrated database.",
    );
    process.exit(1);
  }

  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });

  console.log(`[Restore] Starting restore from: ${backupDir}`);

  try {
    const result = await executeReplicaRestore({ sql, backupDir });

    console.log("\n SUCCESS: Restore completed successfully.");
    console.log(`Tables restored: ${result.tablesRestored}`);
    console.log(`Total rows restored: ${result.totalRowsRestored}`);
  } catch (err: any) {
    console.error(`\n FAILED: Restore aborted with error:`, err.message || err);
    process.exit(1);
  } finally {
    await sql.end();
  }
}

if (import.meta.main || process.argv[1]?.includes("restore-db")) {
  main().catch((err) => {
    console.error("Restore script unexpected failure:", err);
    process.exit(1);
  });
}
