/**
 * REQ-003 (local-only guard), REQ-004 AC-1 (ledger vs disk), REQ-005 (ordered replay) and the
 * set-based e2e:migrate rule, proven on the pure parts of scripts/e2e without a database or the
 * Supabase CLI. The database-backed half is CHK-QA-001-REBUILD.
 */
import { setDefaultTimeout } from "bun:test";

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  BLANKED_VARS,
  GUARDED_URL_VARS,
  LocalEnvError,
  UNSET_VARS,
  buildLocalEnv,
  bunArgs,
  formatSummary,
  isLocalUrl,
  parseStatusEnv,
} from "../../scripts/e2e/local-env";
import {
  extractCreatedObjects,
  orphanedLedgerEntries,
  pendingMigrations,
} from "../../scripts/e2e/migrations";
import { schemaReport } from "../../scripts/e2e/preflight";
import { SEED_FLAGS, seedCommand } from "../../scripts/e2e/seed";
import { verifyCommand } from "../../scripts/e2e/preflight";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

const root = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);

// Fake keys: unique strings so a leak into any log line is detectable.
const ANON = "fake-publishable-key-7f3a9c";
const SERVICE = "fake-service-role-key-2b8e1d";
const REMOTE_API = "https://hphsehdynimpbrsciekl.supabase.co";
const REMOTE_DB =
  "postgresql://postgres.hphsehdynimpbrsciekl:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";
const LOCAL_DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const STATUS_TEXT = [
  "Stopped services: [supabase_inbucket_x supabase_realtime_x]",
  `ANON_KEY="${ANON}"`,
  'API_URL="http://127.0.0.1:54321"',
  `DB_URL="${LOCAL_DB}"`,
  'GRAPHQL_URL="http://127.0.0.1:54321/graphql/v1"',
  'JWT_SECRET="fake-jwt-secret"',
  `PUBLISHABLE_KEY="${ANON}"`,
  `SERVICE_ROLE_KEY="${SERVICE}"`,
  'STORAGE_S3_URL="http://127.0.0.1:54321/storage/v1/s3"',
  "A new version of Supabase CLI is available: v2.122.0",
].join("\n");

const status = parseStatusEnv(STATUS_TEXT);

function refusal(base: Record<string, string | undefined>): LocalEnvError {
  try {
    buildLocalEnv(status, base);
  } catch (err) {
    if (err instanceof LocalEnvError) return err;
    throw err;
  }
  throw new Error("expected buildLocalEnv to refuse");
}

describe("parseStatusEnv", () => {
  it('reads KEY="value" lines and ignores notices', () => {
    expect(status["API_URL"]).toBe("http://127.0.0.1:54321");
    expect(status["DB_URL"]).toBe(LOCAL_DB);
    expect(status["SERVICE_ROLE_KEY"]).toBe(SERVICE);
    expect(Object.keys(status)).not.toContain("Stopped");
    expect(Object.keys(status)).not.toContain("A");
  });
});

describe("isLocalUrl", () => {
  it("accepts only 127.0.0.1 and localhost hosts", () => {
    expect(isLocalUrl("http://127.0.0.1:54321")).toBe(true);
    expect(isLocalUrl("http://localhost:54321")).toBe(true);
    expect(
      isLocalUrl("postgresql://postgres:postgres@localhost:54322/postgres"),
    ).toBe(true);
    expect(isLocalUrl(REMOTE_API)).toBe(false);
    expect(isLocalUrl(REMOTE_DB)).toBe(false);
    expect(isLocalUrl("http://127.0.0.1.evil.example")).toBe(false);
    expect(isLocalUrl("http://localhost.example.com")).toBe(false);
    expect(isLocalUrl("not a url")).toBe(false);
  });
});

describe("REQ-003 AC-1: a non-local URL anywhere refuses and names the variable", () => {
  for (const variable of GUARDED_URL_VARS) {
    it(`refuses when ${variable} is remote`, () => {
      const url =
        variable.includes("DATABASE") || variable.includes("DB")
          ? REMOTE_DB
          : REMOTE_API;
      const err = refusal({ [variable]: url });
      expect(err.variable).toBe(variable);
      expect(err.message).toContain(variable);
      // the host is named so the operator can see what the shell is pointed at
      expect(err.message).toMatch(/hphsehdynimpbrsciekl|pooler\.supabase\.com/);
      // the credential part of a connection string is never echoed
      expect(err.message).not.toContain(":pw@");
    });
  }

  it("refuses when the stack's own API_URL or DB_URL is remote", () => {
    const remoteStatus = { ...status, API_URL: REMOTE_API };
    expect(() => buildLocalEnv(remoteStatus, {})).toThrow(/API_URL/);
    const remoteDb = { ...status, DB_URL: REMOTE_DB };
    expect(() => buildLocalEnv(remoteDb, {})).toThrow(/DB_URL/);
  });

  it("refuses when supabase status reports no service-role key (nothing to run against)", () => {
    const { SERVICE_ROLE_KEY: _omit, ...noKey } = status;
    expect(() => buildLocalEnv(noKey, {})).toThrow(/SERVICE_ROLE_KEY/);
  });
});

describe("REQ-003 AC-2: LOVABLE_DB_MIGRATION_URL remote with DATABASE_URL local still refuses", () => {
  it("names LOVABLE_DB_MIGRATION_URL, so e2e:seed never starts the seed", () => {
    const err = refusal({
      DATABASE_URL: LOCAL_DB,
      LOVABLE_DB_MIGRATION_URL: REMOTE_DB,
    });
    expect(err.variable).toBe("LOVABLE_DB_MIGRATION_URL");
  });

  it("also refuses the reverse (DATABASE_URL remote, migration URL local)", () => {
    const err = refusal({
      DATABASE_URL: REMOTE_DB,
      LOVABLE_DB_MIGRATION_URL: LOCAL_DB,
    });
    expect(err.variable).toBe("DATABASE_URL");
  });
});

describe("REQ-003 AC-4: a local stack passes and the environment is pinned", () => {
  const base = {
    PATH: "/usr/bin",
    DATABASE_URL: LOCAL_DB,
    LOVABLE_DB_MIGRATION_URL: LOCAL_DB,
    SUPABASE_URL: "http://localhost:54321",
    ZOHO_CLIQ_WEBHOOK_URL: "https://cliq.zoho.com/hooks/x",
    CRON_HEARTBEAT_URL: "https://hc-ping.com/x",
    SUPABASE_SERVICE_ROLE_KEY: "stale-key-from-shell",
  };
  const local = buildLocalEnv(status, base);

  it("exports the local API, keys and database URL from supabase status", () => {
    expect(local.env["SUPABASE_URL"]).toBe("http://127.0.0.1:54321");
    expect(local.env["VITE_SUPABASE_URL"]).toBe("http://127.0.0.1:54321");
    expect(local.env["SUPABASE_PUBLISHABLE_KEY"]).toBe(ANON);
    expect(local.env["VITE_SUPABASE_PUBLISHABLE_KEY"]).toBe(ANON);
    expect(local.env["SUPABASE_SERVICE_ROLE_KEY"]).toBe(SERVICE);
    expect(local.env["TEST_DATABASE_URL"]).toBe(LOCAL_DB);
    expect(local.env["PATH"]).toBe("/usr/bin");
  });

  it("unsets DATABASE_URL and LOVABLE_DB_MIGRATION_URL even when they were local", () => {
    for (const variable of UNSET_VARS) {
      expect(variable in local.env).toBe(false);
    }
  });

  it("blanks the outbound webhook variables", () => {
    for (const variable of BLANKED_VARS) {
      expect(local.env[variable]).toBe("");
    }
  });

  it("logs the local API and DB hosts and never a key value", () => {
    const line = formatSummary(local.summary);
    expect(line).toContain("127.0.0.1:54321");
    expect(line).toContain("127.0.0.1:54322");
    expect(line).not.toContain(ANON);
    expect(line).not.toContain(SERVICE);
    expect(line).not.toContain("postgres:postgres");
    expect(JSON.stringify(local.summary)).not.toMatch(
      /fake-|secret|postgres:postgres/,
    );
  });

  it("falls back to ANON_KEY when PUBLISHABLE_KEY is absent (older CLI output)", () => {
    const { PUBLISHABLE_KEY: _omit, ...older } = status;
    expect(buildLocalEnv(older, {}).env["SUPABASE_PUBLISHABLE_KEY"]).toBe(ANON);
  });
});

describe("REQ-003 AC-3: no e2e script reads or writes .env", () => {
  const e2eDir = join(root, "scripts", "e2e");
  const e2eSources = readdirSync(e2eDir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => [f, readFileSync(join(e2eDir, f), "utf8")] as const);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };

  it("every package.json e2e:* script starts bun with --no-env-file", () => {
    const e2eScripts = Object.entries(pkg.scripts).filter(([name]) =>
      name.startsWith("e2e:"),
    );
    expect(e2eScripts.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        "e2e:rebuild",
        "e2e:migrate",
        "e2e:seed",
        "e2e:preflight",
      ]),
    );
    for (const [name, command] of e2eScripts) {
      expect(command, name).toMatch(
        /^bun --no-env-file scripts\/e2e\/[\w-]+\.ts$/,
      );
    }
  });

  it("child bun processes (seed, verify) are started with --no-env-file", () => {
    expect(bunArgs("x.ts")[0]).toBe("--no-env-file");
    const seed = seedCommand(["--dry-run"]);
    expect(seed[0]).toBe("bun");
    expect(seed[1]).toBe("--no-env-file");
    expect(seed).toContain("--with-test-personas");
    expect(seed[seed.length - 1]).toBe("--dry-run");
    expect(SEED_FLAGS).toContain("--with-test-personas");
    const verify = verifyCommand();
    expect(verify.slice(0, 2)).toEqual(["bun", "--no-env-file"]);
    expect(verify[verify.length - 1]).toBe("--verify");
  });

  it("no script under scripts/e2e references a .env file or a dotenv loader", () => {
    expect(e2eSources.length).toBeGreaterThanOrEqual(6);
    for (const [file, text] of e2eSources) {
      const code = text
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/["'`][^"'`\n]*\.env(?:\.[\w-]+)?["'`]/);
      expect(code, file).not.toMatch(/dotenv|Bun\.env\b|--env-file=/);
      expect(code, file).not.toMatch(/writeFile|appendFile/);
    }
  });
});

describe("REQ-004 AC-1: preflight names the first missing migration and its objects", () => {
  const onDisk = readdirSync(join(root, "drizzle", "migrations"))
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();

  it("passes when the ledger equals the files on disk", () => {
    const report = schemaReport(onDisk, [...onDisk].reverse());
    expect(report.ok).toBe(true);
  });

  it("fails naming the first missing migration and the objects it creates", () => {
    const ledger = onDisk.filter((f) => !f.startsWith("0000_"));
    const report = schemaReport(onDisk, ledger);
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.firstMissing).toBe(onDisk[0]!);
    expect(report.message).toContain(onDisk[0]!);
    // 0000_attendance_phase1 creates the core tables
    expect(report.message).toMatch(/table public\.employees/i);
    expect(report.missing).toEqual([onDisk[0]!]);
  });

  it("lists every missing migration, first one first, and ledger entries no longer on disk", () => {
    const ledger = onDisk
      .filter((f) => !/^00(05|42|98)_/.test(f))
      .concat("0999_ghost.sql");
    const report = schemaReport(onDisk, ledger);
    expect(report.ok).toBe(false);
    if (report.ok) return;
    expect(report.missing.map((f) => f.slice(0, 4))).toEqual([
      "0005",
      "0042",
      "0098",
    ]);
    expect(report.firstMissing.slice(0, 4)).toBe("0005");
    expect(report.orphaned).toEqual(["0999_ghost.sql"]);
    expect(report.message).toContain("0999_ghost.sql");
  });

  it("extracts created objects from SQL", () => {
    const sql = `
      CREATE SCHEMA IF NOT EXISTS e2e_meta;
      create table if not exists public.employees (id uuid);
      CREATE OR REPLACE FUNCTION public.has_role(uuid, text) RETURNS boolean AS $$ SELECT true $$ LANGUAGE sql;
      CREATE UNIQUE INDEX employees_email_idx ON public.employees (email);
      CREATE POLICY "employees read own" ON public.employees FOR SELECT USING (true);
      CREATE TYPE public.app_role AS ENUM ('employee');
      CREATE TRIGGER trg BEFORE INSERT ON public.employees FOR EACH ROW EXECUTE FUNCTION public.f();
      -- not a creation: ALTER TABLE public.employees ADD COLUMN x int;
    `;
    expect(extractCreatedObjects(sql)).toEqual([
      { kind: "SCHEMA", name: "e2e_meta" },
      { kind: "TABLE", name: "public.employees" },
      { kind: "FUNCTION", name: "public.has_role" },
      { kind: "INDEX", name: "employees_email_idx" },
      { kind: "POLICY", name: "employees read own" },
      { kind: "TYPE", name: "public.app_role" },
      { kind: "TRIGGER", name: "trg" },
    ]);
  });
});

describe("REQ-005 / e2e:migrate: ordered, set-based pending list", () => {
  const files = ["0000_a.sql", "0001_b.sql", "0002_c.sql", "0003_d.sql"];

  it("on an empty ledger every file is pending, 0000 first", () => {
    expect(pendingMigrations([...files].reverse(), [])).toEqual(files);
  });

  it("a gap below the current maximum is still applied", () => {
    expect(
      pendingMigrations(files, ["0000_a.sql", "0002_c.sql", "0003_d.sql"]),
    ).toEqual(["0001_b.sql"]);
  });

  it("a gap and a new tail are applied together in order", () => {
    expect(pendingMigrations(files, ["0000_a.sql", "0002_c.sql"])).toEqual([
      "0001_b.sql",
      "0003_d.sql",
    ]);
  });

  it("nothing is pending when the ledger is complete", () => {
    expect(pendingMigrations(files, files)).toEqual([]);
    expect(orphanedLedgerEntries(files, files)).toEqual([]);
  });
});
