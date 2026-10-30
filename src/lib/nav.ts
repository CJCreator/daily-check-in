/**
 * Single source of truth for role → navigation and role → home screen.
 * Every screen and the header read from here rather than testing roles inline.
 */

import type { Role } from "@/lib/roles";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";

export type NavPath =
  | "/home"
  | "/mark"
  | "/requests"
  | "/my-payslips"
  | "/tax-declaration"
  | "/my-documents"
  | "/reimbursements"
  | "/documents"
  | "/letters"
  | "/profile"
  | "/approvals"
  | "/report"
  | "/work-hours"
  | "/codes"
  | "/employees"
  | "/employees/bulk-salaries"
  | "/employees/offboarding"
  | "/assets"
  | "/onboard"
  | "/onboarding-checklist"
  | "/chains"
  | "/salary-rules"
  | "/policies"
  | "/hr-reports"
  | "/payroll-runs"
  | "/pilot-reconciliation"
  | "/holidays"
  | "/locations"
  | "/settings/organization"
  | "/data-retention"
  | "/system-health"
  | "/access"
  | "/balances-import"
  | "/audit-log"
  | "/go-live";

export type NavSubItem = { to: NavPath; label: string };
export type NavItem = { to: NavPath; label: string; children?: NavSubItem[] };

export const ROLE_RANK: Record<Role, number> = {
  employee: 0,
  team_lead: 1,
  manager: 2,
  hr_admin: 3,
  admin: 0,
};

export function primaryRole(roles: Role[]): Role {
  if (roles.length === 0) return "employee";
  return [...roles].sort((a, b) => ROLE_RANK[b] - ROLE_RANK[a])[0]!;
}

/** Legacy route redirects for backward-compatibility without 404s. */
export const LEGACY_REDIRECTS: Record<string, NavPath> = {
  "/dashboard": "/home",
  "/attendance": "/mark",
  "/leave": "/requests",
  "/payroll": "/payroll-runs",
  "/settings": "/settings/organization",
};

const BASE: NavItem[] = [
  { to: "/home", label: "Home" },
  { to: "/mark", label: "Attendance" },
  { to: "/requests", label: "Requests" },
  { to: "/my-payslips", label: "Payslips" },
  { to: "/tax-declaration", label: "Tax Declaration" },
  { to: "/my-documents", label: "Documents" },
  { to: "/reimbursements", label: "Reimbursements" },
  { to: "/profile", label: "My Profile" },
  { to: "/holidays", label: "Holidays" },
];

const APPROVER: NavItem[] = [
  { to: "/approvals", label: "Approvals" },
  { to: "/report", label: "Report" },
  { to: "/work-hours", label: "Work Hours" },
];

const MANAGER: NavItem[] = [{ to: "/employees", label: "People & Teams" }];

// Tasks and probation reviews for the people a lead or manager looks after (people.view in scope).
const ONBOARDING_CHECKLIST: NavItem = {
  to: "/onboarding-checklist",
  label: "Onboarding",
};

const HR_POLICIES: NavItem = {
  to: "/policies",
  label: "Policies",
  children: [
    { to: "/policies", label: "Shifts, Leave & Exit Policy" },
    { to: "/chains", label: "Approval Chains" },
    { to: "/holidays", label: "Holidays" },
    { to: "/locations", label: "Locations" },
    { to: "/codes", label: "Attendance Codes" },
    { to: "/salary-rules", label: "Salary Rules" },
  ],
};

const HR_SETTINGS: NavItem = {
  to: "/settings/organization",
  label: "Settings",
  children: [
    { to: "/settings/organization", label: "Organization & Payslips" },
    { to: "/data-retention", label: "Data Retention" },
    { to: "/system-health", label: "System Health" },
  ],
};

const HR_PEOPLE: NavItem = {
  to: "/employees",
  label: "People",
  children: [
    { to: "/employees", label: "Directory & Teams" },
    { to: "/work-hours", label: "Daily Hours Dashboard" },
    { to: "/balances-import", label: "Opening Leave Balances" },
    { to: "/onboard", label: "Onboard Employee" },
    { to: "/onboarding-checklist", label: "Onboarding Checklist" },
    { to: "/employees/offboarding", label: "Offboarding & F&F" },
    { to: "/assets", label: "Assets" },
    { to: "/documents", label: "Employee Documents" },
    { to: "/letters", label: "HR Letters" },
  ],
};

const HR_WORKSPACES: NavItem[] = [
  HR_PEOPLE,
  {
    to: "/payroll-runs",
    label: "Payroll",
    children: [
      { to: "/payroll-runs", label: "Payroll Runs" },
      { to: "/pilot-reconciliation", label: "Pilot Reconciliation" },
    ],
  },
  { to: "/hr-reports", label: "Reports" },
  HR_POLICIES,
  HR_SETTINGS,
];

// Admin area: who holds which role, manager teams, grant history. Listed only for holders of
// `roles.assign` or `teams.manage` at org scope (see canOpenAccess).
const ADMIN_ACCESS: NavItem = { to: "/access", label: "Roles & access" };

// Audit log viewer: listed only for holders of `audit.view` at org scope (see canViewAuditLog).
const ADMIN_AUDIT: NavItem = { to: "/audit-log", label: "Audit log" };

// Go-live readiness checklist: listed only for holders of `system.health` at org scope (see canViewGoLive).
const ADMIN_GO_LIVE: NavItem = { to: "/go-live", label: "Go-live readiness" };

const BASE_HR = BASE.filter((item) => item.to !== "/holidays");

const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  employee: BASE,
  team_lead: [...BASE, ...APPROVER, ONBOARDING_CHECKLIST],
  manager: [...BASE, ...APPROVER, ...MANAGER, ONBOARDING_CHECKLIST],
  hr_admin: [
    ...BASE_HR,
    ...APPROVER,
    ...HR_WORKSPACES,
    ADMIN_ACCESS,
    ADMIN_AUDIT,
    ADMIN_GO_LIVE,
  ],
  admin: [...BASE, ADMIN_ACCESS, ADMIN_AUDIT, ADMIN_GO_LIVE],
};

export type ManageHub = {
  id: "people" | "payroll" | "policies" | "settings";
  label: string;
  description: string;
  primaryAction: { to: NavPath; label: string };
  links: { to: NavPath; label: string }[];
};

/**
 * Returns the five daily primary navigation destinations:
 * Home, Attendance, Requests, Approvals (where applicable), and Payslips.
 */
export function getPrimaryNav(
  roles: Role[],
  opts?: { skipLevelOverride?: boolean; isSettledAlumni?: boolean },
): NavItem[] {
  if (opts?.isSettledAlumni) {
    return [
      { to: "/home", label: "Alumni Vault" },
      { to: "/my-payslips", label: "My Payslips" },
      { to: "/my-documents", label: "My Documents" },
      { to: "/profile", label: "My Profile" },
    ];
  }

  const items: NavItem[] = [
    { to: "/home", label: "Home" },
    { to: "/mark", label: "Attendance" },
    { to: "/requests", label: "Requests" },
  ];

  const canApprove =
    roleGrantsAtLeast(roles, "team_lead", "request.approve", "team") ||
    roleGrantsAtLeast(roles, "manager", "request.approve", "managed") ||
    holdsAtLeast(roles, "request.approve", "org") ||
    Boolean(opts?.skipLevelOverride);

  if (canApprove) {
    items.push({ to: "/approvals", label: "Approvals" });
  }

  items.push({ to: "/my-payslips", label: "Payslips" });
  items.push({ to: "/my-documents", label: "Documents" });

  return items;
}

/**
 * Returns the Manage Launcher hubs: People, Payroll, Policies, Settings.
 * Displayed for roles with management, report, or HR responsibilities.
 */
export function getManageHubs(roles: Role[]): ManageHub[] {
  const isHr = holdsAtLeast(roles, "people.edit", "org");
  const isManager = roleGrantsAtLeast(
    roles,
    "manager",
    "people.onboard",
    "managed",
  );
  const isLead = roleGrantsAtLeast(
    roles,
    "team_lead",
    "request.approve",
    "team",
  );

  if (!isHr && !isManager && !isLead) return [];

  const hubs: ManageHub[] = [];

  // 1. People Hub
  if (isHr || isManager) {
    const peopleLinks: { to: NavPath; label: string }[] = [
      { to: "/employees", label: "Directory & Teams" },
      { to: "/work-hours", label: "Daily Hours Dashboard" },
      { to: "/onboard", label: "Onboard Employee" },
    ];
    peopleLinks.push({
      to: "/onboarding-checklist",
      label: "Onboarding Checklist",
    });
    if (holdsAtLeast(roles, "reports.hr", "org")) {
      peopleLinks.push({ to: "/hr-reports", label: "HR Reports" });
    }
    if (holdsAtLeast(roles, "documents.manage", "org")) {
      peopleLinks.push({ to: "/documents", label: "Employee Documents" });
    }
    if (holdsAtLeast(roles, "letters.issue", "org")) {
      peopleLinks.push({ to: "/letters", label: "HR Letters" });
    }
    if (isHr) {
      peopleLinks.push({
        to: "/employees/offboarding",
        label: "Offboarding & F&F",
      });
    }
    hubs.push({
      id: "people",
      label: "People",
      description:
        "Employee directory, attendance overview, onboarding and departures.",
      primaryAction: { to: "/employees", label: "Directory & Teams" },
      links: peopleLinks,
    });
  }

  // 2. Payroll Hub
  if (isHr || isManager || isLead) {
    const payrollLinks: { to: NavPath; label: string }[] = [];
    if (isHr) {
      payrollLinks.push({ to: "/payroll-runs", label: "Payroll Runs" });
      payrollLinks.push({
        to: "/employees/bulk-salaries",
        label: "Bulk Salaries",
      });
    }
    if (holdsAtLeast(roles, "payroll.run", "org")) {
      payrollLinks.push({
        to: "/pilot-reconciliation",
        label: "Pilot Reconciliation",
      });
    }
    payrollLinks.push({ to: "/report", label: "Organization Report" });

    hubs.push({
      id: "payroll",
      label: "Payroll",
      description:
        "Payroll cycles, salary configurations, and full-month attendance reports.",
      primaryAction: isHr
        ? { to: "/payroll-runs", label: "Payroll Runs" }
        : { to: "/report", label: "Organization Report" },
      links: payrollLinks,
    });
  }

  // 3. Policies Hub (HR)
  if (isHr) {
    hubs.push({
      id: "policies",
      label: "Policies",
      description:
        "Shifts, leave rules, exit policy, balance adjustments, approval chains, holidays, codes, and salary rules.",
      primaryAction: { to: "/policies", label: "Shifts, Leave & Exit Policy" },
      links: [
        { to: "/policies", label: "Shifts, Leave & Exit Policy" },
        { to: "/chains", label: "Approval Chains" },
        { to: "/holidays", label: "Company Holidays" },
        { to: "/locations", label: "Locations" },
        { to: "/codes", label: "Attendance Codes" },
        { to: "/salary-rules", label: "Salary Rules" },
      ],
    });
  }

  // 4. Settings Hub (HR)
  if (isHr) {
    hubs.push({
      id: "settings",
      label: "Settings",
      description:
        "Company branding, statutory compliance, and system health monitors.",
      primaryAction: { to: "/settings/organization", label: "Organization" },
      links: [
        { to: "/settings/organization", label: "Organization & Payslips" },
        { to: "/data-retention", label: "Data Retention" },
        { to: "/system-health", label: "System Health" },
      ],
    });
  }

  return hubs;
}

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
      { to: "/my-documents", label: "My Documents" },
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

  return items
    .filter((item) => item.to !== "/access" || canOpenAccess(roles))
    .filter((item) => item.to !== "/audit-log" || canViewAuditLog(roles))
    .filter((item) => item.to !== "/go-live" || canViewGoLive(roles))
    .map((item) =>
      item.children && !canViewPilotReconciliation(roles)
        ? {
            ...item,
            children: item.children.filter(
              (c) => c.to !== "/pilot-reconciliation",
            ),
          }
        : item,
    );
}

/** Pilot reconciliation and its server function need `payroll.run` at org scope. */
export function canViewPilotReconciliation(roles: Role[]): boolean {
  return holdsAtLeast(roles, "payroll.run", "org");
}

export type HomeKind = Role;

export function getHomeTitleForRole(roles: Role[]): HomeKind {
  return primaryRole(roles);
}

/** Roles & access opens for `roles.assign` or `teams.manage` at org scope; each tab checks its own. */
export function canOpenAccess(roles: Role[]): boolean {
  return (
    holdsAtLeast(roles, "roles.assign", "org") ||
    holdsAtLeast(roles, "teams.manage", "org")
  );
}

/** The audit log viewer and its server functions need `audit.view` at org scope. */
export function canViewAuditLog(roles: Role[]): boolean {
  return holdsAtLeast(roles, "audit.view", "org");
}

/** The go-live readiness page and its server function need `system.health` at org scope. */
export function canViewGoLive(roles: Role[]): boolean {
  return holdsAtLeast(roles, "system.health", "org");
}

/** The HR reports screen and its server functions need `reports.hr` at org scope. */
export function canViewHrReports(roles: Role[]): boolean {
  return holdsAtLeast(roles, "reports.hr", "org");
}

export function canReachPath(
  roles: Role[],
  path: string,
  opts?: { skipLevelOverride?: boolean; isSettledAlumni?: boolean },
): boolean {
  const cleanPath = (path.split("?")[0] ?? path).replace(/\/$/, "") || "/";
  if (cleanPath === "" || cleanPath === "/" || cleanPath === "/profile")
    return true;

  // Handle legacy redirects
  if (LEGACY_REDIRECTS[cleanPath]) {
    return canReachPath(roles, LEGACY_REDIRECTS[cleanPath], opts);
  }

  // Holidays is accessible to all authenticated non-alumni employees (linked from Attendance & Policies)
  if (!opts?.isSettledAlumni && cleanPath === "/holidays") {
    return true;
  }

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

  // HR reports need `reports.hr` at org scope, whatever the nav says.
  if (cleanPath === "/hr-reports" && !canViewHrReports(roles)) return false;

  // Employee document management needs `documents.manage` at org scope.
  if (
    cleanPath === "/documents" &&
    !holdsAtLeast(roles, "documents.manage", "org")
  )
    return false;

  // Locations are managed with `policies.manage` at org scope.
  if (
    cleanPath === "/locations" &&
    !holdsAtLeast(roles, "policies.manage", "org")
  )
    return false;

  // HR letters need `letters.issue` at org scope.
  if (cleanPath === "/letters" && !holdsAtLeast(roles, "letters.issue", "org"))
    return false;

  // Pilot reconciliation needs `payroll.run` at org scope.
  if (
    cleanPath === "/pilot-reconciliation" &&
    !canViewPilotReconciliation(roles)
  )
    return false;

  // Loading opening leave balances needs `leave.balance.adjust` at org scope.
  if (
    cleanPath === "/balances-import" &&
    !holdsAtLeast(roles, "leave.balance.adjust", "org")
  )
    return false;

  // Roles & access needs `roles.assign` or `teams.manage` at org scope.
  if (cleanPath === "/access" && !canOpenAccess(roles)) return false;

  // The audit log needs `audit.view` at org scope.
  if (cleanPath === "/audit-log" && !canViewAuditLog(roles)) return false;

  // Go-live readiness needs `system.health` at org scope.
  if (cleanPath === "/go-live" && !canViewGoLive(roles)) return false;

  const canOffboard = holdsAtLeast(roles, "people.offboard", "org");

  // Related auxiliary / deep-link routes reachable when parent section is accessible
  if (reachable.has("/employees")) {
    reachable.add("/employees/bulk-upload");
    // D4: managers may still onboard employees/leads into teams they manage,
    // but only HR/Admin may offboard (F54) — don't grant it just because
    // /employees is reachable via the manager's "People & Teams" nav item.
    reachable.add("/onboard");
    if (canOffboard) {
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
    !canOffboard &&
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
    roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team") ||
    roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
    holdsAtLeast(roles, "attendance.correct", "org")
  );
}

/**
 * Mirrors the `can_manage_team` database policy that guards every `employees.team_id`
 * write (`drizzle/migrations/0007_scoped_admin_policies.sql`).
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
  if (holdsAtLeast(roles, "teams.manage", "org")) return true;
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
  if (holdsAtLeast(roles, "attendance.correct", "org")) return true;
  if (!myEmployeeId) return false;
  if (targetEmployee.skip_level_manager_id === myEmployeeId) return true;

  if (
    roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team") &&
    targetEmployee.team_id
  ) {
    const team = teams.find((t) => t.id === targetEmployee.team_id);
    if (team && team.lead_employee_id === myEmployeeId) return true;
  }

  if (
    roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") &&
    targetEmployee.team_id &&
    managedTeamIds
  ) {
    const set =
      managedTeamIds instanceof Set ? managedTeamIds : new Set(managedTeamIds);
    if (set.has(targetEmployee.team_id)) return true;
  }

  return false;
}
