/**
 * e2e:preflight — prove the local stack is the one we think it is, fully migrated, and seeded.
 *
 * 1. guard: the environment resolves to the local stack (hosts logged, never keys)
 * 2. schema: the ledger e2e_meta.applied_migrations equals drizzle/migrations on disk; on a
 *    mismatch the first missing migration is named with the objects it creates, then every
 *    other missing file, and the script exits 1
 * 3. (unless --schema-only) `seed-company.ts --verify` must pass
 *
 * Usage: bun --no-env-file scripts/e2e/preflight.ts [--schema-only]
 */

import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { bunArgs, loadLocalEnv } from "./local-env";
import {
  connect,
  describeMigration,
  listMigrationFiles,
  orphanedLedgerEntries,
  pendingMigrations,
  readLedger,
} from "./migrations";

export const SEED_SCRIPT = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "seed-company.ts",
);

export type SchemaReport =
  | { ok: true; applied: number }
  | {
      ok: false;
      missing: string[];
      orphaned: string[];
      firstMissing: string;
      message: string;
    };

/** Compares ledger and disk. Pure except for reading the first missing file's SQL for the object list. */
export function schemaReport(
  files: readonly string[],
  ledger: readonly string[],
): SchemaReport {
  const missing = pendingMigrations(files, ledger);
  const orphaned = orphanedLedgerEntries(files, ledger);
  if (missing.length === 0 && orphaned.length === 0) {
    return { ok: true, applied: files.length };
  }
  const firstMissing = missing[0] ?? "";
  const lines: string[] = [];
  if (missing.length > 0) {
    lines.push(`first missing migration: ${describeMigration(firstMissing)}`);
    lines.push(
      `missing from ledger (${missing.length}): ${missing.join(", ")}`,
    );
  }
  if (orphaned.length > 0) {
    lines.push(
      `in ledger but not on disk (${orphaned.length}): ${orphaned.join(", ")}`,
    );
  }
  lines.push(
    "run `bun run e2e:migrate` (gaps) or `bun run e2e:rebuild` (full reset)",
  );
  return {
    ok: false,
    missing,
    orphaned,
    firstMissing,
    message: lines.join("\n"),
  };
}

export async function checkSchema(databaseUrl: string): Promise<SchemaReport> {
  const sql = await connect(databaseUrl);
  try {
    return schemaReport(listMigrationFiles(), await readLedger(sql));
  } finally {
    await sql.end();
  }
}

/** The argv for the seed verification child (exported for the unit test). */
export function verifyCommand(): string[] {
  return ["bun", ...bunArgs(SEED_SCRIPT, ["--verify"])];
}

if (import.meta.main) {
  const schemaOnly = process.argv.includes("--schema-only");
  const { env } = loadLocalEnv();
  checkSchema(env["TEST_DATABASE_URL"]!)
    .then((report) => {
      if (!report.ok) {
        console.error(`[preflight] SCHEMA FAILED\n${report.message}`);
        process.exit(1);
      }
      console.log(
        `[preflight] schema ok: ledger matches all ${report.applied} migration files`,
      );
      if (schemaOnly) {
        console.log("[preflight] --schema-only, skipping seed:verify");
        return;
      }
      const [cmd, ...args] = verifyCommand();
      console.log(`[preflight] ${cmd} ${args.join(" ")}`);
      const res = spawnSync(cmd!, args, {
        stdio: "inherit",
        env,
        windowsHide: true,
      });
      if (res.error) {
        console.error(`[preflight] FAILED: ${res.error.message}`);
        process.exit(1);
      }
      if (res.status !== 0) {
        console.error(`[preflight] seed:verify exited ${res.status}`);
        process.exit(res.status ?? 1);
      }
      console.log("[preflight] ok");
    })
    .catch((err) => {
      console.error(
        `[preflight] FAILED: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    });
}
