import { describe, it, expect } from "bun:test";
import { canReachPath, getManageHubs, getNavForRole } from "@/lib/nav";
import { getPolicyTabs, POLICY_TABS } from "@/lib/policy-tabs";
import type { Role } from "@/lib/roles";

const ROLES: Role[][] = [
  ["employee"],
  ["team_lead"],
  ["manager"],
  ["hr_admin"],
  ["manager", "team_lead"],
];

describe("WP 5.4: Policies in nav, hubs and canReachPath", () => {
  it("only HR reaches /policies", () => {
    expect(canReachPath(["hr_admin"], "/policies")).toBe(true);
    expect(canReachPath(["manager"], "/policies")).toBe(false);
    expect(canReachPath(["team_lead"], "/policies")).toBe(false);
    expect(canReachPath(["employee"], "/policies")).toBe(false);
  });

  it("every nav item and child is reachable for the roles that see it", () => {
    for (const roles of ROLES) {
      for (const item of getNavForRole(roles)) {
        expect(canReachPath(roles, item.to)).toBe(true);
        for (const child of item.children ?? []) {
          expect(canReachPath(roles, child.to)).toBe(true);
        }
      }
    }
  });

  it("every hub link is reachable for the roles that see the hub", () => {
    for (const roles of ROLES) {
      for (const hub of getManageHubs(roles)) {
        expect(canReachPath(roles, hub.primaryAction.to)).toBe(true);
        for (const link of hub.links) {
          expect(canReachPath(roles, link.to)).toBe(true);
        }
      }
    }
  });

  it("the Policies hub and nav entry point at /policies for HR only", () => {
    const hr = getNavForRole(["hr_admin"]).find((i) => i.label === "Policies");
    expect(hr?.to).toBe("/policies");
    expect(hr?.children?.some((c) => c.to === "/policies")).toBe(true);
    const hub = getManageHubs(["hr_admin"]).find((h) => h.id === "policies");
    expect(hub?.primaryAction.to).toBe("/policies");
    expect(getManageHubs(["manager"]).some((h) => h.id === "policies")).toBe(
      false,
    );
  });

  it("policy tabs are gated by permission, not role names", () => {
    expect(getPolicyTabs(["hr_admin"]).map((t) => t.id)).toEqual(
      POLICY_TABS.map((t) => t.id),
    );
    expect(getPolicyTabs(["manager"])).toEqual([]);
    expect(getPolicyTabs(["employee"])).toEqual([]);
  });
});
