/**
 * UIS-11: pure count/format helpers for the People & Teams directory. The table,
 * the Edit dialog and the page header render these; nothing here touches React
 * or the network, so the unit tests can pin the exact strings and rules.
 */
import type { Employee, Team } from "@/lib/data";
import { hasRole, ROLE_LABEL, type Role } from "@/lib/roles";

import { ASSIGNEE_ROLES } from "./types";

export type DirectorySummary = {
  /** Active people in the directory. */
  members: number;
  /** Distinct existing teams that at least one active person belongs to. */
  teams: number;
  /** Active people with no team (or a team that no longer exists). */
  noTeam: number;
};

/**
 * Counts what the header claims: active members, the teams they actually sit
 * in (an empty team is not "across" anyone), and the people without a team,
 * counted separately so they never inflate the team count.
 */
export function summarizeDirectory(
  employees: readonly Pick<Employee, "team_id" | "active">[],
  teams: readonly Pick<Team, "id">[],
): DirectorySummary {
  const known = new Set(teams.map((t) => t.id));
  const seen = new Set<string>();
  let members = 0;
  let noTeam = 0;
  for (const e of employees) {
    if (!e.active) continue;
    members += 1;
    if (e.team_id && known.has(e.team_id)) seen.add(e.team_id);
    else noTeam += 1;
  }
  return { members, teams: seen.size, noTeam };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "26 Active Members across 5 Teams · 3 with no team" (the tail only when > 0). */
export function formatDirectorySummary(summary: DirectorySummary): string {
  const head = `${plural(summary.members, "Active Member", "Active Members")} across ${plural(summary.teams, "Team", "Teams")}`;
  return summary.noTeam > 0 ? `${head} · ${summary.noTeam} with no team` : head;
}

/** Team cell text: the team's name, or "No team" when unset or unknown. */
export function formatTeamName(
  teamId: string | null | undefined,
  teamById: ReadonlyMap<string, string>,
): string {
  return (teamId ? teamById.get(teamId) : undefined) ?? "No team";
}

/**
 * Role text for a row. Everyone holds the base Employee role, so it always
 * leads; elevated roles follow in the fixed assignment order, so a team lead
 * reads "Employee · Team Lead" whether or not the stored row has "employee".
 */
export function formatRoles(roles: readonly Role[] | null | undefined): string {
  const labels: string[] = [ROLE_LABEL.employee];
  for (const r of ASSIGNEE_ROLES) {
    if (r !== "employee" && hasRole(roles, r)) labels.push(ROLE_LABEL[r]);
  }
  if (hasRole(roles, "admin")) labels.push(ROLE_LABEL.admin);
  return labels.join(" · ");
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * "2024-02-10" → "10 Feb 2024". Parsed from the ISO string, not a Date, so the
 * day never shifts with the viewer's timezone. Anything unparseable is
 * returned as-is; empty → "—".
 */
export function formatJoinDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const month = MONTHS[Number(m[2]) - 1];
  const day = Number(m[3]);
  if (!month || day < 1 || day > 31) return iso;
  return `${day} ${month} ${m[1]}`;
}

/** Why the Notify action is disabled, or null when it is usable. */
export function notifyDisabledReason(selectedCount: number): string | null {
  return selectedCount > 0
    ? null
    : "Select people in the table to notify them.";
}

/** Whether a role shows as held in the Edit dialog. Employee always does. */
export function roleShownChecked(
  role: Role,
  roles: readonly Role[] | null | undefined,
): boolean {
  return role === "employee" || hasRole(roles, role);
}

/**
 * Roles to grant and revoke when the Edit dialog is saved, in the order they
 * must be applied (grants first). Only Team Lead, Manager and HR are ever
 * changed here: Admin belongs to Roles & access, and Employee is the base role
 * that is never revoked. If the edit would leave the person with no stored role
 * at all, Employee is granted first, because the server refuses to remove
 * someone's only role.
 */
export function diffRoles(
  current: readonly Role[],
  next: readonly Role[],
): { add: Role[]; remove: Role[] } {
  const editable: Role[] = ASSIGNEE_ROLES.filter((r) => r !== "employee");
  const add: Role[] = editable.filter(
    (r) => hasRole(next, r) && !hasRole(current, r),
  );
  const remove: Role[] = editable.filter(
    (r) => hasRole(current, r) && !hasRole(next, r),
  );
  const remaining = current.filter((r) => !hasRole(remove, r)).length;
  if (remove.length > 0 && remaining + add.length === 0) {
    add.unshift("employee");
  }
  return { add, remove };
}

/**
 * Why a role checkbox in the Edit dialog cannot be changed, or null when it
 * can. Mirrors the server guards so the dialog explains instead of failing.
 */
export function roleToggleDisabledReason({
  role,
  checked,
  hasUser,
  soleHrAdmin,
}: {
  role: Role;
  checked: boolean;
  hasUser: boolean;
  /** True when this person is the only active HR Admin. */
  soleHrAdmin: boolean;
}): string | null {
  if (role === "admin") return "Admin is granted from Roles & access.";
  if (role === "employee") return "Everyone holds the base Employee role.";
  if (!hasUser)
    return "This person hasn't signed in yet, so no role can be set.";
  if (checked && role === "hr_admin" && soleHrAdmin)
    return "Sole HR Admin — assign another HR Admin first.";
  return null;
}

/**
 * The team move a save must make through the guarded assign-team path, or
 * null when the team is unchanged (or this is not an existing person).
 */
export function pendingTeamChange(draft: {
  id?: string | undefined;
  team_id: string;
  initial_team_id: string;
}): { employeeId: string; teamId: string | null } | null {
  if (!draft.id || draft.team_id === draft.initial_team_id) return null;
  return { employeeId: draft.id, teamId: draft.team_id || null };
}
