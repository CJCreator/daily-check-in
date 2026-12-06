/**
 * Server functions for the Roles & access screen. Reads use the service-role client after a
 * permission check, because `user_roles` and `audit_logs` are not readable by every viewer.
 * Writes go through role-grants.server.ts, which holds the rules and writes the audit rows.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fetchAll } from "@/lib/fetch-all";
import { dbError } from "@/lib/user-message";
import {
  hasOrgPermission,
  requireOrgPermission,
  type UserClient,
} from "@/lib/authz.server";
import type { PermissionKey } from "@/lib/permissions";
import {
  GRANT_AUDIT_ACTIONS,
  isEmployeeActive,
  type EmployeeStanding,
  type GrantAuditAction,
} from "@/lib/role-grants";
import type { Role } from "@/lib/roles";
import { fields, parseInput } from "@/lib/validation";

/** Employee row read for the manager list; `EmployeeStanding` fields feed `isEmployeeActive`. */
type ManagerPersonRow = {
  id: string;
  name: string;
  email: string;
} & EmployeeStanding;

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

const ROLE = z.enum(["employee", "team_lead", "manager", "hr_admin", "admin"], {
  errorMap: () => ({ message: "Invalid role." }),
});

const ACCESS_DENIED = "You do not have access to Roles & access.";
const HISTORY_DENIED = "Only people who can assign roles can read the history.";

export type AccessContext = {
  userId: string;
  /** Org-scope permissions the caller holds among the ones this screen uses. */
  permissions: PermissionKey[];
};

async function orgPermissions(supabase: UserClient): Promise<PermissionKey[]> {
  const keys: PermissionKey[] = ["roles.assign", "teams.manage"];
  const answers = await Promise.all(
    keys.map((key) => hasOrgPermission(supabase, key)),
  );
  return keys.filter((_, i) => answers[i]);
}

async function requireAccess(supabase: UserClient): Promise<PermissionKey[]> {
  const permissions = await orgPermissions(supabase);
  if (permissions.length === 0) throw new Error(ACCESS_DENIED);
  return permissions;
}

export const getAccessContext = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccessContext> => {
    const permissions = await requireAccess(context.supabase);
    return { userId: context.userId, permissions };
  });

/* -------------------------------------------------------------- people list */

export type AccessPerson = {
  employeeId: string;
  userId: string;
  name: string;
  email: string;
  employeeCode: string | null;
  teamName: string | null;
  /** Active, not archived and not settled: roles can be granted. */
  eligible: boolean;
  roles: Role[];
};

export const listAccessPeople = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccessPerson[]> => {
    await requireAccess(context.supabase);
    const db = await admin();
    const [people, roleRows, teams] = await Promise.all([
      fetchAll<{
        id: string;
        user_id: string | null;
        name: string;
        email: string;
        employee_code: string | null;
        team_id: string | null;
        active: boolean;
        is_archived: boolean;
        deleted_at: string | null;
        offboarding_status: string;
      }>((from, to) =>
        db
          .from("employees")
          .select(
            "id, user_id, name, email, employee_code, team_id, active, is_archived, deleted_at, offboarding_status",
          )
          .not("user_id", "is", null)
          .order("name")
          .order("id")
          .range(from, to),
      ),
      fetchAll<{ user_id: string; role: Role }>((from, to) =>
        db
          .from("user_roles")
          .select("user_id, role")
          .order("id")
          .range(from, to),
      ),
      db.from("teams").select("id, name"),
    ]);
    if (teams.error) throw dbError(teams.error, "Could not load teams.");
    const teamName = new Map(
      (teams.data ?? []).map((t: { id: string; name: string }) => [
        t.id,
        t.name,
      ]),
    );
    const rolesByUser = new Map<string, Role[]>();
    for (const row of roleRows) {
      const list = rolesByUser.get(row.user_id) ?? [];
      list.push(row.role);
      rolesByUser.set(row.user_id, list);
    }
    return people.map((p) => ({
      employeeId: p.id,
      userId: p.user_id as string,
      name: p.name,
      email: p.email,
      employeeCode: p.employee_code,
      teamName: p.team_id ? (teamName.get(p.team_id) ?? null) : null,
      eligible: isEmployeeActive(p),
      roles: rolesByUser.get(p.user_id as string) ?? [],
    }));
  });

/* ------------------------------------------------------------ role changes */

export type ChangeRoleResult = {
  changed: boolean;
  warnings: string[];
  roles: Role[];
};

export const changeEmployeeRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee"),
        role: ROLE,
        action: z.enum(["grant", "revoke"]),
        reason: z.string().max(500, "The reason is too long.").optional(),
      }),
    ),
  )
  .handler(async ({ data, context }): Promise<ChangeRoleResult> => {
    const permissions = await requireAccess(context.supabase);
    await (await import("@/lib/mfa.server")).requireTwoStepSession(context);
    const db = await admin();
    const { data: employee, error } = await db
      .from("employees")
      .select("id, user_id")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load employee details.");
    if (!employee?.user_id) throw new Error("That employee was not found.");

    const { grantRole, revokeRole } = await import("@/lib/role-grants.server");
    const actor = { userId: context.userId, permissions };
    const target = { userId: employee.user_id, employeeId: employee.id };
    const result =
      data.action === "grant"
        ? await grantRole(db, actor, target, data.role, data.reason)
        : await revokeRole(db, actor, target, data.role, data.reason);
    return {
      changed: result.changed,
      warnings: result.warnings,
      roles: result.roles,
    };
  });

/* ------------------------------------------------------------ manager teams */

export type ManagerRow = {
  employeeId: string;
  name: string;
  email: string;
  eligible: boolean;
  teamIds: string[];
};
export type ManagerTeamsData = {
  managers: ManagerRow[];
  teams: { id: string; name: string }[];
};

export const listManagerTeams = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ManagerTeamsData> => {
    await requireOrgPermission(
      context.supabase,
      "teams.manage",
      "You cannot manage manager teams.",
    );
    const db = await admin();
    const { data: roleRows, error } = await db
      .from("user_roles")
      .select("user_id")
      .eq("role", "manager");
    if (error) throw dbError(error, "Could not load user roles.");
    const userIds = (roleRows ?? []).map((r: { user_id: string }) => r.user_id);

    const [people, links, teams] = await Promise.all([
      userIds.length === 0
        ? Promise.resolve({ data: [], error: null })
        : db
            .from("employees")
            .select(
              "id, name, email, active, is_archived, deleted_at, offboarding_status",
            )
            .in("user_id", userIds)
            .order("name"),
      db.from("manager_teams").select("manager_employee_id, team_id"),
      db.from("teams").select("id, name").order("name"),
    ]);
    if (people.error) throw dbError(people.error, "Could not load teams.");
    if (links.error) throw dbError(links.error, "Could not load teams.");
    if (teams.error) throw dbError(teams.error, "Could not load teams.");
    const byManager = new Map<string, string[]>();
    for (const l of links.data ?? []) {
      const list = byManager.get(l.manager_employee_id) ?? [];
      list.push(l.team_id);
      byManager.set(l.manager_employee_id, list);
    }
    return {
      managers: (people.data ?? []).map((p: ManagerPersonRow) => ({
        employeeId: p.id,
        name: p.name,
        email: p.email,
        eligible: isEmployeeActive(p),
        teamIds: byManager.get(p.id) ?? [],
      })),
      teams: teams.data ?? [],
    };
  });

export const setManagerTeam = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        managerEmployeeId: fields.id("Manager"),
        teamId: fields.id("Team"),
        assigned: z.boolean(),
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const permissions = await requireAccess(context.supabase);
    const db = await admin();
    const { assignManagerTeam, removeManagerTeam } =
      await import("@/lib/role-grants.server");
    const actor = { userId: context.userId, permissions };
    const input = {
      managerEmployeeId: data.managerEmployeeId,
      teamId: data.teamId,
    };
    return data.assigned
      ? assignManagerTeam(db, actor, input)
      : removeManagerTeam(db, actor, input);
  });

/* ------------------------------------------------------------------ history */

export type GrantHistoryRow = {
  id: string;
  createdAt: string;
  action: GrantAuditAction;
  actorName: string;
  targetName: string;
  /** Role, or the team name for manager-team rows. */
  subject: string;
  previousRoles: Role[] | null;
  reason: string | null;
};
export type GrantHistoryPage = {
  rows: GrantHistoryRow[];
  total: number;
  page: number;
  pageSize: number;
};

const HISTORY_PAGE_SIZE = 25;

export const listGrantHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        page: z.number().int().min(0).max(10000).default(0),
        employeeId: z.string().uuid().nullable().optional(),
      }),
    ),
  )
  .handler(async ({ data, context }): Promise<GrantHistoryPage> => {
    await requireOrgPermission(
      context.supabase,
      "roles.assign",
      HISTORY_DENIED,
    );
    const db = await admin();
    const from = data.page * HISTORY_PAGE_SIZE;
    let query = db
      .from("audit_logs")
      .select("id, created_at, action, actor_user_id, metadata", {
        count: "exact",
      })
      .in("action", [...GRANT_AUDIT_ACTIONS])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + HISTORY_PAGE_SIZE - 1);
    if (data.employeeId) {
      query = query.or(
        `metadata->>targetEmployeeId.eq.${data.employeeId},metadata->>managerEmployeeId.eq.${data.employeeId}`,
      );
    }
    const { data: logs, error, count } = await query;
    if (error) throw dbError(error, "Could not load audit logs.");

    type Meta = {
      targetEmployeeId?: string;
      managerEmployeeId?: string;
      role?: Role;
      teamName?: string;
      previousRoles?: Role[];
      reason?: string | null;
    };
    const rows = logs ?? [];
    const employeeIds = new Set<string>();
    const userIds = new Set<string>();
    for (const r of rows) {
      const m = (r.metadata ?? {}) as Meta;
      const target = m.targetEmployeeId ?? m.managerEmployeeId;
      if (target) employeeIds.add(target);
      userIds.add(r.actor_user_id);
    }
    const [byId, byUser] = await Promise.all([
      employeeIds.size
        ? db
            .from("employees")
            .select("id, name")
            .in("id", [...employeeIds])
        : Promise.resolve({ data: [], error: null }),
      userIds.size
        ? db
            .from("employees")
            .select("user_id, name")
            .in("user_id", [...userIds])
        : Promise.resolve({ data: [], error: null }),
    ]);
    const nameOfEmployee = new Map(
      (byId.data ?? []).map((e: { id: string; name: string }) => [
        e.id,
        e.name,
      ]),
    );
    const nameOfUser = new Map(
      (byUser.data ?? []).map((e: { user_id: string | null; name: string }) => [
        e.user_id as string,
        e.name,
      ]),
    );
    return {
      total: count ?? rows.length,
      page: data.page,
      pageSize: HISTORY_PAGE_SIZE,
      rows: rows.map((r) => {
        const m = (r.metadata ?? {}) as Meta;
        const target = m.targetEmployeeId ?? m.managerEmployeeId;
        return {
          id: r.id,
          createdAt: r.created_at,
          action: r.action as GrantAuditAction,
          actorName: nameOfUser.get(r.actor_user_id) ?? "Unknown user",
          targetName:
            (target && nameOfEmployee.get(target)) || "Unknown person",
          subject: m.role ?? m.teamName ?? "",
          previousRoles: m.previousRoles ?? null,
          reason: m.reason ?? null,
        };
      }),
    };
  });

/* ---------------------------------------------------------- permission grants */

export type PermissionGrant = {
  role_key: string;
  permission_key: string;
  scope: string;
};

/**
 * REM-041 (DB-23): the browser role reads only the role_permissions rows for the roles it holds.
 * The matrix tab needs more than that only for a caller who holds roles.assign, so this function
 * returns every grant to that caller and otherwise the rows for the caller's own roles, the same
 * rows the narrowed policy allowed. The read uses the service role after the access check.
 */
export const getPermissionGrants = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PermissionGrant[]> => {
    const permissions = await requireAccess(context.supabase);
    const db = await admin();
    const { data: grants, error } = await db
      .from("role_permissions")
      .select("role_key, permission_key, scope");
    if (error) throw dbError(error, "Could not load the permission grants.");
    const all = (grants ?? []) as PermissionGrant[];
    if (permissions.includes("roles.assign")) return all;

    const { data: roleRows, error: roleErr } = await db
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (roleErr) throw dbError(roleErr, "Could not load your roles.");
    const own = new Set(
      ((roleRows ?? []) as { role: string }[]).map((r) => r.role),
    );
    return all.filter((g) => own.has(g.role_key));
  });
