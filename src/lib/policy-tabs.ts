/**
 * Tabs of the Policies page, each gated by the permission that guards its server functions.
 * Kept pure so the page and its tests share one definition.
 */

import { holdsAtLeast, type PermissionKey } from "@/lib/permissions";
import type { Role } from "@/lib/roles";

export type PolicyTabId = "shifts" | "leave-rules" | "exit" | "balances";

export type PolicyTab = {
  id: PolicyTabId;
  label: string;
  permission: PermissionKey;
};

export const POLICY_TABS: readonly PolicyTab[] = [
  { id: "shifts", label: "Shifts", permission: "policies.manage" },
  { id: "leave-rules", label: "Leave Rules", permission: "policies.manage" },
  { id: "exit", label: "Exit Policy", permission: "fnf.settle" },
  {
    id: "balances",
    label: "Leave Balances",
    permission: "leave.balance.adjust",
  },
];

export function isPolicyTabId(value: unknown): value is PolicyTabId {
  return POLICY_TABS.some((t) => t.id === value);
}

/** The tabs this user may open, in display order. */
export function getPolicyTabs(roles: readonly Role[]): PolicyTab[] {
  return POLICY_TABS.filter((t) => holdsAtLeast(roles, t.permission, "org"));
}
