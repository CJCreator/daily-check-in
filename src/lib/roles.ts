export type Role = "employee" | "team_lead" | "manager" | "hr_admin" | "admin";

export const ROLE_LABEL: Record<Role, string> = {
  employee: "Employee",
  team_lead: "Team Lead",
  manager: "Manager",
  hr_admin: "HR",
  admin: "Admin",
};

export const ALL_ROLES: Role[] = [
  "employee",
  "team_lead",
  "manager",
  "hr_admin",
  "admin",
];

export function resolveRoleLabel(
  role: Role,
  aliases?: Record<string, string> | null,
): string {
  if (aliases?.[role]?.trim()) {
    return aliases[role].trim();
  }
  return ROLE_LABEL[role];
}

/**
 * Role helpers. Application code asks these (or `can`, `holdsAtLeast` in permissions.ts) instead of
 * testing role lists inline: tests/unit/no-inline-role-checks.test.ts keeps `roles.includes` and
 * `roles.some` out of everywhere except this file and permissions.ts.
 */
type RoleList = readonly Role[] | null | undefined;

/** True when the list holds the role. */
export function hasRole(roles: RoleList, role: Role): boolean {
  return (roles ?? []).includes(role);
}

/** True when the person holds any role beyond the baseline Employee role. */
export function holdsElevatedRole(roles: RoleList): boolean {
  return (roles ?? []).some((r) => r !== "employee");
}

/** Roles that name a person in the interface, highest first. Admin is a system role and not listed. */
const PRIMARY_ORDER: readonly Role[] = ["hr_admin", "manager", "team_lead"];

/** The highest of HR, Manager and Team Lead that the person holds, or null when none. */
export function primaryRole(roles: RoleList): Role | null {
  return PRIMARY_ORDER.find((r) => hasRole(roles, r)) ?? null;
}

/** Display label for the person's primary role (honouring display aliases), or null. */
export function roleLabelFor(
  roles: RoleList,
  aliases?: Record<string, string> | null,
): string | null {
  const role = primaryRole(roles);
  return role ? resolveRoleLabel(role, aliases) : null;
}
