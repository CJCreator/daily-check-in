/**
 * Database Backup CLI
 * Exports critical attendance, payroll, employee, and configuration tables to JSON files.
 * Validates row counts against PostgREST count query and generates sha256 checksum manifest.
 * Usage: bun scripts/backup-db.ts
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { fetchAll } from "../src/lib/fetch-all";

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

async function main() {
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

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.resolve(
    process.cwd(),
    "backups",
    `backup-${timestamp}`,
  );

  console.log(`[Backup] Starting full export into: ${backupDir}`);

  try {
    const manifest = await executeBackup({
      client: supabase,
      outputDir: backupDir,
      tables: ALL_DATABASE_TABLES,
    });

    console.log("\n SUCCESS: All tables exported and verified successfully.");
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
  }
}

if (import.meta.main || process.argv[1]?.includes("backup-db")) {
  main().catch((err) => {
    console.error("Backup script unexpected failure:", err);
    process.exit(1);
  });
}
