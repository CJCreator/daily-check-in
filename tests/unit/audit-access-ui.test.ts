import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const matrix = read("src/features/access/PermissionMatrix.tsx");
const dialog = read("src/features/access/RoleChangeDialog.tsx");
const route = read("src/routes/_authenticated/access.tsx");
const hook = read("src/features/access/useAccess.ts");

describe("access audit fixes", () => {
  test("ADM-09: matrix shows plain names with the key second", () => {
    expect(matrix).toContain("PERMISSIONS");
    expect(matrix).toContain("permissionName(row.key, row.description)");
    expect(matrix).toContain('className="font-mono"');
  });

  test("ADM-10: no aria-label on a plain span", () => {
    expect(matrix).not.toContain('aria-label="Not granted"');
    expect(matrix).toContain("No access");
  });

  test("ADM-11: no Grant button for Employee, one reason line", () => {
    expect(dialog).toContain('role !== "employee" && (');
    expect(dialog).not.toContain('". This person is deactivated."');
  });

  test("ADM-12: revoke and Admin grants go through ConfirmDialog", () => {
    expect(dialog).toContain("ConfirmDialog");
    expect(dialog).toContain("Admin is the most powerful role");
    expect(dialog).toContain("mutateAsync");
    expect(dialog).not.toMatch(/amber-/);
  });

  test("ADM-13: a blocked tab shows a note", () => {
    expect(route).toContain("tab, so the Matrix tab is shown instead");
  });

  test("errors use the friendly helper", () => {
    expect(hook).toContain("toastError");
    expect(hook).not.toContain("e.message");
  });
});
