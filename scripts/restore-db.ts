/**
 * Database Restore CLI
 * Verifies sha256 checksums from backup manifest and restores tables in dependency order.
 * Usage: bun scripts/restore-db.ts <path-to-backup-dir>
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import type { BackupManifest } from "./backup-db";

/**
 * Dependency-ordered tables for foreign key integrity: every table comes after the tables it
 * references. Columns that reference *forward* (a cycle, or a self-reference) are listed in
 * DEFERRED_RESTORE_COLUMNS and restored in a second pass. tests/integration/real-db-backup-coverage
 * checks this order against the live schema, so a new table or foreign key cannot slip past it.
 */
/** Tables restored with ON CONFLICT DO NOTHING because a trigger refuses UPDATE on them. */
export const INSERT_ONLY_TABLES: ReadonlySet<string> = new Set(["audit_logs"]);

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

export async function executeRestore(
  options: RestoreOptions,
): Promise<RestoreResult> {
  const { client, backupDir, allowNonEmpty = false } = options;

  const manifestPath = path.join(backupDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifest not found in backup directory: ${manifestPath}`);
  }

  const manifest: BackupManifest = JSON.parse(
    fs.readFileSync(manifestPath, "utf-8"),
  );

  // Phase 1: Verify checksums of all tables before any mutations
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

  const summary: Record<string, number> = {};
  let totalRowsRestored = 0;

  const manifestTables = Object.keys(manifest.tables);
  const readRows = (table: string): Row[] => {
    const meta = manifest.tables[table]!;
    return JSON.parse(
      fs.readFileSync(
        path.join(backupDir, meta.file || `${table}.json`),
        "utf-8",
      ),
    );
  };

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
    const meta = manifest.tables[table];
    const filePath = path.join(backupDir, meta.file || `${table}.json`);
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

async function main() {
  const backupDirArg = process.argv[2];
  if (!backupDirArg) {
    console.error(
      "Usage: bun scripts/restore-db.ts <path_to_backup_directory>",
    );
    process.exit(1);
  }

  const backupDir = path.resolve(process.cwd(), backupDirArg);
  if (!fs.existsSync(backupDir)) {
    console.error(`Backup directory does not exist: ${backupDir}`);
    process.exit(1);
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "Error: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.",
    );
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  console.log(`[Restore] Starting restore from: ${backupDir}`);

  try {
    const result = await executeRestore({
      client: supabase,
      backupDir,
    });

    console.log("\n SUCCESS: Restore completed successfully.");
    console.log(`Tables restored: ${result.tablesRestored}`);
    console.log(`Total rows restored: ${result.totalRowsRestored}`);
  } catch (err: any) {
    console.error(`\n FAILED: Restore aborted with error:`, err.message || err);
    process.exit(1);
  }
}

if (import.meta.main || process.argv[1]?.includes("restore-db")) {
  main().catch((err) => {
    console.error("Restore script unexpected failure:", err);
    process.exit(1);
  });
}
