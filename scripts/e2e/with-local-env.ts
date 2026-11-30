/**
 * Run any command under the guarded local-stack environment.
 *
 * Usage: bun --no-env-file scripts/e2e/with-local-env.ts <cmd> [args...]
 *   e.g. bun --no-env-file scripts/e2e/with-local-env.ts bun --no-env-file scripts/seed-company.ts --dry-run
 *        bun --no-env-file scripts/e2e/with-local-env.ts playwright test tests/e2e-seeded
 *
 * The child inherits stdio and its exit code is propagated. The guard refuses (exit 1, naming the
 * variable) before the command starts if anything points at a non-local host.
 */

import { spawnSync } from "node:child_process";

import { loadLocalEnv } from "./local-env";

if (import.meta.main) {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) {
    console.error("usage: with-local-env.ts <cmd> [args...]");
    process.exit(2);
  }
  const { env } = loadLocalEnv();
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    env,
    windowsHide: true,
  });
  if (res.error) {
    console.error(
      `[with-local-env] could not start ${cmd}: ${res.error.message}`,
    );
    process.exit(1);
  }
  process.exit(res.status ?? 1);
}
