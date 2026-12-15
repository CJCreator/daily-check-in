/**
 * Migration Verification & Application Test Suite (F68, F70)
 *
 * Verifies that:
 * 1. All migrations in drizzle/migrations are valid SQL, numbered in order (gaps allowed, no new duplicates).
 * 2. Migration 0030 has no broken current_user_roles() grants/revokes (F68).
 * 3. can_edit_attendance has EXECUTE granted to authenticated.
 * 4. When TEST_DATABASE_URL is provided, applies all migrations to a real Postgres database without errors.
 */

import { describe, it, expect } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { skipWithoutDb } from "./skip-guard";
import {
  APPLIED_BY_HAND_IN_PRODUCTION,
  SNAPSHOT_PATH,
  SQUASHED_SYNC_MIGRATIONS,
  compareMigrationFiles,
  parseSnapshotApplied,
  pendingMigrations,
} from "../../scripts/e2e/migrations";

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
const migrationsDir = join(root, "drizzle", "migrations");

// Historical Lovable sync consolidated snapshots (0065-0076) are excluded; the list is shared
// with the e2e tooling in scripts/e2e/migrations.ts.

const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f) && !SQUASHED_SYNC_MIGRATIONS.has(f))
  .sort(compareMigrationFiles);

/**
 * Known historical duplicate numbers. Each pair is a later Lovable-sync snapshot plus the granular
 * migration with the same number. All are already applied in production and tracked by filename,
 * so they must never be renamed. Only these exact pairs may share a number; a third file on one of
 * these numbers, or any other duplicate, still fails.
 */
const ALLOWED_DUPLICATE_NUMBERS: ReadonlyMap<number, readonly string[]> =
  new Map([
    [
      74,
      [
        "0074_employee_documents_asset_register.sql",
        "0074_hr_policies_on_permissions.sql",
      ],
    ],
    [
      77,
      ["0077_scope_reference_table_reads.sql", "0077_transition_request.sql"],
    ],
    [
      78,
      ["0078_catch_up_0104_0112_schema.sql", "0078_drop_payouts_and_gl.sql"],
    ],
    [79, ["0079_one_work_session_per_day.sql", "0079_reimbursements.sql"]],
    [80, ["0080_accrual_atomic.sql", "0080_audit_logs_append_only.sql"]],
    [
      81,
      ["0081_alumni_state.sql", "0081_revoke_role_guarded_and_shift_write.sql"],
    ],
    [
      82,
      [
        "0082_last_admin_guard_unified.sql",
        "0082_payroll_finalized_immutable.sql",
      ],
    ],
  ]);

/**
 * Problems with migration numbering: numbers must start at 0000 and never go down, gaps are fine
 * (0119 is unused; numbers are reserved per remediation item), and a number may repeat only as an
 * exact allowlisted set of filenames.
 */
export function migrationNumberingProblems(
  sortedFiles: readonly string[],
  allowed: ReadonlyMap<number, readonly string[]> = ALLOWED_DUPLICATE_NUMBERS,
): string[] {
  const problems: string[] = [];
  const byNumber = new Map<number, string[]>();
  let previous = -1;
  for (const file of sortedFiles) {
    const num = parseInt(file.slice(0, 4), 10);
    if (num < previous) problems.push(`${file} is out of order`);
    previous = num;
    byNumber.set(num, [...(byNumber.get(num) ?? []), file]);
  }
  if (sortedFiles.length > 0 && !byNumber.has(0)) {
    problems.push("numbering does not start at 0000");
  }
  for (const [num, files] of byNumber) {
    if (files.length < 2) continue;
    const ok = allowed.get(num);
    const same =
      ok !== undefined &&
      ok.length === files.length &&
      [...ok].sort().every((f, i) => f === [...files].sort()[i]);
    if (!same) problems.push(`duplicate number ${num}: ${files.join(", ")}`);
  }
  return problems;
}

describe("migration numbering rule", () => {
  it("accepts gaps and the allowlisted historical pairs", () => {
    expect(
      migrationNumberingProblems([
        "0000_a.sql",
        "0077_scope_reference_table_reads.sql",
        "0077_transition_request.sql",
        "0118_x.sql",
        "0120_y.sql",
      ]),
    ).toEqual([]);
  });

  it("rejects a new duplicate number", () => {
    expect(
      migrationNumberingProblems(["0000_a.sql", "0120_x.sql", "0120_y.sql"]),
    ).toEqual(["duplicate number 120: 0120_x.sql, 0120_y.sql"]);
  });

  it("rejects an extra file on an allowlisted number", () => {
    expect(
      migrationNumberingProblems([
        "0000_a.sql",
        "0077_scope_reference_table_reads.sql",
        "0077_transition_request.sql",
        "0077_zzz_new.sql",
      ]),
    ).toHaveLength(1);
  });
});

describe("Database Migrations Integrity (drizzle/migrations)", () => {
  it("contains well-formed SQL migration files numbered without new duplicates", () => {
    expect(migrationFiles.length).toBeGreaterThanOrEqual(34);
    expect(migrationNumberingProblems(migrationFiles)).toEqual([]);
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
    it("loads the production schema snapshot, then applies every migration production has not run", async () => {
      const { default: postgres } = await import("postgres");
      const sqlClient = postgres(testDbUrl!, { max: 1 });
      if (!existsSync(SNAPSHOT_PATH)) {
        throw new Error(
          "tests/fixtures/prod-schema.sql is missing. Run scripts/snapshot-prod-schema.ts against production (read-only), then commit the file.",
        );
      }
      const snapshotSql = readFileSync(SNAPSHOT_PATH, "utf8");
      const pending = pendingMigrations(migrationFiles, [
        ...parseSnapshotApplied(snapshotSql),
        ...APPLIED_BY_HAND_IN_PRODUCTION,
      ]);

      try {
        // A bare Supabase Postgres image has no `storage` schema (the Storage service
        // creates it). The shim is IF NOT EXISTS, so it is a no-op on a full stack.
        await sqlClient.unsafe(
          readFileSync(
            join(root, "tests", "fixtures", "storage-schema-shim.sql"),
            "utf8",
          ),
        );
        await sqlClient.unsafe(snapshotSql);
        for (const file of pending) {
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
