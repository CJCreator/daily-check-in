/**
 * Guard against drift between the permission matrix in src/lib/permissions.ts and the database
 * grants: the seed in drizzle/migrations/0068_permissions_catalogue.sql plus every later migration
 * that inserts into public.role_permissions (0082 payroll.publish, 0114 the admin set, ...).
 */
import { setDefaultTimeout } from "bun:test";

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PERMISSIONS,
  ROLE_KEYS,
  ROLE_PERMISSIONS,
  scopeCovers,
  widestScope,
} from "../../src/lib/permissions";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

const MIGRATIONS_DIR = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
);
const MIGRATION_PATH = join(MIGRATIONS_DIR, "0068_permissions_catalogue.sql");
const MIGRATION_FILE = /^\d{4}_.*\.sql$/;

function readMigration(): string {
  if (!existsSync(MIGRATION_PATH)) {
    throw new Error(
      `Migration 0068 not found at ${MIGRATION_PATH}. ` +
        "The permissions catalogue migration must exist before this test can pass.",
    );
  }
  return readFileSync(MIGRATION_PATH, "utf8");
}

/**
 * Returns the value rows of an `INSERT INTO <table>` statement: every line from the header
 * up to and including the first line that ends with `;`.
 */
function insertRows(sql: string, header: string): string[] {
  const lines = sql.split("\n");
  const start = lines.findIndex((line) => line.includes(header));
  if (start === -1) {
    throw new Error(`Statement "${header}" not found in migration 0068`);
  }
  const rows: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    rows.push(line);
    if (line.endsWith(";")) break;
  }
  return rows;
}

const ROLE_PERM_ROW = /^\('([^']+)',\s*'([^']+)',\s*'([^']+)'\)[,;]$/;
const PERMISSION_ROW = /^\('([^']+)',\s*'(?:[^']|'')*'\)[,;]$/;

/**
 * The SQL that runs at migration time: comments and dollar-quoted bodies (function code) are
 * removed, string literals are kept. A rollback recipe in a comment is therefore not a grant.
 */
function executableSql(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end;
      continue;
    }
    if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    const ch = sql[i];
    if (ch === "'" || ch === '"') {
      // A string literal or a quoted identifier; a doubled quote is an escaped one.
      let end = i + 1;
      while (end < sql.length) {
        if (sql[end] === ch && sql[end + 1] === ch) end += 2;
        else if (sql[end] === ch) break;
        else end++;
      }
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const tag =
      ch === "$"
        ? /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 64))
        : null;
    if (tag) {
      const end = sql.indexOf(tag[0], i + tag[0].length);
      i = end === -1 ? sql.length : end + tag[0].length;
      out += " ";
      continue;
    }
    out += sql[i];
    i++;
  }
  return out;
}

const INSERT_GRANTS =
  /INSERT\s+INTO\s+(?:public\.)?role_permissions\b([\s\S]*?);/gi;
const OTHER_GRANT_WRITE =
  /\b(?:DELETE\s+FROM|UPDATE|TRUNCATE(?:\s+TABLE)?|COPY)\s+(?:ONLY\s+)?(?:public\.)?role_permissions\b/i;
const GRANT_TUPLE = /\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g;

/**
 * The role -> permission -> scope grants after applying every migration in order, as
 * `role|permission|scope` strings. Throws on a statement form it does not understand, so a new kind
 * of grant change cannot slip past this test unnoticed.
 */
function migratedGrants(): string[] {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => MIGRATION_FILE.test(f))
    .sort();
  const grants = new Map<string, string>();
  // The Lovable sync re-adds some migrations under a second number (for example 0067 and 0068
  // permissions_catalogue) with the same statements and different comments. A file whose
  // executable SQL matches one already read is that copy, not a second set of grants.
  const seen = new Set<string>();
  for (const file of files) {
    const sql = executableSql(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    const normalised = sql.replace(/\s+/g, " ").trim();
    if (seen.has(normalised)) continue;
    seen.add(normalised);
    if (OTHER_GRANT_WRITE.test(sql)) {
      throw new Error(
        `${file} changes role_permissions with a statement this test does not read. ` +
          "Extend migratedGrants() so the matrix check still covers it.",
      );
    }
    for (const match of sql.matchAll(INSERT_GRANTS)) {
      const body = match[1]!;
      const head =
        /^\s*\(\s*role_key\s*,\s*permission_key\s*,\s*scope\s*\)\s*VALUES\b/i.exec(
          body,
        );
      if (!head) {
        throw new Error(
          `${file}: role_permissions INSERT must list (role_key, permission_key, scope) VALUES`,
        );
      }
      const conflictAt = body.search(/\bON\s+CONFLICT\b/i);
      const values = body.slice(
        head[0].length,
        conflictAt === -1 ? undefined : conflictAt,
      );
      const conflict = conflictAt === -1 ? "" : body.slice(conflictAt);
      let mode: "error" | "keep" | "replace" = "error";
      if (
        /^ON\s+CONFLICT\s*\([^)]*\)\s*DO\s+NOTHING\s*$/i.test(conflict.trim())
      )
        mode = "keep";
      else if (
        /^ON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET\s+scope\s*=\s*EXCLUDED\.scope\s*$/i.test(
          conflict.trim(),
        )
      )
        mode = "replace";
      else if (conflict.trim() !== "") {
        throw new Error(`${file}: unsupported ON CONFLICT clause: ${conflict}`);
      }
      if (values.replace(GRANT_TUPLE, "").replace(/[\s,]/g, "") !== "") {
        throw new Error(
          `${file}: role_permissions VALUES must be literal ('role', 'permission', 'scope') rows`,
        );
      }
      for (const [, role, perm, scope] of values.matchAll(GRANT_TUPLE)) {
        const key = `${role}|${perm}`;
        if (grants.has(key)) {
          if (mode === "error") {
            throw new Error(`${file}: duplicate grant ${key}`);
          }
          if (mode === "keep") continue;
        }
        grants.set(key, scope!);
      }
    }
  }
  return [...grants].map(([key, scope]) => `${key}|${scope}`);
}

function matrixGrants(): string[] {
  const out: string[] = [];
  for (const role of ROLE_KEYS) {
    for (const [perm, scope] of Object.entries(ROLE_PERMISSIONS[role])) {
      if (scope === undefined) continue;
      out.push(`${role}|${perm}|${scope}`);
    }
  }
  return out;
}

describe("permission matrix vs the migrations", () => {
  test("the 0068 role_permissions seed is in the one-row-per-line format", () => {
    const rows = insertRows(
      readMigration(),
      "INSERT INTO public.role_permissions",
    );
    const parsed = rows.filter((row) => ROLE_PERM_ROW.test(row));
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed.length).toBe(rows.length);
  });

  test("role_permissions after every migration equals ROLE_PERMISSIONS", () => {
    const fromSql = migratedGrants();
    expect(fromSql.length).toBeGreaterThan(0);
    expect([...fromSql].sort()).toEqual([...matrixGrants()].sort());
  });

  test("grants added after 0068 are read (0082 payroll.publish, 0114 fnf.settle for admin)", () => {
    const fromSql = migratedGrants();
    expect(fromSql).toContain("admin|payroll.publish|org");
    expect(fromSql).toContain("admin|fnf.settle|org");
  });

  test("a grant in a comment or a function body is not counted", () => {
    const sql = executableSql(
      [
        "-- INSERT INTO public.role_permissions (role_key, permission_key, scope) VALUES ('x', 'y', 'org');",
        "/* DELETE FROM public.role_permissions; */",
        "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DELETE FROM public.role_permissions $$;",
        "SELECT 'it''s -- not a comment';",
      ].join("\n"),
    );
    expect(sql).not.toContain("role_permissions");
    expect(sql).toContain("'it''s -- not a comment'");
  });

  test("permissions seed keys equal PERMISSIONS keys", () => {
    const rows = insertRows(readMigration(), "INSERT INTO public.permissions");
    const keysFromSql: string[] = [];
    for (const row of rows) {
      const match = PERMISSION_ROW.exec(row);
      if (match) keysFromSql.push(match[1]!);
    }

    expect(keysFromSql.length).toBeGreaterThan(0);
    expect([...keysFromSql].sort()).toEqual(Object.keys(PERMISSIONS).sort());
  });
});

describe("widestScope", () => {
  test("hr_admin grants payroll.run org-wide even when combined with employee", () => {
    expect(widestScope(["employee", "hr_admin"], "payroll.run")).toBe("org");
  });

  test("employee alone does not grant payroll.run", () => {
    expect(widestScope(["employee"], "payroll.run")).toBeNull();
  });

  test("team_lead and manager together resolve people.view to managed", () => {
    expect(widestScope(["team_lead", "manager"], "people.view")).toBe(
      "managed",
    );
  });
});

describe("scopeCovers", () => {
  const none = {
    isSelf: false,
    isTeamLeadOfTarget: false,
    managesTargetTeam: false,
    isAnyTarget: false,
  };

  test("self does not cover a target that is not the caller", () => {
    expect(scopeCovers("self", none)).toBe(false);
  });

  test("self covers the caller's own record", () => {
    expect(scopeCovers("self", { ...none, isSelf: true })).toBe(true);
  });

  test("managed covers a target whose team the caller manages", () => {
    expect(scopeCovers("managed", { ...none, managesTargetTeam: true })).toBe(
      true,
    );
  });

  test("team does not cover a target whose team the caller only manages", () => {
    expect(scopeCovers("team", { ...none, managesTargetTeam: true })).toBe(
      false,
    );
  });

  test("org covers every target", () => {
    expect(scopeCovers("org", none)).toBe(true);
  });

  test("any scope covers a query with no specific target", () => {
    for (const scope of ["self", "team", "managed", "org"] as const) {
      expect(scopeCovers(scope, { ...none, isAnyTarget: true })).toBe(true);
    }
  });
});
