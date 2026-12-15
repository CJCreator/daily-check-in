/**
 * Writes tests/fixtures/prod-schema.sql: the production `public` schema with no data, plus the list
 * of migrations production has already applied. The CI replay starts from this file and then runs
 * only the migrations production has not applied yet.
 *
 * READ-ONLY: runs `pg_dump --schema-only` and one SELECT on drizzle.__drizzle_migrations. It never
 * writes to the database and never runs a migration.
 *
 * Usage (owner, on a machine with PostgreSQL 17 client tools, so pg_dump matches the server):
 *   SNAPSHOT_DATABASE_URL="<production connection string>" bun run scripts/snapshot-prod-schema.ts
 * Use Supabase's direct connection or session pooler (port 5432). The transaction pooler (port 6543)
 * is likely to break pg_dump.
 *
 * Refuses to write if production has a recorded migration that does not match any file in the repo,
 * because that means the snapshot and the repo disagree.
 */

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import {
  MIGRATION_FILE,
  MIGRATIONS_DIR,
  SNAPSHOT_APPLIED_PREFIX,
  SNAPSHOT_PATH,
  appliedFilesFromLedger,
  listMigrationFiles,
  stripPsqlMetaCommands,
} from "./e2e/migrations";

const url = process.env["SNAPSHOT_DATABASE_URL"];
if (!url) {
  console.error(
    "Set SNAPSHOT_DATABASE_URL to the production connection string, then run this again.",
  );
  process.exit(1);
}

// 1. Structure only. No owners (they differ per project), grants kept (the tests check them).
const dump = spawnSync(
  "pg_dump",
  ["--schema-only", "--schema=public", "--no-owner", "--dbname", url],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
);
if (dump.error) {
  console.error(
    `Could not run pg_dump (${dump.error.message}). Install PostgreSQL 17 client tools and try again.`,
  );
  process.exit(1);
}
if (dump.status !== 0) {
  console.error(`pg_dump failed:\n${dump.stderr.trim()}`);
  process.exit(1);
}
const dumpText = dump.stdout;

// 2. Which migrations production has applied (its ledger stores SHA-256 hashes, not file names).
const sql = postgres(url, { max: 1, onnotice: () => {} });
let ledgerHashes: Set<string>;
try {
  const [{ tracked }] = await sql<{ tracked: boolean }[]>`
    SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS tracked
  `;
  if (!tracked) {
    console.error(
      "Production has no drizzle.__drizzle_migrations ledger, so the applied list cannot be read. Stopping.",
    );
    process.exit(1);
  }
  const rows = await sql<{ hash: string }[]>`
    SELECT hash FROM drizzle.__drizzle_migrations
  `;
  ledgerHashes = new Set(rows.map((r) => r.hash));
} finally {
  await sql.end();
}

// 3. Match ledger hashes against EVERY migration file on disk, including the ones the replay skips.
// Production may have recorded a skipped file, and that must not look like an unmatched hash.
const everyFile = readdirSync(MIGRATIONS_DIR)
  .filter((name) => MIGRATION_FILE.test(name))
  .sort()
  .map((name) => ({
    name,
    content: readFileSync(join(MIGRATIONS_DIR, name), "utf8"),
  }));
const appliedAnywhere = appliedFilesFromLedger(everyFile, ledgerHashes);
const unmatched = ledgerHashes.size - appliedAnywhere.length;
if (unmatched > 0) {
  console.error(
    `${unmatched} recorded migration(s) in production match no file in the repo (a file was edited or removed after it ran). Nothing written. Tell the developer before continuing.`,
  );
  process.exit(1);
}

// The replay's own list. Pending = what the replay will run on top of the snapshot.
const replayFiles = listMigrationFiles(MIGRATIONS_DIR);
const applied = replayFiles.filter((name) => appliedAnywhere.includes(name));
const pending = replayFiles.filter((name) => !applied.includes(name));

// 3b. Refuse to write if the dump contains anything that looks like a credential. Schema-only dumps
// skip table rows, but a hardcoded key inside a function body would still be copied into git.
const dumpBody = stripPsqlMetaCommands(dumpText);
const secretPatterns: [string, RegExp][] = [
  ["JWT", /eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{10,}/],
  ["Stripe-style live key", /sk_live_[A-Za-z0-9]{10,}/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["connection string with password", /postgres(ql)?:\/\/[^\s'"]+:[^\s'"@]+@/],
];
const secretHits = secretPatterns.filter(([, re]) => re.test(dumpBody));
if (secretHits.length > 0) {
  console.error(
    `The dump looks like it contains credentials (${secretHits.map(([name]) => name).join(", ")}). Nothing written. Remove them from the database objects before this can be committed.`,
  );
  process.exit(1);
}

// 4. Write the snapshot. The final SET restores a normal search_path, because pg_dump leaves it empty
// and the replay runs migrations on the same connection.
const header = [
  "-- Production schema snapshot: public schema, structure only, no data.",
  `-- Generated by scripts/snapshot-prod-schema.ts on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.`,
  "-- Migrations production had already applied when this was taken. The replay skips these:",
  ...applied.map((name) => `${SNAPSHOT_APPLIED_PREFIX}${name}`),
  "",
].join("\n");
const footer = `\nSELECT pg_catalog.set_config('search_path', '"$user", public, extensions', false);\n`;
writeFileSync(SNAPSHOT_PATH, header + dumpBody + footer, "utf8");

console.log(
  `Wrote ${SNAPSHOT_PATH}: ${applied.length} applied migration(s) recorded in the snapshot.`,
);
console.log(
  `${pending.length} repo migration(s) will run on top of it in the replay:`,
);
for (const name of pending) console.log(`  - ${name}`);
