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
  | "/payroll-runs";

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

const MANAGER: NavItem[] = [
  { to: "/codes", label: "Codes" },
  { to: "/employees", label: "Employees & Teams" },
];

const HR: NavItem[] = [
  { to: "/onboard", label: "Onboard Users" },
  { to: "/chains", label: "Approval Chains" },
  { to: "/salary-rules", label: "Salary Rules" },
  { to: "/payroll-runs", label: "Payroll Runs" },
];

const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  employee: BASE,
  // Team leads get the salary upload directly — they never see the Employees screen.
  team_lead: [...BASE, ...APPROVER, { to: "/employees/bulk-salaries", label: "Team Salaries" }],
  manager: [...BASE, ...APPROVER, ...MANAGER],
  hr_admin: [...BASE, ...APPROVER, ...MANAGER, ...HR],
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

export function canReachPath(roles: Role[], path: NavPath): boolean {
  return getNavForRole(roles).some((item) => item.to === path);
}

/** Team leads see the report but never edit it; managers and HR edit in scope. */
export function canEditReport(roles: Role[]): boolean {
  const role = primaryRole(roles);
  return role === "manager" || role === "hr_admin";
}
