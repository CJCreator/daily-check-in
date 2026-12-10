import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import {
  buildEmployeeDraft,
  splitSelection,
} from "../../src/features/employees/employee-draft";

const read = (rel: string) =>
  fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");

describe("splitSelection (EMP-14)", () => {
  const known = new Set(["a", "b", "c", "d"]);

  it("keeps only people still shown and counts the hidden ones", () => {
    const out = splitSelection(["a", "b", "c"], new Set(["a", "c"]), known);
    expect(out.visible).toEqual(["a", "c"]);
    expect(out.hiddenCount).toBe(1);
  });

  it("does not count people who no longer exist as hidden", () => {
    const out = splitSelection(["a", "gone"], new Set(["a"]), known);
    expect(out.visible).toEqual(["a"]);
    expect(out.hiddenCount).toBe(0);
  });
});

describe("buildEmployeeDraft (EMP-18)", () => {
  it("builds the same form values for the table and the profile dialog", () => {
    const draft = buildEmployeeDraft({
      employee: {
        id: "e1",
        user_id: null,
        name: "Asha",
        email: "asha@example.com",
        team_id: null,
        join_date: "2026-01-05",
      } as never,
      roles: ["employee"],
      canEditTeam: true,
      statutory: undefined,
    });
    expect(draft.id).toBe("e1");
    expect(draft.team_id).toBe("");
    expect(draft.initial_team_id).toBe("");
    expect(draft.is_pf_eligible).toBe(true);
    expect(draft.pan).toBe("");
    expect(draft.monthly_tds).toBe("");
    expect(draft.can_edit_team).toBe(true);
  });
});

describe("People screen wiring", () => {
  const page = read("src/routes/_authenticated/employees.tsx");
  const table = read("src/features/employees/EmployeesTable.tsx");
  const dialog = read("src/features/employees/EmployeeEditDialog.tsx");

  it("EMP-05: Offboard carries the person", () => {
    expect(table).toContain('to="/employees/offboarding"');
    expect(table).toMatch(/employeeId: employee\.id/);
  });

  it("EMP-12: every close path goes through one unsaved-changes check with a proper dialog", () => {
    expect(dialog).not.toContain("window.confirm");
    expect(dialog).toContain("ConfirmDialog");
    expect(dialog).toContain("requestClose");
    expect(dialog).toMatch(/onClick=\{requestClose\}/);
    expect(dialog).toMatch(/if \(!open\) requestClose\(\)/);
  });

  it("EMP-13: the form is split into labelled sections in a wide dialog", () => {
    expect(dialog).toContain('title="Personal"');
    expect(dialog).toContain('title="Job"');
    expect(dialog).toContain('title="Pay and statutory details"');
    expect(dialog).toContain('title="Bank details for salary"');
    expect(dialog).toContain("sm:max-w-3xl");
  });

  it("EMP-14: Notify only reaches people who are still shown", () => {
    expect(page).toContain("splitSelection(");
    expect(page).toMatch(/visibleSelected\.includes\(e\.id\)/);
    expect(page).toContain("hidden by your");
  });

  it("EMP-17: buttons are hidden for people who cannot use them", () => {
    expect(page).toMatch(/\{canOnboard && \(/);
    expect(page).toMatch(/\{canBulkSalaries && \(/);
    expect(page).toContain("isHrAdmin(myRoles)");
  });

  it("EMP-18: ?employee=<id> opens the profile, and Edit is wired", () => {
    expect(page).toMatch(/search\["employee"\]/);
    expect(page).toContain("onEdit={isHr ? editEmployee : undefined}");
    expect(page).toContain("baseSalary={");
  });

  it("EMP-24: People title and Former employee wording", () => {
    expect(page).toContain('title="People"');
    expect(page).not.toContain("People & Teams");
    expect(table).toContain('label="Former employee"');
  });

  it("EMP-27: row height is measured, not assumed", () => {
    expect(table).toContain("data-employee-row");
    expect(table).toContain("getBoundingClientRect().height");
    expect(table).not.toMatch(/const ROW_HEIGHT = 48/);
  });

  it("uses shared helpers and tokens instead of raw ones", () => {
    for (const src of [
      table,
      dialog,
      read("src/features/employees/useEmployeeMutations.ts"),
      read("src/features/employees/BankDetailChangesPanel.tsx"),
      read("src/components/NotifyDialog.tsx"),
    ]) {
      expect(src).not.toMatch(/toast\.error\(\s*\(?e/);
      expect(src).not.toMatch(/\b(amber|red|green|emerald)-\d{2,3}/);
      expect(src).not.toContain("text-[11px]");
    }
    expect(table).toContain("formatInr(");
    expect(table).toContain('size="icon-sm"');
  });
});
