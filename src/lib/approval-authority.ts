import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import type { Role } from "@/lib/roles";

export type AuthorityStage = {
  approver_role: Role;
};

export type ApprovalActor = {
  employeeId: string;
  roles: Role[];
};

export type ApprovalTargetTopology = {
  targetTeamId: string | null;
  isTeamLeadOfTeam: boolean;
  isManagerOfTeam: boolean;
};

export function approverRoleForStage(stage: AuthorityStage): Role {
  return stage.approver_role;
}

export function stageRoleMatchesActor(
  stage: AuthorityStage,
  roles: Role[],
): boolean {
  return roles.includes(approverRoleForStage(stage));
}

/** Company-wide approval reach (HR): may act on any stage of any request. */
function hasCompanyApprovalReach(roles: Role[]): boolean {
  return holdsAtLeast(roles, "request.approve", "org");
}

/**
 * A step-in: a higher tier acts on a stage it does not own. HR steps in anywhere; a manager steps in on
 * a team-lead stage. Both reaches come from the permission matrix (request.approve).
 */
export function isStepInForStage(
  stage: AuthorityStage,
  roles: Role[],
): boolean {
  if (stageRoleMatchesActor(stage, roles)) return false;
  if (hasCompanyApprovalReach(roles)) return true;
  return (
    roleGrantsAtLeast(roles, "manager", "request.approve", "managed") &&
    stage.approver_role === "team_lead"
  );
}

export function canActorActOnStage(
  stage: AuthorityStage,
  actor: ApprovalActor,
  topology: ApprovalTargetTopology,
): boolean {
  if (hasCompanyApprovalReach(actor.roles)) return true;
  if (!topology.targetTeamId) return false;

  if (
    roleGrantsAtLeast(actor.roles, "manager", "request.approve", "managed") &&
    (stage.approver_role === "manager" ||
      stage.approver_role === "team_lead") &&
    topology.isManagerOfTeam
  ) {
    return true;
  }

  return (
    roleGrantsAtLeast(actor.roles, "team_lead", "request.approve", "team") &&
    stage.approver_role === "team_lead" &&
    topology.isTeamLeadOfTeam
  );
}
