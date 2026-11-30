/**
 * e2e:migrate — apply every drizzle migration the local ledger does not contain, in order.
 *
 * Set-based: a file numbered below the current maximum that was added later (a gap) is applied
 * too. Stops at the first failure and exits non-zero.
 *
 * Usage: bun --no-env-file scripts/e2e/migrate.ts
 */

import { loadLocalEnv } from "./local-env";
import {
  applyMigrations,
  connect,
  listMigrationFiles,
  pendingMigrations,
  readLedger,
} from "./migrations";

export async function migrateLocal(databaseUrl: string): Promise<string[]> {
  const sql = await connect(databaseUrl);
  try {
    const files = listMigrationFiles();
    const pending = pendingMigrations(files, await readLedger(sql));
    if (pending.length === 0) {
      console.log(
        `[migrate] ledger already contains all ${files.length} migration files`,
      );
      return [];
    }
    console.log(
      `[migrate] ${pending.length} of ${files.length} migration files pending`,
    );
    return await applyMigrations(sql, pending, { log: console.log });
  } finally {
    await sql.end();
  }
}

if (import.meta.main) {
  const { env } = loadLocalEnv();
  migrateLocal(env["TEST_DATABASE_URL"]!)
    .then((applied) => {
      console.log(`[migrate] done, ${applied.length} applied`);
    })
    .catch((err) => {
      console.error(
        `[migrate] FAILED: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    });
}
