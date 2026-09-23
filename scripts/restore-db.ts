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
 * Dependency-ordered tables for foreign key integrity
 */
export const RESTORE_TABLE_ORDER = [
  "app_config",
  "company_profile",
  "company_holidays",
  "salary_rules",
  "attendance_codes",
  "teams",
  "employees",
  "user_roles",
  "manager_teams",
  "approval_chains",
  "approval_chain_stages",
  "leave_rules",
  "work_shift_settings",
  "fnf_settings",
  "clearance_checkpoints_catalog",
  "attendance_entries",
  "work_sessions",
  "work_breaks",
  "leave_requests",
  "leave_request_events",
  "leave_balances",
  "leave_accrual_log",
  "comp_off_credits",
  "payroll_runs",
  "payroll_run_overrides",
  "payslips",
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
] as const;

export interface RestoreOptions {
  client: SupabaseClient<any, any, any>;
  backupDir: string;
}

export interface RestoreResult {
  tablesRestored: number;
  totalRowsRestored: number;
  summary: Record<string, number>;
}

export async function executeRestore(
  options: RestoreOptions,
): Promise<RestoreResult> {
  const { client, backupDir } = options;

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
    const rows: Record<string, unknown>[] = JSON.parse(
      fs.readFileSync(filePath, "utf-8"),
    );

    if (rows.length === 0) {
      summary[table] = 0;
      continue;
    }

    // Insert or upsert in batches of 500
    const BATCH_SIZE = 500;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      const res = await client.from(table).upsert(batch);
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
