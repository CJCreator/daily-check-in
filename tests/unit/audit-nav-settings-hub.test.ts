import { describe, expect, it } from "bun:test";

import {
  canReachPath,
  getNavForRole,
  getPrimaryNav,
  getPrimaryNavSplit,
  getSettingsHub,
  resolveGuardRedirect,
} from "@/lib/nav";

describe("settings hub (ADM-18)", () => {
  it("lists nothing for an employee and /settings is not reachable by label alone", () => {
    expect(getSettingsHub(["employee"])).toEqual([]);
    expect(canReachPath(["employee"], "/settings")).toBe(false);
  });

  it("groups every page an HR admin can open", () => {
    const groups = getSettingsHub(["hr_admin"]);
    expect(groups.map((g) => g.label)).toContain("Organisation");
    expect(groups.map((g) => g.label)).toContain("Attendance & leave");
    const all = groups.flatMap((g) => g.items);
    expect(all.map((i) => i.to)).toContain("/settings/organization");
    expect(all.map((i) => i.to)).toContain("/chains");
    for (const item of all) {
      expect(item.description.length).toBeGreaterThan(10);
      expect(canReachPath(["hr_admin"], item.to)).toBe(true);
    }
  });

  it("only shows pages the person may open", () => {
    for (const role of ["manager", "employee", "hr_admin", "admin"] as const) {
      for (const g of getSettingsHub([role])) {
        for (const item of g.items) {
          expect(canReachPath([role], item.to)).toBe(true);
        }
      }
    }
  });

  it("/settings is no longer redirected to organization settings", () => {
    expect(resolveGuardRedirect(["hr_admin"], "/settings")).toBeNull();
  });

  it("gives settled alumni no settings", () => {
    expect(getSettingsHub(["hr_admin"], { isSettledAlumni: true })).toEqual([]);
  });
});

describe("nav labels and shell metadata", () => {
  it("uses the owner wording", () => {
    const labels = getNavForRole(["hr_admin"]).flatMap((i) => [
      i.label,
      ...(i.children?.map((c) => c.label) ?? []),
    ]);
    expect(labels).toContain("Approval steps");
    expect(labels).not.toContain("Approval Chains");
    expect(labels).toContain("People");
  });

  it("marks payslips and documents as secondary and splits the bar", () => {
    const { main, more } = getPrimaryNavSplit(["employee"]);
    expect(more.map((i) => i.to)).toEqual(["/my-payslips", "/my-documents"]);
    expect(main.map((i) => i.to)).toContain("/home");
    expect(main.length + more.length).toBe(getPrimaryNav(["employee"]).length);
  });

  it("never collapses alumni items", () => {
    const { more } = getPrimaryNavSplit(["employee"], {
      isSettledAlumni: true,
    });
    expect(more).toEqual([]);
  });
});
