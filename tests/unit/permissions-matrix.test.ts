/**
 * Guard against drift between the permission matrix in src/lib/permissions.ts
 * and the database seed in drizzle/migrations/0068_permissions_catalogue.sql.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PERMISSIONS,
  ROLE_KEYS,
  ROLE_PERMISSIONS,
  scopeCovers,
  widestScope,
} from "../../src/lib/permissions";

const MIGRATION_PATH = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
  "0068_permissions_catalogue.sql",
);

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

describe("permission matrix vs migration 0068", () => {
  test("role_permissions seed equals ROLE_PERMISSIONS", () => {
    const rows = insertRows(
      readMigration(),
      "INSERT INTO public.role_permissions",
    );
    const fromSql: string[] = [];
    for (const row of rows) {
      const match = ROLE_PERM_ROW.exec(row);
      if (match) fromSql.push(`${match[1]}|${match[2]}|${match[3]}`);
    }

    const fromMatrix: string[] = [];
    for (const role of ROLE_KEYS) {
      for (const [perm, scope] of Object.entries(ROLE_PERMISSIONS[role])) {
        if (scope === undefined) continue;
        fromMatrix.push(`${role}|${perm}|${scope}`);
      }
    }

    expect(fromSql.length).toBeGreaterThan(0);
    expect([...fromSql].sort()).toEqual([...fromMatrix].sort());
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
