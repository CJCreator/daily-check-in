import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "bun:test";

function extractSet(filePath: string): string[] {
  const src = readFileSync(resolve(process.cwd(), filePath), "utf8");
  const match = src.match(
    /SQUASHED_SYNC_MIGRATIONS(?:\s*:\s*ReadonlySet<string>)?\s*=\s*new Set\(\[([\s\S]*?)\]\)/,
  );
  if (!match?.[1]) {
    throw new Error(`Could not find SQUASHED_SYNC_MIGRATIONS in ${filePath}`);
  }
  return [...match[1].matchAll(/"([^"]+\.sql)"/g)].map((m) => m[1]!).sort();
}

describe("SQUASHED_SYNC_MIGRATIONS intentional differences", () => {
  it("pins the exact skip lists across e2e, catch-up kit, and production migrator", () => {
    const e2e = extractSet("scripts/e2e/migrations.ts");
    const catchUp = extractSet("scripts/build-prod-catch-up.ts");
    const prod = extractSet("scripts/migrate-supabase.ts");

    expect(e2e).toHaveLength(10);
    expect(catchUp).toHaveLength(12);
    expect(prod).toHaveLength(17);

    // e2e deliberately replays 0071 and 0074_employee_documents_asset_register.
    expect(catchUp.filter((f) => !e2e.includes(f))).toEqual([
      "0071_one_session_atomic_accrual_alumni_state.sql",
      "0074_employee_documents_asset_register.sql",
    ]);

    // Production also skips 0078-0082 so recorded-hash drift never replays them.
    expect(prod.filter((f) => !catchUp.includes(f))).toEqual([
      "0078_catch_up_0104_0112_schema.sql",
      "0079_reimbursements.sql",
      "0080_audit_logs_append_only.sql",
      "0081_revoke_role_guarded_and_shift_write.sql",
      "0082_last_admin_guard_unified.sql",
    ]);
  });
});
