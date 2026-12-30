import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import {
  canReachPath,
  getContentLayout,
  getLauncherLabel,
  getManageHubs,
  getMobileBarNav,
  getPageTitle,
} from "@/lib/nav";

const read = (p: string) => readFileSync(p, "utf8");

describe("W7.1 app shell and menus", () => {
  it("employees see More, managers and HR see Manage", () => {
    expect(getLauncherLabel(getManageHubs(["employee"]))).toBe("More");
    expect(getLauncherLabel(getManageHubs(["manager"]))).toBe("Manage");
    expect(getLauncherLabel(getManageHubs(["hr_admin"]))).toBe("Manage");
  });

  it("mobile bar is role aware: approvers get Approvals, alumni get their own tabs", () => {
    const emp = getMobileBarNav(["employee"]).map((i) => i.to);
    expect(emp).not.toContain("/approvals");
    expect(getMobileBarNav(["manager"]).map((i) => i.to)).toContain(
      "/approvals",
    );
    const alumni = getMobileBarNav(["employee"], { isSettledAlumni: true });
    expect(alumni.map((i) => i.label)).toContain("Former employee vault");
    expect(alumni.length).toBeLessThanOrEqual(4);
  });

  it("headings come from the menu and match exactly only", () => {
    expect(getPageTitle("/system-health")).toBe("System health");
    expect(getPageTitle("/data-requests")).toBe("Data requests");
    expect(getPageTitle("/home", { isSettledAlumni: true })).toBe(
      "Former employee vault",
    );
    expect(getPageTitle("/employees/some-id")).toBeUndefined();
  });

  it("page width comes from the menu list", () => {
    expect(getContentLayout("/payroll-runs")).toBe("wide");
    expect(getContentLayout("/profile")).toBe("narrow");
    expect(getContentLayout("/nowhere")).toBe("narrow");
  });

  it("Data Requests is HR only", () => {
    expect(canReachPath(["hr_admin"], "/data-requests")).toBe(true);
    expect(canReachPath(["manager"], "/data-requests")).toBe(false);
    expect(canReachPath(["employee"], "/data-requests")).toBe(false);
  });

  it("two-step sign-in is listed under Me for signed-in people, not alumni", () => {
    const me = getManageHubs(["employee"]).find((h) => h.id === "me");
    expect(me?.links.map((l) => l.label)).toContain("Two-step sign-in");
    expect(getManageHubs(["employee"], { isSettledAlumni: true })).toEqual([]);
  });

  it("the shell no longer prints the role tag and uses the menu helpers", () => {
    const shell = read("src/components/AppShell.tsx");
    expect(shell).not.toContain("primaryRoleBadge");
    expect(shell).toContain("getMobileBarNav");
    expect(shell).toContain("getLauncherLabel");
    expect(shell).toContain("getContentLayout");
    expect(read("src/lib/security.ts")).toContain(
      "EMPLOYEE_IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000",
    );
  });

  it("System Health uses the menu permission and the standard header", () => {
    const page = read("src/routes/_authenticated/system-health.tsx");
    expect(page).toContain('"system.health"');
    expect(page).not.toContain("isHrAdmin");
    expect(page).not.toContain("<h1");
  });

  it("the 404 sits inside the shell and links to /home", () => {
    const root = read("src/routes/__root.tsx");
    expect(root).toContain("<AppShell>");
    expect(root).toContain('to="/home"');
  });
});
