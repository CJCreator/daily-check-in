import test from "node:test";
import assert from "node:assert/strict";

import {
  canActorActOnStage,
  isStepInForStage,
  stageRoleMatchesActor,
  type ApprovalActor,
  type ApprovalTargetTopology,
} from "../../src/lib/approval-authority";

const lead: ApprovalActor = { employeeId: "emp-lead", roles: ["team_lead"] };
const manager: ApprovalActor = {
  employeeId: "emp-manager",
  roles: ["manager"],
};
const hr: ApprovalActor = { employeeId: "emp-hr", roles: ["hr_admin"] };
const employee: ApprovalActor = {
  employeeId: "emp-employee",
  roles: ["employee"],
};

const ownedTeam: ApprovalTargetTopology = {
  targetTeamId: "team-1",
  isTeamLeadOfTeam: true,
  isManagerOfTeam: true,
};

const unownedTeam: ApprovalTargetTopology = {
  targetTeamId: "team-1",
  isTeamLeadOfTeam: false,
  isManagerOfTeam: false,
};

const teamLeadStage = { approver_role: "team_lead" as const };
const managerStage = { approver_role: "manager" as const };
const hrStage = { approver_role: "hr_admin" as const };

test("Approval Authority: HR Admin can act on any stage, with or without a team", () => {
  const noTeam: ApprovalTargetTopology = {
    targetTeamId: null,
    isTeamLeadOfTeam: false,
    isManagerOfTeam: false,
  };

  assert.equal(canActorActOnStage(teamLeadStage, hr, noTeam), true);
  assert.equal(canActorActOnStage(managerStage, hr, noTeam), true);
  assert.equal(canActorActOnStage(hrStage, hr, noTeam), true);
});

test("Approval Authority: Manager can act on manager stages and step into team-lead stages for managed teams", () => {
  assert.equal(canActorActOnStage(managerStage, manager, ownedTeam), true);
  assert.equal(canActorActOnStage(teamLeadStage, manager, ownedTeam), true);
});

test("Approval Authority: Manager cannot act outside managed teams", () => {
  assert.equal(canActorActOnStage(managerStage, manager, unownedTeam), false);
  assert.equal(canActorActOnStage(teamLeadStage, manager, unownedTeam), false);
});

test("Approval Authority: Team Lead can act only on team-lead stages for their own team", () => {
  assert.equal(canActorActOnStage(teamLeadStage, lead, ownedTeam), true);
  assert.equal(canActorActOnStage(managerStage, lead, ownedTeam), false);
  assert.equal(canActorActOnStage(teamLeadStage, lead, unownedTeam), false);
});

test("Approval Authority: an unassigned employee cannot act on any stage", () => {
  assert.equal(canActorActOnStage(teamLeadStage, employee, ownedTeam), false);
  assert.equal(canActorActOnStage(managerStage, employee, ownedTeam), false);
  assert.equal(canActorActOnStage(hrStage, employee, ownedTeam), false);
});

test("Approval Authority: queue matching and step-in classification share the stage-role rule", () => {
  assert.equal(stageRoleMatchesActor(teamLeadStage, ["team_lead"]), true);
  assert.equal(stageRoleMatchesActor(teamLeadStage, ["manager"]), false);
  assert.equal(isStepInForStage(teamLeadStage, ["manager"]), true);
  assert.equal(isStepInForStage(teamLeadStage, ["hr_admin"]), true);
  assert.equal(isStepInForStage(managerStage, ["manager"]), false);
  assert.equal(isStepInForStage(managerStage, ["hr_admin"]), true);
});
