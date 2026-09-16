/**
 * Single source of truth for role → navigation and role → home screen.
 * Every screen and the header read from here rather than testing roles inline.
 */

import type { Role } from "@/lib/roles";

export type NavPath =
  | "/home"
  | "/mark"
  | "/requests"
  | "/my-payslips"
  | "/approvals"
  | "/report"
  | "/codes"
  | "/employees"
  | "/employees/bulk-salaries"
  | "/onboard"
  | "/chains"
  | "/salary-rules"
  | "/payroll-runs"
  | "/holidays";

export type NavItem = { to: NavPath; label: string };

export const ROLE_RANK: Record<Role, number> = {
  employee: 0,
  team_lead: 1,
  manager: 2,
  hr_admin: 3,
};

/** Someone holding several roles gets the highest-privilege nav, never duplicates. */
export function primaryRole(roles: Role[]): Role {
  let best: Role = "employee";
  for (const role of roles) {
    if (ROLE_RANK[role] > ROLE_RANK[best]) best = role;
  }
  return best;
}

const BASE: NavItem[] = [
  { to: "/home", label: "Home" },
  { to: "/mark", label: "Mark Attendance" },
  { to: "/requests", label: "My Requests" },
  { to: "/my-payslips", label: "My Payslips" },
];

const APPROVER: NavItem[] = [
  { to: "/approvals", label: "Approvals" },
  { to: "/report", label: "Report" },
];

const MANAGER: NavItem[] = [{ to: "/employees", label: "Employees & Teams" }];

const HR_WORKSPACES: NavItem[] = [
  { to: "/employees", label: "People" },
  { to: "/payroll-runs", label: "Payroll" },
  { to: "/chains", label: "Policies" },
];

const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  employee: BASE,
  team_lead: [...BASE, ...APPROVER],
  manager: [...BASE, ...APPROVER, ...MANAGER],
  hr_admin: [...BASE, ...APPROVER, ...HR_WORKSPACES],
};

/**
 * Skip-level managers get the Approvals queue even with no approver role —
 * that is where their override actions live.
 */
export function getNavForRole(roles: Role[], opts?: { skipLevelOverride?: boolean }): NavItem[] {
  const base = NAV_BY_ROLE[primaryRole(roles)];
  if (opts?.skipLevelOverride && !base.some((i) => i.to === "/approvals")) {
    return [...base, { to: "/approvals", label: "Approvals" }];
  }
  return base;
}

export type HomeKind = Role;

export function getHomeForRole(roles: Role[]): HomeKind {
  return primaryRole(roles);
}

export function canReachPath(
  roles: Role[],
  path: string,
  opts?: { skipLevelOverride?: boolean },
): boolean {
  const cleanPath = path.split("?")[0].replace(/\/$/, "") || "/";
  const role = primaryRole(roles);

  // Universal paths for all roles
  const basePaths = ["", "/", "/home", "/mark", "/requests", "/my-payslips", "/holidays"];
  if (basePaths.includes(cleanPath)) return true;

  // Approvals queue
  if (cleanPath === "/approvals") {
    return role !== "employee" || !!opts?.skipLevelOverride;
  }

  // Attendance report
  if (cleanPath === "/report") {
    return role !== "employee";
  }

  // People / Directory, single onboarding, bulk employee upload
  if (
    cleanPath === "/employees" ||
    cleanPath === "/onboard" ||
    cleanPath === "/employees/bulk-upload"
  ) {
    return role === "manager" || role === "hr_admin";
  }

  // HR-only administrative workspaces
  if (
    cleanPath === "/payroll-runs" ||
    cleanPath === "/chains" ||
    cleanPath === "/codes" ||
    cleanPath === "/salary-rules" ||
    cleanPath === "/employees/bulk-salaries"
  ) {
    return role === "hr_admin";
  }

  return true;
}

/** Team leads see the report but never edit it; managers and HR edit in scope. */
export function canEditReport(roles: Role[]): boolean {
  const role = primaryRole(roles);
  return role === "manager" || role === "hr_admin";
}
