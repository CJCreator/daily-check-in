/**
 * e2e:seed — run scripts/seed-company.ts against the local stack only.
 *
 * The guarded environment has no DATABASE_URL / LOVABLE_DB_MIGRATION_URL, so the seed takes its
 * `supabase_client` path (service-role client against the local API). The child bun runs with
 * --no-env-file so it cannot pick up the hosted project's credentials from .env.
 *
 * `--with-test-personas` (BE-001) is always passed; extra arguments are forwarded, so
 * `bun run e2e:seed -- --dry-run` works.
 *
 * Usage: bun --no-env-file scripts/e2e/seed.ts [seed-company args...]
 */

import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { bunArgs, loadLocalEnv } from "./local-env";

export const SEED_SCRIPT = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "seed-company.ts",
);
export const SEED_FLAGS = ["--with-test-personas"] as const;

/** The argv for the child seed process (exported for the unit test). */
export function seedCommand(extra: readonly string[] = []): string[] {
  return ["bun", ...bunArgs(SEED_SCRIPT, [...SEED_FLAGS, ...extra])];
}

if (import.meta.main) {
  const { env } = loadLocalEnv();
  const [cmd, ...args] = seedCommand(process.argv.slice(2));
  console.log(`[seed] ${cmd} ${args.join(" ")}`);
  const res = spawnSync(cmd!, args, {
    stdio: "inherit",
    env,
    windowsHide: true,
  });
  if (res.error) {
    console.error(`[seed] FAILED: ${res.error.message}`);
    process.exit(1);
  }
  process.exit(res.status ?? 1);
}
