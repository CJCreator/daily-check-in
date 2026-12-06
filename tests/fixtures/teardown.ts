/**
 * Teardown Script fully resetting state after each test run (Specification 1).
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { InMemoryTestDatabase, testDatabaseInstance } from "./test-db";

export async function teardownDatabase(
  db: InMemoryTestDatabase | SupabaseClient = testDatabaseInstance,
) {
  if (db instanceof InMemoryTestDatabase) {
    db.reset();
  } else {
    // Real Supabase client deletion order to respect FK constraints
    const tablesInOrder = [
      "clearance_checkpoints_catalog",
      "fnf_clearances",
      "fnf_settlements",
      "payslips",
      "payroll_run_overrides",
      "payroll_runs",
      "notifications",
      "leave_request_events",
      "leave_requests",
      "attendance_entries",
      "leave_balances",
      "leave_rules",
      "bulk_upload_rows",
      "bulk_upload_batches",
      "approval_chain_stages",
      "approval_chains",
      "salary_rules",
      "company_holidays",
      "manager_teams",
      "user_roles",
      "employees",
      "teams",
      "attendance_codes",
    ];

    for (const table of tablesInOrder) {
      try {
        await db
          .from(table)
          .delete()
          .neq("id", "00000000-0000-0000-0000-000000000000");
      } catch {
        // Ignore table not found or already empty errors
      }
    }
  }
}
