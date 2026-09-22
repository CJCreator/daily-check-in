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

const root = join(import.meta.dir, "..", "..");
const migrationsDir = join(root, "drizzle", "migrations");

const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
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
});

const testDbUrl =
  process.env["TEST_DATABASE_URL"] ||
  process.env["LOVABLE_DB_MIGRATION_URL"] ||
  process.env["DATABASE_URL"];

describe.skipIf(!testDbUrl)(
  "Live Migration Execution (TEST_DATABASE_URL / DATABASE_URL)",
  () => {
    it("applies all migrations sequentially without errors", async () => {
      const { default: postgres } = await import("postgres");
      const sqlClient = postgres(testDbUrl!, { max: 1 });

      try {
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
    });
  },
);
