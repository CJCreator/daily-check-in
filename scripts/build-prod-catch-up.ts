/**
 * Builds the production catch-up kit for migrations 0060-0098 from the repository, so it cannot drift:
 *
 *   scripts/prod-catch-up-0060-0098.sql   one atomic script that applies 0060-0098 (skipping what is applied)
 *   scripts/prod-preflight.sql            the read-only preflight (schema level and data checks)
 *
 * The migration files are copied in byte for byte. The marker list, the data checks and the wording
 * live in scripts/prod-catch-up/, and both outputs share them.
 *
 * Usage: bun scripts/build-prod-catch-up.ts
 * The unit test tests/unit/prod-catch-up-script.test.ts fails when the committed files are out of date.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const FIRST_MIGRATION = 60;
export const LAST_MIGRATION = 98;
/** The preflight reports the state of every migration from here, including the first catch-up script's range. */
export const FIRST_REPORTED_MIGRATION = 39;

export const CATCH_UP_FILE = "scripts/prod-catch-up-0060-0098.sql";
export const PREFLIGHT_FILE = "scripts/prod-preflight.sql";

export interface MigrationFile {
  number: number;
  name: string;
  sql: string;
}

export interface BuiltKit {
  catchUp: string;
  preflight: string;
  migrations: MigrationFile[];
}

const BANNER =
  "-- =====================================================================================";

function read(root: string, ...parts: string[]): string {
  return readFileSync(join(root, ...parts), "utf8");
}

function fragment(root: string, name: string): string {
  return read(root, "scripts", "prod-catch-up", name).replace(/\s+$/, "");
}

export function listMigrations(
  root: string,
  first: number,
  last: number,
): MigrationFile[] {
  const dir = join(root, "drizzle", "migrations");
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  const wanted: MigrationFile[] = [];
  for (let n = first; n <= last; n += 1) {
    const prefix = String(n).padStart(4, "0") + "_";
    const matches = files.filter((f) => f.startsWith(prefix));
    if (matches.length !== 1) {
      throw new Error(
        `Expected exactly one migration file for ${prefix}, found ${matches.length}`,
      );
    }
    const file = matches[0] as string;
    wanted.push({
      number: n,
      name: file.replace(/\.sql$/, ""),
      sql: readFileSync(join(dir, file), "utf8"),
    });
  }
  return wanted;
}

function migrationBlock(m: MigrationFile): string {
  const num = String(m.number).padStart(4, "0");
  const tag = `$cu_${num}$`;
  if (m.sql.includes(tag)) {
    throw new Error(`Migration ${m.name} contains the quoting marker ${tag}`);
  }
  const body = m.sql.endsWith("\n") ? m.sql : `${m.sql}\n`;
  return [
    BANNER,
    `-- ${m.name}`,
    BANNER,
    "DO $cu$",
    "BEGIN",
    `  IF (SELECT s.state FROM pg_temp.cu_state s WHERE s.mig = ${m.number}) = 'applied' THEN`,
    `    RAISE NOTICE '${m.name}: already applied, skipped';`,
    "    RETURN;",
    "  END IF;",
    `  EXECUTE ${tag}`,
    `${body}${tag};`,
    `  RAISE NOTICE '${m.name}: applied';`,
    "END",
    "$cu$;",
    "",
  ].join("\n");
}

function journalWhen(root: string): Map<string, number> {
  const journal = JSON.parse(
    read(root, "drizzle", "migrations", "meta", "_journal.json"),
  ) as {
    entries: { tag: string; when: number }[];
  };
  return new Map(journal.entries.map((e) => [e.tag, e.when]));
}

function trackerRows(root: string, migrations: MigrationFile[]): string {
  const when = journalWhen(root);
  const rows: string[] = [];
  for (const m of migrations) {
    const at = when.get(m.name);
    if (at === undefined) continue;
    const hash = createHash("sha256").update(m.sql).digest("hex");
    rows.push(`    ('${hash}', ${at}${rows.length === 0 ? "::bigint" : ""})`);
  }
  if (rows.length === 0) {
    // Keep the VALUES list well-typed when no migration in the range has a journal entry.
    return "    ('', 0::bigint) -- nothing to record: the journal lists none of these migrations";
  }
  return rows.join(",\n");
}

function titleRows(migrations: MigrationFile[]): string {
  return migrations.map((m) => `    (${m.number}, '${m.name}')`).join(",\n");
}

function fill(template: string, values: Record<string, string>): string {
  // One pass over the template, so text that is inserted is never searched for placeholders.
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`Unfilled placeholder {{${key}}}`);
    return value;
  });
}

export function build(root: string): BuiltKit {
  const migrations = listMigrations(root, FIRST_MIGRATION, LAST_MIGRATION);
  const reported = listMigrations(
    root,
    FIRST_REPORTED_MIGRATION,
    LAST_MIGRATION,
  );

  const helpers = fragment(root, "helpers.sql");
  const levels = fill(fragment(root, "levels.sql"), {
    MARKERS: fragment(root, "markers.sql"),
  });
  const checksEngine = fill(fragment(root, "checks-engine.sql"), {
    CHECKS: fragment(root, "checks.sql"),
  });

  const common = {
    HELPERS: helpers,
    LEVELS: levels,
    CHECKS_ENGINE: checksEngine,
  };

  const preflight = fill(
    read(root, "scripts", "prod-catch-up", "preflight.tpl.sql"),
    {
      ...common,
      TITLES: titleRows(reported),
    },
  );

  const catchUp = fill(
    read(root, "scripts", "prod-catch-up", "catch-up.tpl.sql"),
    {
      ...common,
      MIGRATIONS: migrations.map(migrationBlock).join("\n"),
      TRACKER_ROWS: trackerRows(root, migrations),
    },
  );

  return { catchUp, preflight, migrations };
}

if (import.meta.main) {
  const root = join((import.meta as ImportMeta & { dir: string }).dir, "..");
  const kit = build(root);
  writeFileSync(join(root, CATCH_UP_FILE), kit.catchUp);
  writeFileSync(join(root, PREFLIGHT_FILE), kit.preflight);
  console.log(
    `Wrote ${CATCH_UP_FILE} (${kit.catchUp.length} bytes, ${kit.migrations.length} migrations) and ${PREFLIGHT_FILE} (${kit.preflight.length} bytes).`,
  );
}
