/**
 * Pure rules for granting and revoking roles and for assigning manager teams. No database access:
 * the server module (role-grants.server.ts) loads the facts, asks these functions whether the change
 * is allowed, then writes. The screen uses the same functions to disable buttons and show warnings,
 * so the screen and the server cannot disagree.
 *
 * Defaults (also stated in the screen's help text):
 * - Granting or revoking HR or Admin needs `roles.assign` at org scope, and a written reason.
 * - Granting or revoking Team Lead or Manager needs `roles.assign` OR `teams.manage` at org scope.
 * - Employee is held by everyone and cannot be revoked.
 * - Nobody can revoke their own Admin role, and the last active Admin cannot be revoked.
 * - The last active HR Admin cannot be revoked either. public.revoke_role_guarded refuses both (REM-016).
 * - Deactivated, archived, settled and alumni employees cannot be granted roles.
 */
import type { PermissionKey } from "@/lib/permissions";
import { ROLE_LABEL, type Role } from "@/lib/roles";

export type GrantAction = "grant" | "revoke";

/** Permission keys the actor holds at org scope. Only the two this module cares about matter. */
export type ActorPermissions = readonly PermissionKey[];

export type RoleChangeCode =
  | "forbidden"
  | "employee_not_revocable"
  | "reason_required"
  | "self_revoke_admin"
  | "last_admin"
  | "last_hr_admin"
  | "target_inactive";

/**
 * Kept for the screen and the history reader. No rule emits a warning now: the last active HR Admin
 * is refused (code last_hr_admin), as the database refuses it.
 */
export type RoleChangeWarning = "last_hr_admin";

export type RoleChangeVerdict =
  | { ok: true; warnings: RoleChangeWarning[] }
  | { ok: false; code: RoleChangeCode; error: string };

export const MAX_REASON_LENGTH = 500;

/** Roles whose changes need `roles.assign` and a reason. */
const PRIVILEGED_ROLES: readonly Role[] = ["hr_admin", "admin"];

export function isPrivilegedRole(role: Role): boolean {
  return PRIVILEGED_ROLES.includes(role);
}

export function reasonRequired(role: Role): boolean {
  return isPrivilegedRole(role);
}

/** The employee facts that decide whether a role can be granted. */
export type EmployeeStanding = {
  active: boolean | null;
  is_archived?: boolean | null;
  deleted_at?: string | null;
  offboarding_status?: string | null;
};

/**
 * True for an employee who can hold a role today: active, not archived, not deleted, not settled and
 * not alumni. Matches public.is_active_employee_standing in migration 0101, which the guard uses.
 */
export function isEmployeeActive(
  employee: EmployeeStanding | null | undefined,
): boolean {
  if (!employee) return false;
  return (
    employee.active === true &&
    !employee.is_archived &&
    !employee.deleted_at &&
    employee.offboarding_status !== "settled_and_archived" &&
    employee.offboarding_status !== "alumni"
  );
}

/** Whether the actor's permissions are enough to change this role at all. */
export function canChangeRole({
  actorPermissions,
  targetRole,
}: {
  actorPermissions: ActorPermissions;
  targetRole: Role;
}): boolean {
  const rolesAssign = actorPermissions.includes("roles.assign");
  if (isPrivilegedRole(targetRole)) return rolesAssign;
  return rolesAssign || actorPermissions.includes("teams.manage");
}

export type RoleChangeInput = {
  action: GrantAction;
  actorPermissions: ActorPermissions;
  actorUserId: string;
  targetUserId: string;
  targetRole: Role;
  reason?: string | null | undefined;
  /** The target's standing; null when the employee record cannot be found. */
  targetEmployee: EmployeeStanding | null;
  /**
   * How many active people hold `targetRole` today, counting the target when they are active.
   * Only read for revokes of Admin and HR.
   */
  activeHolderCount?: number;
  /** Whether the target is among those active holders. */
  targetHoldsRole?: boolean;
};

function deny(code: RoleChangeCode, error: string): RoleChangeVerdict {
  return { ok: false, code, error };
}

/** The full rule set for one grant or revoke. */
export function canGrantRole(input: RoleChangeInput): RoleChangeVerdict {
  const { action, targetRole } = input;
  const label = ROLE_LABEL[targetRole];

  if (!canChangeRole(input)) {
    return deny(
      "forbidden",
      isPrivilegedRole(targetRole)
        ? `Only people who can assign roles may change the ${label} role.`
        : `You do not have permission to change the ${label} role.`,
    );
  }

  if (action === "revoke" && targetRole === "employee") {
    return deny(
      "employee_not_revocable",
      "Everyone is an employee. This role cannot be revoked.",
    );
  }

  if (action === "grant" && !isEmployeeActive(input.targetEmployee)) {
    return deny(
      "target_inactive",
      "Roles cannot be granted to a deactivated or archived employee.",
    );
  }

  if (reasonRequired(targetRole)) {
    const reason = (input.reason ?? "").trim();
    if (reason.length === 0) {
      return deny(
        "reason_required",
        `Give a reason for changing the ${label} role.`,
      );
    }
  }

  const warnings: RoleChangeWarning[] = [];
  if (action === "revoke") {
    if (targetRole === "admin") {
      if (input.actorUserId === input.targetUserId) {
        return deny(
          "self_revoke_admin",
          "You cannot revoke your own Admin role. Ask another Admin.",
        );
      }
      if (lastActiveHolder(input)) {
        return deny(
          "last_admin",
          "This is the last active Admin. Grant Admin to someone else first.",
        );
      }
    }
    if (targetRole === "hr_admin" && lastActiveHolder(input)) {
      return deny(
        "last_hr_admin",
        "This is the last active HR Admin. Grant HR Admin to someone else first.",
      );
    }
  }
  return { ok: true, warnings };
}

/** True when the target is an active holder and nobody else active holds the role. */
function lastActiveHolder(input: RoleChangeInput): boolean {
  if (!isEmployeeActive(input.targetEmployee)) return false;
  if (input.targetHoldsRole === false) return false;
  return (input.activeHolderCount ?? Number.POSITIVE_INFINITY) <= 1;
}

export const WARNING_TEXT: Record<RoleChangeWarning, string> = {
  last_hr_admin:
    "This is the last active HR Admin. Grant HR Admin to someone else first.",
};

/** Normalised reason for storage: trimmed and capped, or null when empty. */
export function cleanReason(reason: string | null | undefined): string | null {
  const text = (reason ?? "").trim();
  return text ? text.slice(0, MAX_REASON_LENGTH) : null;
}

/* ------------------------------------------------------------- manager teams */

export type ManagerTeamVerdict = { ok: true } | { ok: false; error: string };

/** Assigning or removing a manager's team needs `teams.manage` at org scope, and a Manager target. */
export function canAssignManagerTeam({
  actorPermissions,
  targetRoles,
  targetEmployee,
  action,
}: {
  actorPermissions: ActorPermissions;
  targetRoles: readonly Role[];
  targetEmployee: EmployeeStanding | null;
  action: "assign" | "remove";
}): ManagerTeamVerdict {
  if (!actorPermissions.includes("teams.manage")) {
    return { ok: false, error: "You cannot manage manager teams." };
  }
  if (action === "assign") {
    if (!targetRoles.includes("manager")) {
      return {
        ok: false,
        error: "Only people with the Manager role can be given teams.",
      };
    }
    if (!isEmployeeActive(targetEmployee)) {
      return {
        ok: false,
        error: "Teams cannot be given to a deactivated or archived employee.",
      };
    }
  }
  return { ok: true };
}

/** Audit actions this feature writes, shared with the history reader. */
export const GRANT_AUDIT_ACTIONS = [
  "role_granted",
  "role_revoked",
  "manager_team_assigned",
  "manager_team_removed",
] as const;
export type GrantAuditAction = (typeof GRANT_AUDIT_ACTIONS)[number];

export const GRANT_AUDIT_LABEL: Record<GrantAuditAction, string> = {
  role_granted: "Role granted",
  role_revoked: "Role revoked",
  manager_team_assigned: "Manager team assigned",
  manager_team_removed: "Manager team removed",
};
