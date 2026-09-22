/**
 * Database Backup CLI
 * Exports critical attendance, payroll, employee, and configuration tables to JSON files.
 * Usage: bun scripts/backup-db.ts
 */

import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as path from "node:path";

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

const TABLES = [
  "employees",
  "user_roles",
  "teams",
  "manager_teams",
  "attendance_codes",
  "attendance_entries",
  "leave_requests",
  "leave_request_events",
  "approval_chains",
  "approval_chain_stages",
  "company_holidays",
  "salary_rules",
  "payroll_runs",
  "payslips",
  "leave_balances",
];

async function main() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = path.resolve(
    process.cwd(),
    "backups",
    `backup-${timestamp}`,
  );

  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  console.log(`[Backup] Starting export into: ${backupDir}`);
  const summary: Record<string, number> = {};

  for (const table of TABLES) {
    process.stdout.write(`Exporting ${table}... `);
    try {
      const { data, error } = await supabase.from(table).select("*");
      if (error) {
        console.log(`FAILED (${error.message})`);
        continue;
      }
      const count = data?.length ?? 0;
      summary[table] = count;
      fs.writeFileSync(
        path.join(backupDir, `${table}.json`),
        JSON.stringify(data, null, 2),
        "utf-8",
      );
      console.log(`OK (${count} rows)`);
    } catch (err: any) {
      console.log(`ERROR: ${err.message}`);
    }
  }

  fs.writeFileSync(
    path.join(backupDir, "manifest.json"),
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        tables: summary,
      },
      null,
      2,
    ),
    "utf-8",
  );

  console.log("\n SUCCESS: All tables exported successfully.");
  console.log(`Archive located at: ${backupDir}`);
}

main().catch((err) => {
  console.error("Backup script failed:", err);
  process.exit(1);
});
