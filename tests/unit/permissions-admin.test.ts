/**
 * The admin role follows spec 4.3 (ISS-11, ISS-12; decision Q-16): self-service like every
 * employee, system administration, and payroll.publish / fnf.settle to confirm as the second person.
 * Migration 0114 adds the grants 0068 and 0082 did not; permissions-matrix.test.ts checks that the
 * migrated grants and this matrix agree row for row.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  holdsAtLeast,
  PERMISSIONS,
  ROLE_KEYS,
  ROLE_PERMISSIONS,
  widestScope,
  type PermissionKey,
  type Scope,
} from "../../src/lib/permissions";

const SELF_SERVICE: PermissionKey[] = [
  "attendance.mark",
  "leave.apply",
  "regularization.request",
  "reimbursement.claim",
  "payslip.view",
  "documents.view",
];

/** Spec 4.3, admin column. */
const ADMIN_SPEC: Record<string, Scope> = {
  ...Object.fromEntries(SELF_SERVICE.map((p) => [p, "self" as const])),
  "announcements.send": "org",
  "payroll.publish": "org",
  "fnf.settle": "org",
  "roles.assign": "org",
  "settings.manage": "org",
  "system.health": "org",
  "audit.view": "org",
};

const MIGRATION_0114 = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
  "drizzle",
  "migrations",
  "0114_admin_permissions_spec.sql",
);

const GRANT_ROW = /^\('([^']+)',\s*'([^']+)',\s*'([^']+)'\),?$/;

describe("admin permissions (spec 4.3)", () => {
  test("admin holds exactly the spec 4.3 set", () => {
    const actual = Object.entries(ROLE_PERMISSIONS.admin)
      .map(([perm, scope]) => `${perm}|${scope}`)
      .sort();
    const expected = Object.entries(ADMIN_SPEC)
      .map(([perm, scope]) => `${perm}|${scope}`)
      .sort();
    expect(actual).toEqual(expected);
  });

  test("an admin holds the self-service permissions for their own records only", () => {
    for (const perm of SELF_SERVICE) {
      expect(widestScope(["admin"], perm)).toBe("self");
      expect(holdsAtLeast(["admin"], perm, "team")).toBe(false);
    }
  });

  test("an admin can confirm payroll publish and F&F settlement company-wide", () => {
    expect(holdsAtLeast(["admin"], "payroll.publish", "org")).toBe(true);
    expect(holdsAtLeast(["admin"], "fnf.settle", "org")).toBe(true);
  });

  test("an admin holds nothing outside the admin column", () => {
    const outside = (Object.keys(PERMISSIONS) as PermissionKey[]).filter(
      (perm) => !(perm in ADMIN_SPEC),
    );
    expect(outside).toContain("payroll.run");
    expect(outside).toContain("salary.view");
    for (const perm of outside) {
      expect(widestScope(["admin"], perm)).toBeNull();
    }
  });

  test("every role is also an employee: all five hold the self-service set", () => {
    for (const role of ROLE_KEYS) {
      for (const perm of SELF_SERVICE) {
        expect(ROLE_PERMISSIONS[role][perm]).toBe("self");
      }
    }
  });
});

describe("migration 0114", () => {
  function rows(): string[] {
    if (!existsSync(MIGRATION_0114)) {
      throw new Error(`Migration 0114 not found at ${MIGRATION_0114}.`);
    }
    const lines = readFileSync(MIGRATION_0114, "utf8").split("\n");
    const start = lines.findIndex((line) =>
      line.startsWith("INSERT INTO public.role_permissions"),
    );
    expect(start).toBeGreaterThan(-1);
    const out: string[] = [];
    for (const line of lines.slice(start + 1)) {
      const match = GRANT_ROW.exec(line.trim());
      if (!match) break;
      out.push(`${match[1]}|${match[2]}|${match[3]}`);
    }
    return out;
  }

  test("grants admin the six self-service permissions and fnf.settle, and nothing else", () => {
    expect([...rows()].sort()).toEqual(
      [
        ...SELF_SERVICE.map((p) => `admin|${p}|self`),
        "admin|fnf.settle|org",
      ].sort(),
    );
  });

  test("is safe to re-run", () => {
    const sql = readFileSync(MIGRATION_0114, "utf8");
    expect(sql).toMatch(/ON CONFLICT \(role_key, permission_key\) DO NOTHING;/);
  });
});
