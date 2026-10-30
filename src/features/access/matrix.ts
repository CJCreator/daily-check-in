import type { Scope } from "@/lib/permissions";
import { ALL_ROLES, type Role } from "@/lib/roles";

export type CatalogueRow = { key: string; description: string };
export type GrantRow = {
  role_key: string;
  permission_key: string;
  scope: string;
};

export type MatrixRow = {
  key: string;
  description: string;
  /** The scope each role holds, or null when it does not hold the permission. */
  cells: Record<Role, Scope | null>;
  /** Held at org scope by Admin and by no other role. */
  orgAdminOnly: boolean;
};

const SCOPE_VALUES: readonly string[] = ["self", "team", "managed", "org"];

function asScope(value: string): Scope | null {
  return SCOPE_VALUES.includes(value) ? (value as Scope) : null;
}

/** Joins the permission catalogue with the role grants into one row per permission. */
export function buildMatrix(
  catalogue: readonly CatalogueRow[],
  grants: readonly GrantRow[],
): MatrixRow[] {
  const byPermission = new Map<string, GrantRow[]>();
  for (const g of grants) {
    const list = byPermission.get(g.permission_key) ?? [];
    list.push(g);
    byPermission.set(g.permission_key, list);
  }
  return [...catalogue]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((perm) => {
      const cells = Object.fromEntries(
        ALL_ROLES.map((r) => [r, null]),
      ) as Record<Role, Scope | null>;
      for (const g of byPermission.get(perm.key) ?? []) {
        if ((ALL_ROLES as string[]).includes(g.role_key)) {
          cells[g.role_key as Role] = asScope(g.scope);
        }
      }
      const orgHolders = ALL_ROLES.filter((r) => cells[r] === "org");
      return {
        key: perm.key,
        description: perm.description,
        cells,
        orgAdminOnly: orgHolders.length === 1 && orgHolders[0] === "admin",
      };
    });
}

export const SCOPE_LABEL: Record<Scope, string> = {
  self: "Self",
  team: "Team",
  managed: "Managed",
  org: "Org",
};
