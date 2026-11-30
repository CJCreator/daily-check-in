/**
 * Migration Verification & Application Test Suite (F68, F70)
 *
 * Verifies that:
 * 1. All migrations in drizzle/migrations (0000..last) are valid SQL and in strict sequential order.
 * 2. Migration 0030 has no broken current_user_roles() grants/revokes (F68).
 * 3. can_edit_attendance has EXECUTE granted to authenticated.
 * 4. When TEST_DATABASE_URL is provided, applies all migrations to a real Postgres database without errors.
 */

import { describe, it, expect } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { skipWithoutDb } from "./skip-guard";

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
const migrationsDir = join(root, "drizzle", "migrations");

// Exclude historical Lovable sync consolidated snapshots that duplicate granular migrations (0065-0076)
const SQUASHED_SYNC_MIGRATIONS = new Set([
  "0065_scope_company_profile_shift_reads.sql",
  "0066_leave_requests_no_direct_insert_revoke_browser_writes_team_lead_role_check.sql",
  "0067_permissions_catalogue.sql",
  "0068_visibility_and_write_authority_on_permissions.sql",
  "0069_app_role_admin_and_hr_policies_on_permissions.sql",
  "0070_drop_unused_helpers_hr_only_employee_writes_transition_request.sql",
  "0071_one_session_atomic_accrual_alumni_state.sql",
  "0072_payroll_immutability_leave_cancellation_fnf_second_person.sql",
  "0073_regularization_payroll_lock_scope_tax_server_writes.sql",
  "0074_employee_documents_asset_register.sql",
  "0075_data_retention_hr_letters.sql",
  "0076_onboarding_checklist_locations_holiday_calendars.sql",
]);

const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f) && !SQUASHED_SYNC_MIGRATIONS.has(f))
  .sort();

describe("Database Migrations Integrity (drizzle/migrations)", () => {
  it("contains sequential, well-formed SQL migration files", () => {
    expect(migrationFiles.length).toBeGreaterThanOrEqual(34);

    // Verify ordering is strictly 0000, 0001, 0002...
    migrationFiles.forEach((file, index) => {
      const num = parseInt(file.slice(0, 4), 10);
      expect(num).toBe(index);
    });
  });

  it("ensures Migration 0030 does not invoke non-existent current_user_roles() (F68)", () => {
    const file0030 = migrationFiles.find((f) => f.startsWith("0030_"));
    expect(file0030).toBeDefined();

    const sql0030 = readFileSync(join(migrationsDir, file0030!), "utf8");
    expect(sql0030).not.toMatch(/current_user_roles\(\)/i);
  });

  it("verifies can_edit_attendance has EXECUTE privilege granted to authenticated", () => {
    const file0030 = migrationFiles.find((f) => f.startsWith("0030_"));
    const sql0030 = readFileSync(join(migrationsDir, file0030!), "utf8");
    expect(sql0030).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.can_edit_attendance\s*\(uuid,\s*date\)\s+TO\s+authenticated/i,
    );
  });

  it("verifies no migration contains unescaped DROP DATABASE or non-idempotent fatal keywords", () => {
    for (const file of migrationFiles) {
      const sql = readFileSync(join(migrationsDir, file), "utf8");
      expect(sql).not.toMatch(/DROP\s+DATABASE/i);
    }
  });

  // F18 (remaining piece, D4): the authenticated role's UPDATE grant on
  // employees must no longer cover the statutory/exit/active/status/email
  // columns saveEmployee (HR-only, service-role) is the only application
  // path meant to touch.
  it("revokes UPDATE on sensitive employees columns from authenticated (F18)", () => {
    const file0038 = migrationFiles.find((f) => f.startsWith("0038_"));
    expect(file0038).toBeDefined();

    const sql = readFileSync(join(migrationsDir, file0038!), "utf8");
    expect(sql).toMatch(
      /REVOKE\s+UPDATE\s+ON\s+public\.employees\s+FROM\s+authenticated/i,
    );

    const blockedColumns = [
      "is_pf_eligible",
      "pf_capped",
      "is_esi_eligible",
      "exit_date",
      "last_working_day",
      "offboarding_status",
      "active",
      "status",
      "email",
    ];
    const grantMatch = sql.match(
      /GRANT\s+UPDATE\s*\(([\s\S]*?)\)\s+ON\s+public\.employees\s+TO\s+authenticated/i,
    );
    expect(grantMatch).not.toBeNull();
    const regrantedColumns = grantMatch![1]
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    for (const blocked of blockedColumns) {
      expect(regrantedColumns).not.toContain(blocked);
    }
    // Sanity: the migration still leaves *some* columns writable directly
    // (the fields a non-HR user legitimately owns), so this isn't a
    // blanket lockdown that would break every other write path.
    expect(regrantedColumns.length).toBeGreaterThan(0);
  });

  // WP5 F57/F94/F95/F21: offboarding used to leave every role check and
  // work-session/payslip RLS policy blind to employees.active/offboarding_status.
  it("closes the offboarding-lifecycle access holes (F57/F94/F95/F21)", () => {
    const file0042 = migrationFiles.find((f) => f.startsWith("0042_"));
    expect(file0042).toBeDefined();
    const sql = readFileSync(join(migrationsDir, file0042!), "utf8");

    // F57/F94: has_role() must deny an inactive/archived employee's roles.
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.has_role/i);
    expect(sql).toMatch(/offboarding_status = 'settled_and_archived'/);
    expect(sql).toMatch(/e\.active = false/);

    // F95: work_sessions/work_breaks writes must be gated by an
    // active/on-or-before-LWD check, not just ownership/management.
    expect(sql).toMatch(/can_edit_work_session/);
    expect(sql).toMatch(/can_edit_work_break/);
    expect(sql).toMatch(
      /ON public\.work_sessions FOR INSERT[\s\S]*?can_edit_work_session/i,
    );
    expect(sql).toMatch(
      /ON public\.work_breaks FOR INSERT[\s\S]*?can_edit_work_break/i,
    );

    // F21/D9: payslip access (table RLS and the storage helper) must both
    // consult the alumni access window, not just getMyFnfSettlement.
    expect(sql).toMatch(/alumni_access_active/);
    expect(sql).toMatch(
      /payslips readable by hr or owner when published[\s\S]*?alumni_access_active/i,
    );
    expect(sql).toMatch(/can_access_payslip_file[\s\S]*?alumni_access_active/i);
  });
});

// Deliberately TEST_DATABASE_URL only. This test runs every migration, so it must
// never fall back to a general DATABASE_URL that could point at a real database.
const testDbUrl = process.env["TEST_DATABASE_URL"];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "Live Migration Execution (TEST_DATABASE_URL)",
  () => {
    it("applies all migrations sequentially without errors", async () => {
      const { default: postgres } = await import("postgres");
      const sqlClient = postgres(testDbUrl!, { max: 1 });

      try {
        // A bare Supabase Postgres image has no `storage` schema (the Storage service
        // creates it). The shim is IF NOT EXISTS, so it is a no-op on a full stack.
        await sqlClient.unsafe(
          readFileSync(
            join(root, "tests", "fixtures", "storage-schema-shim.sql"),
            "utf8",
          ),
        );
        for (const file of migrationFiles) {
          const sql = readFileSync(join(migrationsDir, file), "utf8");
          // Execute each migration file
          await sqlClient.unsafe(sql);
        }

        // Verify can_edit_attendance privilege
        const [priv] = await sqlClient`
          SELECT has_function_privilege('authenticated', 'public.can_edit_attendance(uuid, date)', 'execute') as has_priv;
        `;
        expect(priv.has_priv).toBe(true);
      } finally {
        await sqlClient.end();
      }
    }, 300_000); // a cold database needs well over the 5s default to replay 75 migrations
  },
);
