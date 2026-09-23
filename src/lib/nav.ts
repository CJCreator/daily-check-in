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
  | "/profile"
  | "/approvals"
  | "/report"
  | "/work-hours"
  | "/codes"
  | "/employees"
  | "/employees/bulk-salaries"
  | "/employees/offboarding"
  | "/onboard"
  | "/chains"
  | "/salary-rules"
  | "/payroll-runs"
  | "/holidays"
  | "/settings/organization"
  | "/system-health";

export type NavSubItem = { to: NavPath; label: string };
export type NavItem = { to: NavPath; label: string; children?: NavSubItem[] };

export const ROLE_RANK: Record<Role, number> = {
  employee: 0,
  team_lead: 1,
  manager: 2,
  hr_admin: 3,
};

export function primaryRole(roles: Role[]): Role {
  if (roles.length === 0) return "employee";
  return [...roles].sort((a, b) => ROLE_RANK[b] - ROLE_RANK[a])[0]!;
}

const BASE: NavItem[] = [
  { to: "/home", label: "Home" },
  { to: "/mark", label: "Mark Attendance" },
  { to: "/requests", label: "My Requests" },
  { to: "/my-payslips", label: "My Payslips" },
  { to: "/profile", label: "My Profile" },
  { to: "/holidays", label: "Holidays" },
];

const APPROVER: NavItem[] = [
  { to: "/approvals", label: "Approvals" },
  { to: "/report", label: "Report" },
  { to: "/work-hours", label: "Work Hours" },
];

const MANAGER: NavItem[] = [{ to: "/employees", label: "People & Teams" }];

const HR_POLICIES: NavItem = {
  to: "/chains",
  label: "Policies",
  children: [
    { to: "/chains", label: "Approval Chains" },
    { to: "/holidays", label: "Holidays" },
    { to: "/codes", label: "Attendance Codes" },
    { to: "/salary-rules", label: "Salary Rules" },
  ],
};

const HR_SETTINGS: NavItem = {
  to: "/settings/organization",
  label: "Settings",
  children: [
    { to: "/settings/organization", label: "Organization & Payslips" },
    { to: "/system-health", label: "System Health & Balances" },
  ],
};

const HR_PEOPLE: NavItem = {
  to: "/employees",
  label: "People",
  children: [
    { to: "/employees", label: "Directory & Teams" },
    { to: "/work-hours", label: "Daily Hours Dashboard" },
    { to: "/onboard", label: "Onboard Employee" },
    { to: "/employees/offboarding", label: "Offboarding & F&F" },
  ],
};

const HR_WORKSPACES: NavItem[] = [
  HR_PEOPLE,
  { to: "/payroll-runs", label: "Payroll" },
  HR_POLICIES,
  HR_SETTINGS,
];

const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  employee: BASE,
  team_lead: [...BASE, ...APPROVER],
  manager: [...BASE, ...APPROVER, ...MANAGER],
  hr_admin: [...BASE, ...APPROVER, ...HR_WORKSPACES],
};

/**
 * Multi-role union navigation: accumulates unique items across all assigned roles.
 */
export function getNavForRole(
  roles: Role[],
  opts?: { skipLevelOverride?: boolean; isSettledAlumni?: boolean },
): NavItem[] {
  if (opts?.isSettledAlumni) {
    return [
      { to: "/home", label: "Alumni Vault" },
      { to: "/my-payslips", label: "My Payslips" },
      { to: "/profile", label: "My Profile" },
    ];
  }

  const items: NavItem[] = [];
  const seen = new Set<string>();

  for (const r of roles) {
    const roleItems = NAV_BY_ROLE[r] ?? [];
    for (const item of roleItems) {
      if (!seen.has(item.to)) {
        seen.add(item.to);
        items.push(item);
      }
    }
  }

  if (opts?.skipLevelOverride && !seen.has("/approvals")) {
    items.push({ to: "/approvals", label: "Approvals" });
  }

  return items;
}

export type HomeKind = Role;

export function getHomeTitleForRole(roles: Role[]): HomeKind {
  return primaryRole(roles);
}

export function canReachPath(
  roles: Role[],
  path: string,
  opts?: { skipLevelOverride?: boolean; isSettledAlumni?: boolean },
): boolean {
  const cleanPath = (path.split("?")[0] ?? path).replace(/\/$/, "") || "/";
  if (cleanPath === "" || cleanPath === "/" || cleanPath === "/profile")
    return true;

  // Derive allowed routes directly from the nav model
  const nav = getNavForRole(roles, opts);
  const reachable = new Set<string>();
  for (const item of nav) {
    reachable.add(item.to);
    if (item.children) {
      for (const sub of item.children) {
        reachable.add(sub.to);
      }
    }
  }

  // Related auxiliary / deep-link routes reachable when parent section is accessible
  if (reachable.has("/employees")) {
    reachable.add("/employees/bulk-upload");
    // D4: managers may still onboard employees/leads into teams they manage,
    // but only HR/Admin may offboard (F54) — don't grant it just because
    // /employees is reachable via the manager's "People & Teams" nav item.
    reachable.add("/onboard");
    if (roles.includes("hr_admin")) {
      reachable.add("/employees/offboarding");
    }
  }
  if (reachable.has("/payroll-runs")) {
    reachable.add("/employees/bulk-salaries");
  }

  // F54: HR-only, even though it nests under the manager-reachable
  // "/employees" base path — deny before the generic prefix match below
  // would otherwise wave through any "/employees/*" path.
  if (
    !roles.includes("hr_admin") &&
    (cleanPath === "/employees/offboarding" ||
      cleanPath.startsWith("/employees/offboarding/"))
  ) {
    return false;
  }

  if (reachable.has(cleanPath)) return true;

  // Check prefix match for nested / parameterized paths (e.g. /employees/123)
  for (const r of reachable) {
    if (r !== "/" && cleanPath.startsWith(`${r}/`)) {
      return true;
    }
  }

  // Deny-by-default: any authenticated path not explicitly classified above is blocked.
  return false;
}

/** Team leads, managers, and HR edit attendance reports in their respective scopes. */
export function canEditReport(roles: Role[]): boolean {
  return (
    roles.includes("team_lead") ||
    roles.includes("manager") ||
    roles.includes("hr_admin")
  );
}

/**
 * Mirrors the `can_manage_team` database policy that guards every `employees.team_id`
 * write (`drizzle/migrations/0007_scoped_admin_policies.sql`): HR Admins manage every
 * team, and a Manager manages the teams linked to them in `manager_teams`. Team Leads
 * and employees manage none.
 *
 * Deliberately keyed on `manager_teams` membership rather than on the `manager` role,
 * because that is what the policy does — a role gate here would lock out a legitimate
 * write. Note also the target-team asymmetry: a Manager needs this true for both the
 * employee's current team (the UPDATE `USING` clause, via `can_manage_employee`) and the
 * team being assigned (the `WITH CHECK` clause). `teamId: null` models clearing the
 * field, which only an HR Admin may do.
 */
export function canManageTeam({
  roles,
  teamId,
  managedTeamIds,
}: {
  roles: Role[];
  teamId: string | null;
  managedTeamIds?: string[] | Set<string>;
}): boolean {
  if (roles.includes("hr_admin")) return true;
  if (!teamId || !managedTeamIds) return false;
  const set =
    managedTeamIds instanceof Set ? managedTeamIds : new Set(managedTeamIds);
  return set.has(teamId);
}

/** Determine whether an authenticated caller can edit attendance cells for a specific employee. */
export function canEditEmployeeAttendance({
  roles,
  myEmployeeId,
  targetEmployee,
  teams,
  managedTeamIds,
}: {
  roles: Role[];
  myEmployeeId: string | null;
  targetEmployee: {
    id: string;
    team_id: string | null;
    skip_level_manager_id?: string | null;
  };
  teams: { id: string; lead_employee_id: string | null }[];
  managedTeamIds?: string[] | Set<string>;
}): boolean {
  if (roles.includes("hr_admin")) return true;
  if (!myEmployeeId) return false;
  if (targetEmployee.skip_level_manager_id === myEmployeeId) return true;

  if (roles.includes("team_lead") && targetEmployee.team_id) {
    const team = teams.find((t) => t.id === targetEmployee.team_id);
    if (team && team.lead_employee_id === myEmployeeId) return true;
  }

  if (roles.includes("manager") && targetEmployee.team_id && managedTeamIds) {
    const set =
      managedTeamIds instanceof Set ? managedTeamIds : new Set(managedTeamIds);
    if (set.has(targetEmployee.team_id)) return true;
  }

  return false;
}
