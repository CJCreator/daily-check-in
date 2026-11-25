/**
 * Applies all sequential SQL migrations in drizzle/migrations (0000..latest)
 * to DATABASE_URL, excluding historical Lovable squashed-sync duplicates
 * (0065..0076), and records each applied migration in drizzle.__drizzle_migrations.
 *
 * Optionally, when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set,
 * ensures the required Storage buckets exist ("branding", "employee-documents", "payslips").
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." bun scripts/migrate-supabase.ts
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";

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
  "0078_catch_up_0104_0112_schema.sql",
  "0079_reimbursements.sql",
  "0080_audit_logs_append_only.sql",
  "0081_revoke_role_guarded_and_shift_write.sql",
  "0082_last_admin_guard_unified.sql",
]);

const REQUIRED_BUCKETS: Array<{ name: string; public: boolean }> = [
  { name: "branding", public: true },
  { name: "employee-documents", public: false },
  { name: "payslips", public: false },
];

async function applyMigrations(databaseUrl: string) {
  const migrationsDir = join(process.cwd(), "drizzle", "migrations");
  const files = readdirSync(migrationsDir)
    .filter(
      (f) => /^\d{4}_.*\.sql$/.test(f) && !SQUASHED_SYNC_MIGRATIONS.has(f),
    )
    .sort();

  // 0077_scope_reference_table_reads.sql tightens policies on document_types (0090)
  // and locations (0095), so on a fresh database it must run after 0095.
  const idx0077 = files.indexOf("0077_scope_reference_table_reads.sql");
  const idx0095 = files.indexOf("0095_locations_holiday_calendars.sql");
  if (idx0077 !== -1 && idx0095 !== -1 && idx0077 < idx0095) {
    const [m0077] = files.splice(idx0077, 1);
    const newIdx0095 = files.indexOf("0095_locations_holiday_calendars.sql");
    files.splice(newIdx0095 + 1, 0, m0077!);
  }

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS drizzle;`);
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
        id SERIAL PRIMARY KEY,
        hash text NOT NULL,
        created_at bigint
      );
    `);

    const existing = await sql<{ hash: string }[]>`
      SELECT hash FROM drizzle.__drizzle_migrations
    `;
    const appliedHashes = new Set(existing.map((r) => r.hash));

    let appliedCount = 0;
    for (const file of files) {
      const content = readFileSync(join(migrationsDir, file), "utf8");
      const hash = createHash("sha256").update(content).digest("hex");
      if (appliedHashes.has(hash)) {
        continue;
      }

      console.log(`Applying ${file}...`);
      await sql.begin(async (tx) => {
        await tx.unsafe(content);
        await tx.unsafe(
          `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)`,
          [hash, Date.now()],
        );
      });
      appliedCount++;
    }

    console.log(
      `Migrations complete. Applied ${appliedCount} new migration(s) (${files.length} total).`,
    );
  } finally {
    await sql.end();
  }
}

async function ensureStorageBuckets(
  supabaseUrl: string,
  serviceRoleKey: string,
) {
  const isOpaqueKey =
    serviceRoleKey.startsWith("sb_publishable_") ||
    serviceRoleKey.startsWith("sb_secret_");
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    global: {
      fetch: (input, init) => {
        const headers = new Headers(
          typeof Request !== "undefined" && input instanceof Request
            ? input.headers
            : undefined,
        );
        if (init?.headers) {
          new Headers(init.headers).forEach((v, k) => headers.set(k, v));
        }
        if (
          isOpaqueKey &&
          headers.get("Authorization") === `Bearer ${serviceRoleKey}`
        ) {
          headers.delete("Authorization");
        }
        headers.set("apikey", serviceRoleKey);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: buckets, error: listErr } =
    await supabase.storage.listBuckets();
  if (listErr) {
    throw new Error(`Failed to list storage buckets: ${listErr.message}`);
  }
  const existingNames = new Set((buckets ?? []).map((b) => b.name));

  for (const bucket of REQUIRED_BUCKETS) {
    if (existingNames.has(bucket.name)) {
      console.log(`Storage bucket "${bucket.name}" already exists.`);
      continue;
    }
    const { error } = await supabase.storage.createBucket(bucket.name, {
      public: bucket.public,
    });
    if (error) {
      throw new Error(
        `Failed to create bucket "${bucket.name}": ${error.message}`,
      );
    }
    console.log(
      `Created storage bucket "${bucket.name}" (public=${bucket.public}).`,
    );
  }
}

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required.");
  }

  await applyMigrations(databaseUrl);

  const supabaseUrl = process.env["SUPABASE_URL"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (supabaseUrl && serviceRoleKey) {
    await ensureStorageBuckets(supabaseUrl, serviceRoleKey);
  } else {
    console.log(
      "Skipping storage bucket check (SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set).",
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
