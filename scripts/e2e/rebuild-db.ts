/**
 * e2e:rebuild — reset the local Docker Supabase stack and replay every migration 0000..latest.
 *
 * 1. guard: environment must resolve to the local stack (local-env.ts)
 * 2. `supabase db reset --local` (empty Supabase database)
 * 3. apply drizzle/migrations/NNNN_*.sql in order, recording each in e2e_meta.applied_migrations
 *
 * Exits non-zero on the first failure.
 *
 * Usage: bun --no-env-file scripts/e2e/rebuild-db.ts
 */

import { spawnSync } from "node:child_process";

import { loadLocalEnv } from "./local-env";
import { migrateLocal } from "./migrate";

function resetLocalStack(env: Record<string, string>): void {
  console.log("[rebuild] supabase db reset --local");
  const res = spawnSync("supabase", ["db", "reset", "--local"], {
    stdio: "inherit",
    env,
    windowsHide: true,
  });
  if (res.error) {
    console.error(
      `[rebuild] FAILED: could not run supabase: ${res.error.message}`,
    );
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`[rebuild] FAILED: supabase db reset exited ${res.status}`);
    process.exit(res.status ?? 1);
  }
}

if (import.meta.main) {
  const { env } = loadLocalEnv();
  resetLocalStack(env);
  migrateLocal(env["TEST_DATABASE_URL"]!)
    .then((applied) => {
      console.log(`[rebuild] done, ${applied.length} migrations applied`);
    })
    .catch((err) => {
      console.error(
        `[rebuild] FAILED: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    });
}
