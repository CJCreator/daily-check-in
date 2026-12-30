/**
 * Role grants, role revocations and manager-team assignments, written with the service-role client.
 *
 * `grantRole` and `revokeRole` are the one path for changing `user_roles`: the Roles & access screen
 * calls them today, and the employee dialog and onboarding are meant to call them next. Neither
 * checks who the caller is: the server function resolves the caller's permissions and passes them in
 * as `actor.permissions`, and the rules in role-grants.ts decide.
 *
 * Every change writes an audit row with `critical: true`. If that row cannot be written the change
 * is undone and the call fails, so a role never changes without a record.
 *
 * Last-Admin guard. Removing an Admin or an HR Admin goes through the database function
 * public.revoke_role_guarded (migration 0098, guarded for both roles by 0101). It takes the advisory
 * lock first, refuses to remove the last active holder, and deletes in the same transaction, so there
 * is never a moment with no holder and two revokes at once cannot both succeed. The database triggers
 * from 0101 take the same lock before any row lock, so a direct write cannot deadlock with this path.
 * tests/integration/real-db-role-grants.test.ts races it over real connections. RoleRowStore is the
 * seam the unit tests replace.
 */
import { hasOrgPermission, type UserClient } from "@/lib/authz.server";
import type { PermissionKey } from "@/lib/permissions";
import {
  canAssignManagerTeam,
  canGrantRole,
  cleanReason,
  isEmployeeActive,
  type ActorPermissions,
  type EmployeeStanding,
  type RoleChangeCode,
  type RoleChangeWarning,
} from "@/lib/role-grants";
import type { Role } from "@/lib/roles";
import { undoStep } from "@/lib/audit-events.server";
import { recordAuditLog } from "@/lib/security";
import { dbError } from "@/lib/server-utils.server";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

export type Actor = { userId: string; permissions: ActorPermissions };
export type Target = { userId: string; employeeId: string };

type RoleChangeResult = {
  changed: boolean;
  warnings: RoleChangeWarning[];
  previousRoles: Role[];
  roles: Role[];
};

export class RoleChangeError extends Error {
  constructor(
    message: string,
    readonly code: RoleChangeCode | "not_found",
  ) {
    super(message);
    this.name = "RoleChangeError";
  }
}

export const ACCESS_PERMISSIONS: readonly PermissionKey[] = [
  "roles.assign",
  "teams.manage",
];

/**
 * The caller as the rules see them: the access permissions they hold at org scope. Throws when they
 * hold none, so a caller with no access reads nothing about who holds which role.
 */
export async function loadRoleActor(
  supabase: UserClient,
  userId: string,
): Promise<Actor> {
  const answers = await Promise.all(
    ACCESS_PERMISSIONS.map((key) => hasOrgPermission(supabase, key)),
  );
  const permissions = ACCESS_PERMISSIONS.filter((_, i) => answers[i]);
  if (permissions.length === 0) {
    throw new RoleChangeError(
      "You do not have permission to change roles.",
      "forbidden",
    );
  }
  return { userId, permissions };
}

export async function resolveRoleTarget(
  db: AdminClient,
  userId: string,
): Promise<Target> {
  const { data, error } = await db
    .from("employees")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  if (!data)
    throw new RoleChangeError("That employee was not found.", "not_found");
  return { userId, employeeId: data.id as string };
}

/**
 * "blocked" is the last active Admin, "blocked_hr" the last active HR Admin. The names keep the
 * original Admin outcome, which callers and tests already use.
 */
export type RevokeOutcome = "deleted" | "blocked" | "blocked_hr" | "absent";

export type RoleRowStore = {
  /**
   * Removes the row through public.revoke_role_guarded: "blocked" or "blocked_hr" when it was the last
   * active Admin or HR Admin (nothing was removed), "absent" when the person did not hold the role.
   */
  revokeGuarded(userId: string, role: Role): Promise<RevokeOutcome>;
  /** Plain delete, used only to undo a grant whose audit row could not be written. */
  deleteRole(userId: string, role: Role): Promise<boolean>;
  insertRole(userId: string, role: Role): Promise<void>;
  /** People holding the role who are active, not archived and not settled. */
  activeHolderCount(role: Role): Promise<number>;
};

const LAST_ADMIN_MESSAGE = "last_active_admin";
const LAST_HR_ADMIN_MESSAGE = "last_active_hr_admin";

export function supabaseRoleStore(db: AdminClient): RoleRowStore {
  return {
    async revokeGuarded(userId, role) {
      const { data, error } = await db.rpc("revoke_role_guarded", {
        _user_id: userId,
        _role: role,
      });
      if (error) {
        if (error.message.includes(LAST_ADMIN_MESSAGE)) return "blocked";
        if (error.message.includes(LAST_HR_ADMIN_MESSAGE)) return "blocked_hr";
        throw dbError(error, "Could not process employee details.");
      }
      return data === true ? "deleted" : "absent";
    },
    async deleteRole(userId, role) {
      const { data, error } = await db
        .from("user_roles")
        .delete()
        .eq("user_id", userId)
        .eq("role", role)
        .select("id");
      if (error) throw dbError(error, "Could not load user roles.");
      return (data ?? []).length > 0;
    },
    async insertRole(userId, role) {
      const { error } = await db
        .from("user_roles")
        .insert({ user_id: userId, role });
      if (error && error.code !== "23505")
        throw dbError(error, "Could not save user roles.");
    },
    async activeHolderCount(role) {
      const { data: holders, error } = await db
        .from("user_roles")
        .select("user_id")
        .eq("role", role);
      if (error) throw dbError(error, "Could not load user roles.");
      const ids = (holders ?? []).map((r: { user_id: string }) => r.user_id);
      if (ids.length === 0) return 0;
      const { data: people, error: peopleError } = await db
        .from("employees")
        .select("user_id, active, is_archived, deleted_at, offboarding_status")
        .in("user_id", ids);
      if (peopleError)
        throw dbError(peopleError, "Could not load employee details.");
      return (people ?? []).filter((p: EmployeeStanding) => isEmployeeActive(p))
        .length;
    },
  };
}

async function putBack(store: RoleRowStore, userId: string, role: Role) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await store.insertRole(userId, role);
      return;
    } catch (err) {
      lastError = err;
    }
  }
  console.error("Could not restore a role row", { userId, role, lastError });
  throw new Error(
    `The ${role} role could not be restored for user ${userId}. Check Roles & access now.`,
  );
}

type EmployeeRow = EmployeeStanding & {
  id: string;
  user_id: string | null;
  name: string;
};

async function loadEmployee(
  db: AdminClient,
  target: Target,
): Promise<EmployeeRow> {
  const { data, error } = await db
    .from("employees")
    .select(
      "id, user_id, name, active, is_archived, deleted_at, offboarding_status",
    )
    .eq("id", target.employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  if (!data || data.user_id !== target.userId) {
    throw new RoleChangeError("That employee was not found.", "not_found");
  }
  return data as EmployeeRow;
}

async function loadRoles(db: AdminClient, userId: string): Promise<Role[]> {
  const { data, error } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw dbError(error, "Could not load user roles.");
  return (data ?? []).map((r: { role: Role }) => r.role);
}

/** `subjectId` is the user for a role change, the manager's employee row for a team change. */
function undoTrace(
  actor: Actor,
  subjectId: string,
  role: Role,
  step: string,
  teamId?: string,
) {
  return {
    actorUserId: actor.userId,
    action: "role_change_undo_failed",
    entityType: "user_roles",
    entityId: subjectId,
    metadata: { role, step, ...(teamId ? { teamId } : {}) },
  };
}

async function auditCritical(
  db: AdminClient,
  entry: {
    actorUserId: string;
    action: string;
    entityType: string;
    entityId: string;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  await recordAuditLog(db, entry, { critical: true });
}

export async function grantRole(
  db: AdminClient,
  actor: Actor,
  target: Target,
  role: Role,
  reason?: string | null,
  store: RoleRowStore = supabaseRoleStore(db),
): Promise<RoleChangeResult> {
  const employee = await loadEmployee(db, target);
  const previousRoles = await loadRoles(db, target.userId);

  const verdict = canGrantRole({
    action: "grant",
    actorPermissions: actor.permissions,
    actorUserId: actor.userId,
    targetUserId: target.userId,
    targetRole: role,
    reason,
    targetEmployee: employee,
  });
  if (!verdict.ok) throw new RoleChangeError(verdict.error, verdict.code);

  if (previousRoles.includes(role)) {
    return {
      changed: false,
      warnings: [],
      previousRoles,
      roles: previousRoles,
    };
  }

  await store.insertRole(target.userId, role);
  const roles = [...previousRoles, role];
  try {
    await auditCritical(db, {
      actorUserId: actor.userId,
      action: "role_granted",
      entityType: "user_roles",
      entityId: target.userId,
      metadata: {
        targetUserId: target.userId,
        targetEmployeeId: target.employeeId,
        role,
        previousRoles,
        roles,
        reason: cleanReason(reason),
      },
    });
  } catch (err) {
    await undoStep(
      db,
      undoTrace(actor, target.userId, role, "remove_granted_role"),
      () => store.deleteRole(target.userId, role),
    );
    throw err;
  }
  return { changed: true, warnings: [], previousRoles, roles };
}

export async function revokeRole(
  db: AdminClient,
  actor: Actor,
  target: Target,
  role: Role,
  reason?: string | null,
  store: RoleRowStore = supabaseRoleStore(db),
): Promise<RoleChangeResult> {
  const employee = await loadEmployee(db, target);
  const previousRoles = await loadRoles(db, target.userId);
  const holds = previousRoles.includes(role);

  const needsCount = role === "admin" || role === "hr_admin";
  const verdict = canGrantRole({
    action: "revoke",
    actorPermissions: actor.permissions,
    actorUserId: actor.userId,
    targetUserId: target.userId,
    targetRole: role,
    reason,
    targetEmployee: employee,
    targetHoldsRole: holds,
    ...(needsCount && holds
      ? { activeHolderCount: await store.activeHolderCount(role) }
      : {}),
  });
  if (!verdict.ok) throw new RoleChangeError(verdict.error, verdict.code);

  if (!holds) {
    return {
      changed: false,
      warnings: [],
      previousRoles,
      roles: previousRoles,
    };
  }

  // The database function enforces the last-Admin floor again at delete time, under a lock.
  const outcome = await store.revokeGuarded(target.userId, role);
  if (outcome === "blocked") {
    throw new RoleChangeError(
      "This is the last active Admin. Grant Admin to someone else first.",
      "last_admin",
    );
  }
  if (outcome === "blocked_hr") {
    throw new RoleChangeError(
      "This is the last active HR Admin. Grant HR Admin to someone else first.",
      "last_hr_admin",
    );
  }
  const roles = previousRoles.filter((r) => r !== role);
  if (outcome === "absent") {
    return { changed: false, warnings: [], previousRoles: roles, roles };
  }

  // Ending team lead also ends the lead assignment, so teams do not name a lead without the role.
  let clearedLeadTeamIds: string[] = [];
  if (role === "team_lead") {
    const { data, error } = await db
      .from("teams")
      .update({ lead_employee_id: null })
      .eq("lead_employee_id", target.employeeId)
      .select("id");
    if (error) {
      const restored = await undoStep(
        db,
        undoTrace(actor, target.userId, role, "restore_role"),
        () => putBack(store, target.userId, role),
      );
      if (!restored)
        throw new Error(
          "The role was removed and could not be restored. Check Roles & access now.",
        );
      throw dbError(error, "Could not load teams.");
    }
    clearedLeadTeamIds = (data ?? []).map((t: { id: string }) => t.id);
  }

  try {
    await auditCritical(db, {
      actorUserId: actor.userId,
      action: "role_revoked",
      entityType: "user_roles",
      entityId: target.userId,
      metadata: {
        targetUserId: target.userId,
        targetEmployeeId: target.employeeId,
        role,
        previousRoles,
        roles,
        reason: cleanReason(reason),
        ...(clearedLeadTeamIds.length > 0 ? { clearedLeadTeamIds } : {}),
      },
    });
  } catch (err) {
    const trace = undoTrace(actor, target.userId, role, "restore_role");
    const restored = await undoStep(
      db,
      {
        ...trace,
        metadata: {
          ...trace.metadata,
          ...(clearedLeadTeamIds.length > 0 ? { clearedLeadTeamIds } : {}),
        },
      },
      () => putBack(store, target.userId, role),
    );
    // Without the role back, no team may name this person as its lead.
    if (!restored)
      throw new Error(
        "The role was removed and could not be restored. Check Roles & access now.",
      );
    for (const teamId of clearedLeadTeamIds) {
      await undoStep(
        db,
        undoTrace(actor, target.userId, role, "restore_team_lead", teamId),
        () =>
          db
            .from("teams")
            .update({ lead_employee_id: target.employeeId })
            .eq("id", teamId),
      );
    }
    throw err;
  }
  return { changed: true, warnings: verdict.warnings, previousRoles, roles };
}

type ManagerTeamChange = { managerEmployeeId: string; teamId: string };

async function loadManagerContext(db: AdminClient, input: ManagerTeamChange) {
  const { data: emp, error } = await db
    .from("employees")
    .select(
      "id, user_id, name, active, is_archived, deleted_at, offboarding_status",
    )
    .eq("id", input.managerEmployeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load employee details.");
  if (!emp)
    throw new RoleChangeError("That employee was not found.", "not_found");
  const { data: team, error: teamError } = await db
    .from("teams")
    .select("id, name")
    .eq("id", input.teamId)
    .maybeSingle();
  if (teamError) throw dbError(teamError, "Could not load teams.");
  if (!team) throw new RoleChangeError("That team was not found.", "not_found");
  const roles = emp.user_id ? await loadRoles(db, emp.user_id) : [];
  return { emp: emp as EmployeeRow, team, roles };
}

export async function assignManagerTeam(
  db: AdminClient,
  actor: Actor,
  input: ManagerTeamChange,
): Promise<{ changed: boolean }> {
  const { emp, team, roles } = await loadManagerContext(db, input);
  const verdict = canAssignManagerTeam({
    actorPermissions: actor.permissions,
    targetRoles: roles,
    targetEmployee: emp,
    action: "assign",
  });
  if (!verdict.ok) throw new RoleChangeError(verdict.error, "forbidden");

  const { data: inserted, error } = await db
    .from("manager_teams")
    .insert({
      manager_employee_id: input.managerEmployeeId,
      team_id: input.teamId,
    })
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") return { changed: false };
    throw dbError(error, "Could not load manager team assignments.");
  }
  try {
    await auditCritical(db, {
      actorUserId: actor.userId,
      action: "manager_team_assigned",
      entityType: "manager_teams",
      entityId: input.managerEmployeeId,
      metadata: {
        targetUserId: emp.user_id,
        managerEmployeeId: input.managerEmployeeId,
        teamId: input.teamId,
        teamName: team.name,
      },
    });
  } catch (err) {
    if (inserted?.id) {
      await undoStep(
        db,
        undoTrace(
          actor,
          input.managerEmployeeId,
          "manager",
          "remove_team_assignment",
          input.teamId,
        ),
        () => db.from("manager_teams").delete().eq("id", inserted.id),
      );
    }
    throw err;
  }
  return { changed: true };
}

export async function removeManagerTeam(
  db: AdminClient,
  actor: Actor,
  input: ManagerTeamChange,
): Promise<{ changed: boolean }> {
  const { emp, team, roles } = await loadManagerContext(db, input);
  const verdict = canAssignManagerTeam({
    actorPermissions: actor.permissions,
    targetRoles: roles,
    targetEmployee: emp,
    action: "remove",
  });
  if (!verdict.ok) throw new RoleChangeError(verdict.error, "forbidden");

  const { data: removed, error } = await db
    .from("manager_teams")
    .delete()
    .eq("manager_employee_id", input.managerEmployeeId)
    .eq("team_id", input.teamId)
    .select("id");
  if (error) throw dbError(error, "Could not load manager team assignments.");
  if ((removed ?? []).length === 0) return { changed: false };
  try {
    await auditCritical(db, {
      actorUserId: actor.userId,
      action: "manager_team_removed",
      entityType: "manager_teams",
      entityId: input.managerEmployeeId,
      metadata: {
        targetUserId: emp.user_id,
        managerEmployeeId: input.managerEmployeeId,
        teamId: input.teamId,
        teamName: team.name,
      },
    });
  } catch (err) {
    await undoStep(
      db,
      undoTrace(
        actor,
        input.managerEmployeeId,
        "manager",
        "restore_team_assignment",
        input.teamId,
      ),
      () =>
        db.from("manager_teams").insert({
          manager_employee_id: input.managerEmployeeId,
          team_id: input.teamId,
        }),
    );
    throw err;
  }
  return { changed: true };
}
