/**
 * Single source of truth for the HRMS permission matrix.
 *
 * The database grants (the seed in drizzle/migrations/0068_permissions_catalogue.sql plus the
 * later role_permissions migrations, such as 0082 and 0114) must match this file exactly.
 * tests/unit/permissions-matrix.test.ts fails if they drift.
 */

export const ROLE_KEYS = [
  "employee",
  "team_lead",
  "manager",
  "hr_admin",
  "admin",
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const SCOPES = ["self", "team", "managed", "org"] as const;
export type Scope = (typeof SCOPES)[number];

/** Higher rank = wider reach. */
export const SCOPE_RANK: Record<Scope, number> = {
  self: 0,
  team: 1,
  managed: 2,
  org: 3,
};

export const PERMISSIONS = {
  "attendance.mark": "Mark own attendance (check in and check out)",
  "leave.apply": "Apply for leave",
  "regularization.request": "Request attendance regularization",
  "reimbursement.claim": "Submit reimbursement claims",
  "payslip.view": "View own payslips",
  "documents.view": "View own documents",
  "people.view": "View employee profiles",
  "attendance.correct": "Correct attendance records",
  "request.approve": "Approve or reject employee requests",
  "reports.attendance": "View attendance reports",
  "worktime.view": "View working-time details",
  "worktime.edit": "Edit or check in work sessions and breaks for others",
  "people.edit": "Edit employee profiles",
  "people.onboard": "Onboard new employees",
  "people.offboard": "Offboard employees",
  "teams.manage": "Manage teams and reporting lines",
  "leave.balance.adjust": "Adjust leave balances",
  "policies.manage": "Manage company policies",
  "documents.manage": "Manage employee documents",
  "letters.issue": "Issue letters to employees",
  "assets.manage": "Manage company assets",
  "reports.hr": "View HR reports",
  "announcements.send": "Send company announcements",
  "salary.view": "View salary details",
  "salary.edit": "Edit salary details",
  "payroll.run": "Run payroll",
  "payroll.publish": "Publish payroll",
  "fnf.settle": "Settle full and final payments",
  "statutory.export": "Export statutory filings",
  "roles.assign": "Assign roles to users",
  "settings.manage": "Manage system settings",
  "system.health": "View system health",
  "audit.view": "View audit logs",
} as const satisfies Record<string, string>;

export type PermissionKey = keyof typeof PERMISSIONS;

/** Permissions every role holds, scoped to the caller's own records. */
const SELF_PERMISSIONS = {
  "attendance.mark": "self",
  "leave.apply": "self",
  "regularization.request": "self",
  "reimbursement.claim": "self",
  "payslip.view": "self",
  "documents.view": "self",
} as const satisfies Partial<Record<PermissionKey, Scope>>;

export const ROLE_PERMISSIONS: Record<
  RoleKey,
  Partial<Record<PermissionKey, Scope>>
> = {
  employee: { ...SELF_PERMISSIONS },
  team_lead: {
    ...SELF_PERMISSIONS,
    "people.view": "team",
    "attendance.correct": "team",
    "request.approve": "team",
    "reports.attendance": "team",
    "worktime.view": "team",
  },
  manager: {
    ...SELF_PERMISSIONS,
    "people.view": "managed",
    "attendance.correct": "managed",
    "request.approve": "managed",
    "reports.attendance": "managed",
    "worktime.view": "managed",
    "worktime.edit": "managed",
    "people.onboard": "managed",
  },
  hr_admin: {
    ...SELF_PERMISSIONS,
    "people.view": "org",
    "attendance.correct": "org",
    "request.approve": "org",
    "reports.attendance": "org",
    "worktime.view": "org",
    "worktime.edit": "org",
    "people.edit": "org",
    "people.onboard": "org",
    "people.offboard": "org",
    "teams.manage": "org",
    "leave.balance.adjust": "org",
    "policies.manage": "org",
    "documents.manage": "org",
    "letters.issue": "org",
    "assets.manage": "org",
    "reports.hr": "org",
    "announcements.send": "org",
    "salary.view": "org",
    "salary.edit": "org",
    "payroll.run": "org",
    "payroll.publish": "org",
    "fnf.settle": "org",
    "statutory.export": "org",
    "roles.assign": "org",
    "settings.manage": "org",
    "system.health": "org",
    "audit.view": "org",
  },
  // Spec 4.3: self-service like everyone, plus system administration. payroll.publish (0082) and
  // fnf.settle (0114) are held to confirm as the second person; the database refuses a confirmer
  // who is also the preparer.
  admin: {
    ...SELF_PERMISSIONS,
    "announcements.send": "org",
    "payroll.publish": "org",
    "fnf.settle": "org",
    "roles.assign": "org",
    "settings.manage": "org",
    "system.health": "org",
    "audit.view": "org",
  },
};

/**
 * Returns the widest scope granted to any of the given roles for a permission,
 * or null when none of them grant it.
 */
export function widestScope(
  roles: readonly RoleKey[],
  perm: PermissionKey,
): Scope | null {
  let widest: Scope | null = null;
  for (const role of roles) {
    const scope = ROLE_PERMISSIONS[role][perm];
    if (scope === undefined) continue;
    if (widest === null || SCOPE_RANK[scope] > SCOPE_RANK[widest]) {
      widest = scope;
    }
  }
  return widest;
}

/**
 * How the caller relates to the record being acted on.
 *
 * `isAnyTarget` means "no specific employee" (for example a list or a report).
 * In that case the check passes for any scope, and row filtering is left to the database.
 */
export type ScopeRelation = {
  isSelf: boolean;
  isTeamLeadOfTarget: boolean;
  managesTargetTeam: boolean;
  isAnyTarget: boolean;
};

/** Pure check that a scope reaches a target described by the relation. */
export function scopeCovers(scope: Scope, relation: ScopeRelation): boolean {
  switch (scope) {
    case "org":
      return true;
    case "managed":
      return relation.isAnyTarget || relation.managesTargetTeam;
    case "team":
      return relation.isAnyTarget || relation.isTeamLeadOfTarget;
    case "self":
      return relation.isAnyTarget || relation.isSelf;
  }
}

/**
 * True when any of the roles grants `perm` at `scope` or wider. Use this to ask whether a person can
 * act at least at a given reach: holdsAtLeast(roles, "request.approve", "managed") is true for a
 * manager and for HR, and false for a team lead.
 */
export function holdsAtLeast(
  roles: readonly RoleKey[],
  perm: PermissionKey,
  scope: Scope,
): boolean {
  const widest = widestScope(roles, perm);
  return widest !== null && SCOPE_RANK[widest] >= SCOPE_RANK[scope];
}

/**
 * True when the one named role grants `perm` at `scope` or wider. Use this where the rule belongs to a
 * role's own reach and must not be satisfied by another role's wider grant, for example a team lead's
 * approval of a team stage, which a manager must not get through the manager's broader reach.
 */
export function roleGrantsAtLeast(
  roles: readonly RoleKey[],
  role: RoleKey,
  perm: PermissionKey,
  scope: Scope,
): boolean {
  if (!roles.includes(role)) return false;
  const granted = ROLE_PERMISSIONS[role][perm];
  return granted !== undefined && SCOPE_RANK[granted] >= SCOPE_RANK[scope];
}

/**
 * How a person may use a maker-checker screen (CONTEXT.md, Owner Override):
 * "full" prepares and edits, "confirm" only confirms or publishes what someone else prepared
 * (Admin, spec 4.3), "none" cannot open it. The UI uses this to hide edit controls; the server
 * and database refuse edits on their own.
 */
export type ScreenAccess = "full" | "confirm" | "none";

/** /payroll-runs: payroll.run edits, payroll.publish alone is confirm-only. */
export function payrollScreenAccess(roles: readonly RoleKey[]): ScreenAccess {
  if (holdsAtLeast(roles, "payroll.run", "org")) return "full";
  if (holdsAtLeast(roles, "payroll.publish", "org")) return "confirm";
  return "none";
}

/** /employees/offboarding: HR runs offboarding; fnf.settle alone is confirm-only. */
export function offboardingScreenAccess(
  roles: readonly RoleKey[],
): ScreenAccess {
  if (
    holdsAtLeast(roles, "people.offboard", "org") &&
    holdsAtLeast(roles, "people.edit", "org")
  )
    return "full";
  if (holdsAtLeast(roles, "fnf.settle", "org")) return "confirm";
  return "none";
}
