import { holdsAtLeast, roleGrantsAtLeast, type Scope } from "@/lib/permissions";
import { hasRole, type Role } from "@/lib/roles";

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

/**
 * The reach of `request.approve` a stage stands for: a Team Lead stage is a team-scope approval, a
 * Manager stage a managed-scope approval, an HR stage an org-scope approval. Other stage roles carry
 * no approval scope of their own and match on the role alone.
 */
export function stageApprovalScope(stage: AuthorityStage): Scope | null {
  switch (approverRoleForStage(stage)) {
    case "team_lead":
      return "team";
    case "manager":
      return "managed";
    case "hr_admin":
      return "org";
    default:
      return null;
  }
}

/** True when the actor holds the stage's role and that role grants the stage's approval reach. */
export function stageRoleMatchesActor(
  stage: AuthorityStage,
  roles: Role[],
): boolean {
  const role = approverRoleForStage(stage);
  const scope = stageApprovalScope(stage);
  return scope === null
    ? hasRole(roles, role)
    : roleGrantsAtLeast(roles, role, "request.approve", scope);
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
