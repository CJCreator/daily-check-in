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
  | "/settings"
  | "/settings/organization"
  | "/data-retention"
  | "/data-requests"
  | "/mfa"
  | "/system-health"
  | "/access"
  | "/balances-import"
  | "/audit-log"
  | "/go-live";

type NavSubItem = { to: NavPath; label: string };
type NavItem = {
  to: NavPath;
  label: string;
  children?: NavSubItem[];
  /** True for primary-bar items the shell may collapse into "More" on narrow screens. */
  secondary?: boolean;
};

export type SettingsGroupId =
  "organisation" | "people" | "attendance" | "payroll" | "security" | "system";

export type HubId = "team" | "people" | "payroll" | "policies" | "admin" | "me";

/** Desktop content width: `wide` uses the full shell width (as the header), `narrow` a reading column. */
type ContentLayout = "wide" | "narrow";

/** A permission at a minimum scope. */
type NavGrant = readonly [PermissionKey, Scope];

type NavRoute = {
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
  /**
   * Primary-bar item that can move into a "More" menu when the header is too narrow
   * (about 1366px laptops). Ignored for settled alumni, whose four items always show.
   */
  secondary?: boolean;
  /** Listed on the /settings page, under `group`, with a one-line plain description. */
  settings?: { group: SettingsGroupId; description: string };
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
const BASE_ROUTES: readonly NavRoute[] = [
  // Primary bar: daily destinations.
  {
    path: "/home",
    label: "Home",
    keywords: ["dashboard", "check in", "check out"],
    requires: "signed-in",
    placement: "primary",
    alumniLabel: "Former employee vault",
    layout: "wide",
  },
  {
    path: "/mark",
    label: "Attendance",
    keywords: ["calendar", "check in", "check out"],
    requires: SELF("attendance.mark"),
    placement: "primary",
    layout: "narrow",
  },
  {
    path: "/requests",
    label: "Requests",
    paletteLabel: "My requests",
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
    secondary: true,
    paletteLabel: "My payslips",
    keywords: ["salary slip", "pay"],
    requires: SELF("payslip.view"),
    placement: "primary",
    alumniLabel: "My payslips",
    layout: "wide",
  },
  {
    path: "/my-documents",
    label: "Documents",
    secondary: true,
    paletteLabel: "My documents",
    keywords: ["exit letter", "files"],
    requires: SELF("documents.view"),
    placement: "primary",
    alumniLabel: "My documents",
    layout: "wide",
  },

  // Me hub: the rest of self-service.
  {
    path: "/tax-declaration",
    label: "Tax declaration",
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
    label: "My profile",
    requires: "signed-in",
    placement: "me",
    alumniLabel: "My profile",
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
    label: "Attendance report",
    keywords: ["matrix", "month report"],
    requires: [["reports.attendance", "team"]],
    placement: "team",
    layout: "wide",
  },
  {
    path: "/work-hours",
    label: "Work hours",
    keywords: ["shifts", "daily hours"],
    requires: [["worktime.view", "team"]],
    placement: "team",
    layout: "wide",
  },
  {
    path: "/onboarding-checklist",
    label: "Onboarding checklist",
    keywords: ["probation", "tasks"],
    requires: [["people.view", "team"]],
    placement: "team",
    layout: "wide",
  },

  // People hub.
  {
    path: "/employees",
    label: "People",
    keywords: [
      "directory",
      "employees",
      "teams",
      "find employee",
      "former employee",
    ],
    requires: [["people.view", "managed"]],
    placement: "people",
    layout: "wide",
  },
  {
    path: "/onboard",
    label: "Onboard employee",
    keywords: ["invite", "new joiner"],
    requires: [["people.onboard", "managed"]],
    placement: "people",
    layout: "narrow",
  },
  {
    path: "/employees/bulk-upload",
    label: "Bulk onboarding",
    requires: [["people.onboard", "managed"]],
    placement: "unlisted",
    layout: "wide",
  },
  {
    path: "/balances-import",
    settings: {
      group: "attendance",
      description: "Load leave balances for people who already work with you.",
    },
    label: "Opening leave balances",
    requires: ORG("leave.balance.adjust"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/employees/offboarding",
    label: "Offboarding and F&F",
    keywords: ["exit", "full and final", "settlement"],
    // fnf.settle: Admin opens it confirm-only, to confirm settlements HR prepared.
    requires: ORG("people.offboard", "fnf.settle"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/assets",
    settings: {
      group: "people",
      description: "Laptops, phones and other items given to people.",
    },
    label: "Assets",
    requires: ORG("assets.manage"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/documents",
    settings: {
      group: "people",
      description: "Files kept for each employee.",
    },
    label: "Employee documents",
    requires: ORG("documents.manage"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/letters",
    settings: {
      group: "people",
      description: "Offer, experience and other letters.",
    },
    label: "HR letters",
    requires: ORG("letters.issue"),
    placement: "people",
    layout: "wide",
  },
  {
    path: "/hr-reports",
    label: "HR reports",
    keywords: ["headcount", "attrition"],
    requires: ORG("reports.hr"),
    placement: "people",
    layout: "wide",
  },

  // Payroll hub.
  {
    path: "/payroll-runs",
    label: "Payroll runs",
    keywords: ["payroll draft", "publish"],
    // payroll.publish: Admin opens it confirm-only, to publish runs HR finalized.
    requires: ORG("payroll.run", "payroll.publish"),
    placement: "payroll",
    layout: "wide",
  },
  {
    path: "/employees/bulk-salaries",
    settings: {
      group: "payroll",
      description: "Update many salaries at once from a file.",
    },
    label: "Bulk salaries",
    requires: ORG("salary.edit"),
    placement: "payroll",
    layout: "wide",
  },
  {
    path: "/pilot-reconciliation",
    settings: {
      group: "payroll",
      description: "Compare a trial payroll with your current one.",
    },
    label: "Pilot reconciliation",
    requires: ORG("payroll.run"),
    placement: "payroll",
    layout: "wide",
  },

  // Policies hub.
  {
    path: "/policies",
    settings: {
      group: "attendance",
      description: "Shifts, leave rules and the exit policy.",
    },
    label: "Shifts, leave and exit policy",
    keywords: ["policies", "leave rules", "shifts", "exit policy"],
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/chains",
    settings: {
      group: "attendance",
      description: "Who approves each kind of request, and in what order.",
    },
    label: "Approval steps",
    keywords: ["approval chains", "approval flow", "who approves"],
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/locations",
    settings: {
      group: "organisation",
      description: "Office locations used for check-in.",
    },
    label: "Locations",
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/codes",
    settings: {
      group: "attendance",
      description: "The attendance codes people pick, with their colours.",
    },
    label: "Attendance codes",
    requires: ORG("policies.manage"),
    placement: "policies",
    layout: "wide",
  },
  {
    path: "/salary-rules",
    settings: {
      group: "payroll",
      description:
        "How pay and deductions are worked out, including PF, ESI and PT.",
    },
    label: "Salary rules",
    keywords: ["tax", "pf", "esi", "pt", "lop", "loss of pay"],
    requires: ORG("salary.edit"),
    placement: "policies",
    layout: "narrow",
  },

  // Admin hub (spec 6: roles & access, organization, data retention, system health, audit log).
  {
    path: "/access",
    settings: {
      group: "people",
      description: "Who can do what, and which teams each manager looks after.",
    },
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
    settings: {
      group: "organisation",
      description:
        "Company profile, payslip look, email templates and display names.",
    },
    label: "Organization settings",
    keywords: ["company profile", "payslip template", "email templates"],
    requires: ORG("settings.manage"),
    placement: "admin",
    layout: "narrow",
  },
  {
    path: "/data-retention",
    settings: {
      group: "security",
      description: "How long old records are kept before they are removed.",
    },
    label: "Data retention",
    keywords: ["purge"],
    requires: ORG("settings.manage"),
    placement: "admin",
    layout: "wide",
  },
  {
    // HR only: people.edit at company scope. Matches how the page itself decides (data-requests.tsx).
    path: "/data-requests",
    settings: {
      group: "security",
      description: "Handle requests to see, correct or erase personal data.",
    },
    label: "Data requests",
    keywords: ["privacy", "erase", "anonymise", "personal data", "dpdp"],
    requires: ORG("people.edit"),
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/system-health",
    settings: {
      group: "system",
      description: "Check that background jobs and services are running.",
    },
    label: "System health",
    keywords: ["diagnostics", "background jobs", "errors"],
    requires: ORG("system.health"),
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/audit-log",
    settings: {
      group: "security",
      description: "A record of who changed what, and when.",
    },
    label: "Audit log",
    requires: ORG("audit.view"),
    placement: "admin",
    layout: "wide",
  },
  {
    path: "/go-live",
    settings: {
      group: "system",
      description:
        "A checklist of what is still left before you start using CheckInDaily for real.",
    },
    label: "Go-live readiness",
    keywords: ["checklist", "launch", "go live"],
    requires: ORG("system.health"),
    placement: "admin",
    layout: "narrow",
  },
];

/**
 * The settings hub opens for anyone who opens at least one page listed on it, so it is built from
 * the tagged routes' own grants and can never disagree with them.
 */
const SETTINGS_HUB_ROUTE: NavRoute = {
  path: "/settings",
  label: "Settings",
  keywords: ["admin", "configuration", "setup", "preferences"],
  requires: BASE_ROUTES.filter((route) => route.settings).flatMap((route) =>
    route.requires === "signed-in" ? [] : route.requires,
  ),
  placement: "unlisted",
  layout: "wide",
};

export const NAV_ROUTES: readonly NavRoute[] = [
  ...BASE_ROUTES,
  SETTINGS_HUB_ROUTE,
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
      "Directory, onboarding, people who are leaving, documents, assets, letters and HR reports.",
  },
  payroll: {
    label: "Payroll",
    description: "Payroll runs, bulk salary updates and pilot reconciliation.",
  },
  policies: {
    label: "Policies",
    description:
      "Shifts, leave rules, exit policy, approval steps, locations, attendance codes and salary rules.",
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
const HUB_ORDER: readonly HubId[] = [
  "team",
  "people",
  "payroll",
  "policies",
  "admin",
  "me",
];

/** Legacy route redirects for backward-compatibility without 404s. */
export const LEGACY_REDIRECTS: Record<string, NavPath> = {
  "/dashboard": "/home",
  "/attendance": "/mark",
  "/leave": "/requests",
  "/payroll": "/payroll-runs",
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
function getReachableRoutes(roles: Role[], opts?: NavOptions): NavRoute[] {
  return NAV_ROUTES.filter((route) => opens(route, roles, opts));
}

/** The paths settled alumni may open: exactly the alumni nav (Alumni Vault, payslips, documents, profile). */
export const ALUMNI_PATHS: readonly NavPath[] = NAV_ROUTES.filter(
  (route) => route.alumniLabel !== undefined,
).map((route) => route.path);

type ManageHub = {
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
    .map((route) => ({
      to: route.path,
      label: labelFor(route, opts),
      ...(route.secondary && !opts?.isSettledAlumni ? { secondary: true } : {}),
    }));
}

/**
 * The primary bar split for narrow headers: `main` always shows, `more` goes into a "More" menu
 * when the full bar does not fit (about 1366px). Alumni and people with no secondary item get an
 * empty `more`.
 */
export function getPrimaryNavSplit(
  roles: Role[],
  opts?: NavOptions,
): { main: NavItem[]; more: NavItem[] } {
  const items = getPrimaryNav(roles, opts);
  return {
    main: items.filter((item) => !item.secondary),
    more: items.filter((item) => item.secondary),
  };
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

const SETTINGS_GROUPS: readonly { id: SettingsGroupId; label: string }[] = [
  { id: "organisation", label: "Organisation" },
  { id: "people", label: "People" },
  { id: "attendance", label: "Attendance & leave" },
  { id: "payroll", label: "Payroll" },
  { id: "security", label: "Data & security" },
  { id: "system", label: "System" },
];

export type SettingsHubGroup = {
  id: SettingsGroupId;
  label: string;
  items: { to: NavPath; label: string; description: string }[];
};

/**
 * The /settings page: every settings or admin page the person may open, grouped. Groups with no
 * reachable page are left out. Settled alumni get none.
 */
export function getSettingsHub(
  roles: Role[],
  opts?: NavOptions,
): SettingsHubGroup[] {
  if (opts?.isSettledAlumni) return [];
  const reachable = getReachableRoutes(roles, opts);
  const groups: SettingsHubGroup[] = [];
  for (const group of SETTINGS_GROUPS) {
    const items = reachable.flatMap((route) =>
      route.settings?.group === group.id
        ? [
            {
              to: route.path,
              label: route.label,
              description: route.settings.description,
            },
          ]
        : [],
    );
    if (items.length > 0) groups.push({ ...group, items });
  }
  return groups;
}
