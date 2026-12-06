/**
 * Single source of truth for navigation (spec 4.1 principle 5).
 *
 * One registry, `NAV_ROUTES`, lists every authenticated screen with the permission that opens it,
 * where it is listed (primary bar, a Manage hub, or nowhere), its alumni label and its content width.
 * The header (`getPrimaryNav`), the mobile bar (`getMobileBarNav`), the Manage hubs
 * (`getManageHubs`), the command palette (`getAllowedRoutesForRoles` in command-palette.ts), the
 * route guard (`canReachPath`, `resolveGuardRedirect`) and the shell width (`getContentLayout`) are all
 * projections of it, so they cannot disagree about who reaches what.
 */

import type { Role } from "@/lib/roles";
import {
  holdsAtLeast,
  roleGrantsAtLeast,
  type PermissionKey,
  type Scope,
} from "@/lib/permissions";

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
  | "/employees/bulk-upload"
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
  | "/data-requests"
  | "/mfa"
  | "/system-health"
  | "/access"
  | "/balances-import"
  | "/audit-log"
  | "/go-live";

export type NavSubItem = { to: NavPath; label: string };
export type NavItem = { to: NavPath; label: string; children?: NavSubItem[] };

export type HubId = "team" | "people" | "payroll" | "policies" | "admin" | "me";

/** Desktop content width: `wide` uses the full shell width (as the header), `narrow` a reading column. */
export type ContentLayout = "wide" | "narrow";

/** A permission at a minimum scope. */
export type NavGrant = readonly [PermissionKey, Scope];

export type NavRoute = {
  path: NavPath;
  /** Label in the header, hubs and drawer. */
  label: string;
  /** Longer label for the command palette, where there is no surrounding context. */
  paletteLabel?: string;
  /** Extra words the command palette matches on. */
  keywords?: readonly string[];
  /**
   * Who opens the route: any one of the grants, or every signed-in person who is not alumni.
   * Alumni never pass this; they open only routes with an `alumniLabel`.
   */
  requires: "signed-in" | readonly NavGrant[];
  /** Skip-level managers open it without the grant (their approvals inbox). */
  skipLevel?: boolean;
  /** Listed in the primary bar, in one Manage hub, or nowhere (reached from another screen). */
  placement: "primary" | HubId | "unlisted";
  /** Label in the alumni nav. Without one, settled alumni cannot open the route. */
  alumniLabel?: string;
  layout: ContentLayout;
};

export type NavOptions = {
  skipLevelOverride?: boolean;
  isSettledAlumni?: boolean;
};

const SELF = (perm: PermissionKey): readonly NavGrant[] => [[perm, "self"]];
const ORG = (...perms: PermissionKey[]): readonly NavGrant[] =>
  perms.map((perm): NavGrant => [perm, "org"]);

/**
 * The registry. Array order is display order inside the primary bar and inside each hub.
 * Grants follow spec 4.3 and `ROLE_PERMISSIONS`; never name a role here.
 */
export const NAV_ROUTES: readonly NavRoute[] = [
  // Primary bar: daily destinations.
  {
    path: "/home",
    label: "Home",
    keywords: ["dashboard", "cockpit", "check in", "start day"],
    requires: "signed-in",
    placement: "primary",
    alumniLabel: "Alumni Vault",
    layout: "wide",
  },
  {
    path: "/mark",
    label: "Attendance",
    keywords: ["calendar", "mark attendance"],
    requires: SELF("attendance.mark"),
    placement: "primary",
    layout: "narrow",
  },
  {
    path: "/requests",
    label: "Requests",
    paletteLabel: "My Requests",
    keywords: ["leave", "regularization", "correction"],
    requires: SELF("leave.apply"),
    placement: "primary",
    layout: "wide",
  },
  {
    path: "/approvals",
    label: "Approvals",
    keywords: ["approval inbox", "approve"],
    requires: [["request.approve", "team"]],
    skipLevel: true,
    placement: "primary",
    layout: "narrow",
  },
  {
    path: "/my-payslips",
    label: "Payslips",
    paletteLabel: "My Payslips",
    keywords: ["salary slip", "pay"],
    requires: SELF("payslip.view"),
    placement: "primary",
    alumniLabel: "My Payslips",
    layout: "wide",
  },
  {
    path: "/my-documents",
    label: "Documents",
    paletteLabel: "My Documents",
    keywords: ["exit letter", "files"],
    requires: SELF("documents.view"),
    placement: "primary",
    alumniLabel: "My Documents",
    layout: "wide",
  },

  // Me hub: the rest of self-service.
  {
    path: "/tax-declaration",
    label: "Tax Declaration",
    keywords: ["tds", "regime", "form 16"],
    requires: SELF("payslip.view"),
    placement: "me",
    layout: "narrow",
  },
  {
    path: "/reimbursements",
    label: "Reimbursements",
    keywords: ["claims", "expenses"],
    requires: SELF("reimbursement.claim"),
    placement: "me",
    layout: "narrow",
  },
  {
    path: "/holidays",
    label: "Holidays",
    keywords: ["company holidays", "calendar"],
    requires: "signed-in",
    placement: "me",
    layout: "wide",
  },
  {
    path: "/profile",
    label: "My Profile",
    requires: "signed-in",
    placement: "me",
    alumniLabel: "My Profile",
    layout: "narrow",
  },
  {
    // Optional for everyone who signs in with a password; HR and Admin must set it up (src/lib/mfa.ts).
    // The page sits outside the signed-in guard, so this entry only lists it in the menu.
    path: "/mfa",
    label: "Two-step sign-in",
    keywords: ["mfa", "authenticator", "security", "2fa", "two step"],
    requires: "signed-in",
    placement: "me",
    layout: "narrow",
  },

  // Team hub: approvers' views of the people they look after.
  {
    path: "/report",
    label: "Attendance Report",
    keywords: ["matrix", "month report"],
    requires: [["reports.attendance", "team"]],
    placement: "team",
    layout: "wide",
  },
  {
    path: "/work-hours",
    label: "Work Hours",
    keywords: ["shifts", "daily hours"],
    requires: [["worktime.view", "team"]],
    placement: "team",
    layout: "wide",
  },
  {
    path: "/onboarding-checklist",
    label: "Onboarding Checklist",
    keywords: ["probation", "tasks"],
    requires: [["people.view", "team"]],
    placement: "team",
    layout: "wide",
  },

  // People hub.
  {
    path: "/employees",
    label: "People & Teams",
    keywords: ["directory", "employees", "find employee"],
    requires: [["people.view", "managed"]],
    placement: "people",
    layout: "wide",
  },
  {
    path: "/onboard",
    label: "Onboard Employee",
    keywords: ["invite", "new joiner"],
    requires: [["people.onboard", "managed"]],
    placement: "people",
    layout: "narrow",
  },
  {
    path: "/employees/bulk-upload",
    label: "Bulk Onboarding",
    requires: [["people.onboard", "managed"]],
    placement: "unlisted",
    layout: "wide",
  },
  {
    path: "/balances-import",
    label: "Opening Leave Balances",
    requires: ORG("leave.balance.adjust"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/employees/offboarding",
    label: "Offboarding & F&F",
    keywords: ["exit", "full and final", "settlement"],
    // fnf.settle: Admin opens it confirm-only, to confirm settlements HR prepared.
    requires: ORG("people.offboard", "fnf.settle"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/assets",
    label: "Assets",
    requires: ORG("assets.manage"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/documents",
    label: "Employee Documents",
    requires: ORG("documents.manage"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/letters",
    label: "HR Letters",
    requires: ORG("letters.issue"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/hr-reports",
    label: "HR Reports",
    keywords: ["headcount", "attrition"],
    requires: ORG("reports.hr"),
    placement: "people",
    layout: "wide",
  },

  // Payroll hub.
  {
    path: "/payroll-runs",
    label: "Payroll Runs",
    keywords: ["payroll draft", "publish"],
    // payroll.publish: Admin opens it confirm-only, to publish runs HR finalized.
    requires: ORG("payroll.run", "payroll.publish"),
    placement: "payroll",
    layout: "wide",
  },
  {
    path: "/employees/bulk-salaries",
    label: "Bulk Salaries",
    requires: ORG("salary.edit"),
    placement: "payroll",
    layout: "wide",
  },
  {
    path: "/pilot-reconciliation",
    label: "Pilot Reconciliation",
    requires: ORG("payroll.run"),
    placement: "payroll",
    layout: "wide",
  },

  // Policies hub.
  {
    path: "/policies",
    label: "Shifts, Leave & Exit Policy",
    keywords: ["policies", "leave rules", "shifts", "exit policy"],
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/chains",
    label: "Approval Chains",
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/locations",
    label: "Locations",
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/codes",
    label: "Attendance Codes",
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/salary-rules",
    label: "Salary Rules",
    keywords: ["tax", "pf", "esi"],
    requires: ORG("salary.edit"),
    placement: "policies",
    layout: "narrow",
  },

  // Admin hub (spec 6: roles & access, organization, data retention, system health, audit log).
  {
    path: "/access",
    label: "Roles & access",
    keywords: ["permissions", "roles", "manager teams"],
    requires: [
      ["roles.assign", "org"],
      ["teams.manage", "org"],
    ],
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/settings/organization",
    label: "Organization Settings",
    keywords: ["company profile", "payslip template", "email templates"],
    requires: ORG("settings.manage"),
    placement: "admin",
    layout: "narrow",
  },
  {
    path: "/data-retention",
    label: "Data Retention",
    keywords: ["purge"],
    requires: ORG("settings.manage"),
    placement: "admin",
    layout: "wide",
  },
  {
    // HR only: people.edit at company scope. Matches how the page itself decides (data-requests.tsx).
    path: "/data-requests",
    label: "Data Requests",
    keywords: ["privacy", "erase", "anonymise", "personal data", "dpdp"],
    requires: ORG("people.edit"),
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/system-health",
    label: "System Health",
    keywords: ["sweeps", "diagnostics", "jobs"],
    requires: ORG("system.health"),
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/audit-log",
    label: "Audit log",
    requires: ORG("audit.view"),
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/go-live",
    label: "Go-live readiness",
    keywords: ["checklist", "cutover"],
    requires: ORG("system.health"),
    placement: "admin",
    layout: "narrow",
  },
];

const HUB_META: Record<HubId, { label: string; description: string }> = {
  team: {
    label: "Team",
    description:
      "Attendance report, working hours and onboarding tasks for the people you look after.",
  },
  people: {
    label: "People",
    description:
      "Directory, onboarding, departures, documents, assets, letters and HR reports.",
  },
  payroll: {
    label: "Payroll",
    description: "Payroll runs, bulk salary updates and pilot reconciliation.",
  },
  policies: {
    label: "Policies",
    description:
      "Shifts, leave rules, exit policy, approval chains, locations, attendance codes and salary rules.",
  },
  admin: {
    label: "Admin",
    description:
      "Roles and access, organization settings, data retention, data requests, system health, audit log and go-live readiness.",
  },
  me: {
    label: "Me",
    description:
      "Tax declaration, reimbursements, holidays, your profile and two-step sign-in.",
  },
};

/** Hub display order in the Manage launcher, the drawer and grouped nav. */
export const HUB_ORDER: readonly HubId[] = [
  "team",
  "people",
  "payroll",
  "policies",
  "admin",
  "me",
];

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

/** True when the person (roles plus alumni and skip-level state) may open the registry entry. */
function opens(route: NavRoute, roles: Role[], opts?: NavOptions): boolean {
  if (opts?.isSettledAlumni) return route.alumniLabel !== undefined;
  if (route.skipLevel && opts?.skipLevelOverride) return true;
  if (route.requires === "signed-in") return true;
  return route.requires.some(([perm, scope]) =>
    holdsAtLeast(roles, perm, scope),
  );
}

function labelFor(route: NavRoute, opts?: NavOptions): string {
  return opts?.isSettledAlumni && route.alumniLabel
    ? route.alumniLabel
    : route.label;
}

/** Every registry entry the person may open, in registry order (listed and unlisted). */
export function getReachableRoutes(
  roles: Role[],
  opts?: NavOptions,
): NavRoute[] {
  return NAV_ROUTES.filter((route) => opens(route, roles, opts));
}

/** The paths settled alumni may open: exactly the alumni nav (Alumni Vault, payslips, documents, profile). */
export const ALUMNI_PATHS: readonly NavPath[] = NAV_ROUTES.filter(
  (route) => route.alumniLabel !== undefined,
).map((route) => route.path);

export type ManageHub = {
  id: HubId;
  label: string;
  description: string;
  primaryAction: { to: NavPath; label: string };
  links: { to: NavPath; label: string }[];
};

/**
 * The primary bar: Home, Attendance, Requests, Approvals (when the person approves) and the
 * personal Payslips and Documents. Settled alumni get the four alumni items instead.
 */
export function getPrimaryNav(roles: Role[], opts?: NavOptions): NavItem[] {
  return getReachableRoutes(roles, opts)
    .filter(
      (route) =>
        route.placement === "primary" ||
        // Alumni see their four items as one flat bar, whatever their usual placement.
        Boolean(opts?.isSettledAlumni),
    )
    .map((route) => ({ to: route.path, label: labelFor(route, opts) }));
}

/** The mobile bottom bar: the first four primary items (alumni: their four items). */
export function getMobileBarNav(roles: Role[], opts?: NavOptions): NavItem[] {
  return getPrimaryNav(roles, opts).slice(0, 4);
}

/**
 * The Manage launcher hubs, built from the registry: Team, People, Payroll, Policies, Admin and Me.
 * A hub appears when the person opens at least one of its links. Alumni get none.
 */
export function getManageHubs(roles: Role[], opts?: NavOptions): ManageHub[] {
  if (opts?.isSettledAlumni) return [];
  const reachable = getReachableRoutes(roles, opts);
  const hubs: ManageHub[] = [];
  for (const id of HUB_ORDER) {
    const links = reachable
      .filter((route) => route.placement === id)
      .map((route) => ({ to: route.path, label: route.label }));
    const first = links[0];
    if (!first) continue;
    hubs.push({
      id,
      label: HUB_META[id].label,
      description: HUB_META[id].description,
      primaryAction: first,
      links,
    });
  }
  return hubs;
}

/** Whether the launcher holds management hubs ("Manage") or only self-service ("More"). */
export function getLauncherLabel(hubs: ManageHub[]): "Manage" | "More" {
  return hubs.some((hub) => hub.id !== "me") ? "Manage" : "More";
}

/**
 * Every listed destination the person may open, in display order: the primary items, then each
 * hub's links. A hub's first link stands for the hub (hub label, all hub links as `children`) so
 * callers that walk the grouped shape still see it; the other hub links are listed flat as well.
 */
export function getNavForRole(roles: Role[], opts?: NavOptions): NavItem[] {
  const items: NavItem[] = [...getPrimaryNav(roles, opts)];
  for (const hub of getManageHubs(roles, opts)) {
    hub.links.forEach((link, i) => {
      items.push(
        i === 0
          ? { to: link.to, label: hub.label, children: hub.links }
          : { to: link.to, label: link.label },
      );
    });
  }
  return items;
}

/** Normalises a location: drops the query string and a trailing slash. */
function cleanPathOf(path: string): string {
  return (path.split("?")[0] ?? path).replace(/\/$/, "") || "/";
}

/** The most specific registry entry for a path: an exact match, else the longest parent path. */
export function findNavRoute(path: string): NavRoute | undefined {
  const clean = cleanPathOf(path);
  let best: NavRoute | undefined;
  for (const route of NAV_ROUTES) {
    const matches = clean === route.path || clean.startsWith(`${route.path}/`);
    if (matches && (!best || route.path.length > best.path.length)) {
      best = route;
    }
  }
  return best;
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

/**
 * The guard's question: may this person open this path? Answered from the registry entry for the
 * path (nested paths inherit from the most specific parent). Unknown paths are denied.
 */
export function canReachPath(
  roles: Role[],
  path: string,
  opts?: NavOptions,
): boolean {
  const cleanPath = cleanPathOf(path);
  if (cleanPath === "/") return true;

  const legacy = LEGACY_REDIRECTS[cleanPath];
  if (legacy) return canReachPath(roles, legacy, opts);

  const route = findNavRoute(cleanPath);
  // Deny-by-default: any authenticated path not in the registry is blocked.
  if (!route) return false;
  return opens(route, roles, opts);
}

/**
 * The route guard's decision: where to send the person instead, or null to let them in.
 * `/home` is always reachable for a signed-in person, so the redirect cannot loop.
 */
export function resolveGuardRedirect(
  roles: Role[],
  pathname: string,
  opts?: NavOptions,
): NavPath | null {
  const legacy = LEGACY_REDIRECTS[cleanPathOf(pathname)];
  if (legacy) return legacy;
  return canReachPath(roles, pathname, opts) ? null : "/home";
}

/**
 * Desktop content width for a path, decided here rather than per screen: table-heavy screens use
 * the full shell width, form screens keep the narrow reading column. Unknown paths stay narrow.
 */
export function getContentLayout(path: string): ContentLayout {
  return findNavRoute(path)?.layout ?? "narrow";
}

/**
 * The page heading for a path, taken from the menu list. Only an exact match counts, so a detail
 * page under a menu entry keeps its own heading. Returns undefined when the menu has no entry.
 */
export function getPageTitle(
  path: string,
  opts?: NavOptions,
): string | undefined {
  const clean = cleanPathOf(path);
  const route = NAV_ROUTES.find((r) => r.path === clean);
  return route ? labelFor(route, opts) : undefined;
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
