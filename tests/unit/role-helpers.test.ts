import { describe, expect, it } from "bun:test";

import {
  stageApprovalScope,
  stageRoleMatchesActor,
} from "@/lib/approval-authority";
import {
  hasRole,
  holdsElevatedRole,
  primaryRole,
  roleLabelFor,
} from "@/lib/roles";
import { validateShiftTimes } from "@/lib/shift.functions";

describe("role helpers", () => {
  it("hasRole tolerates missing lists", () => {
    expect(hasRole(["manager"], "manager")).toBe(true);
    expect(hasRole(["manager"], "hr_admin")).toBe(false);
    expect(hasRole(undefined, "manager")).toBe(false);
  });

  it("primaryRole ranks HR over Manager over Team Lead and ignores Admin and Employee", () => {
    expect(primaryRole(["team_lead", "manager", "hr_admin"])).toBe("hr_admin");
    expect(primaryRole(["employee", "team_lead", "manager"])).toBe("manager");
    expect(primaryRole(["employee", "team_lead"])).toBe("team_lead");
    expect(primaryRole(["employee", "admin"])).toBeNull();
  });

  it("roleLabelFor uses the label or the configured alias", () => {
    expect(roleLabelFor(["hr_admin"])).toBe("HR");
    expect(roleLabelFor(["manager"], { manager: "Dept Head" })).toBe(
      "Dept Head",
    );
    expect(roleLabelFor(["employee"])).toBeNull();
  });

  it("holdsElevatedRole is true for anything beyond Employee", () => {
    expect(holdsElevatedRole(["employee"])).toBe(false);
    expect(holdsElevatedRole(["employee", "admin"])).toBe(true);
    expect(holdsElevatedRole([])).toBe(false);
  });
});

describe("approval stages map to approval scopes", () => {
  it("team lead, manager and HR stages stand for team, managed and org reach", () => {
    expect(stageApprovalScope({ approver_role: "team_lead" })).toBe("team");
    expect(stageApprovalScope({ approver_role: "manager" })).toBe("managed");
    expect(stageApprovalScope({ approver_role: "hr_admin" })).toBe("org");
    expect(stageApprovalScope({ approver_role: "admin" })).toBeNull();
  });

  it("an actor matches a stage only through the stage's own role", () => {
    expect(
      stageRoleMatchesActor({ approver_role: "manager" }, ["manager"]),
    ).toBe(true);
    expect(
      stageRoleMatchesActor({ approver_role: "manager" }, ["hr_admin"]),
    ).toBe(false);
    expect(stageRoleMatchesActor({ approver_role: "admin" }, ["admin"])).toBe(
      true,
    );
  });
});

describe("shift time validation", () => {
  it("accepts both times, or neither", () => {
    expect(validateShiftTimes("09:30", "18:00")).toBeNull();
    expect(validateShiftTimes(null, null)).toBeNull();
  });
  it("refuses one time alone and a shift that ends before it starts", () => {
    expect(validateShiftTimes("09:30", null)).toMatch(/both/);
    expect(validateShiftTimes("18:00", "09:00")).toMatch(/before it ends/);
    expect(validateShiftTimes("09:00", "09:00")).toMatch(/before it ends/);
  });
});
