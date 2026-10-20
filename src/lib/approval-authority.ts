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

export function isStepInForStage(
  stage: AuthorityStage,
  roles: Role[],
): boolean {
  if (stageRoleMatchesActor(stage, roles)) return false;
  if (roles.includes("hr_admin")) return true;
  return roles.includes("manager") && stage.approver_role === "team_lead";
}

export function canActorActOnStage(
  stage: AuthorityStage,
  actor: ApprovalActor,
  topology: ApprovalTargetTopology,
): boolean {
  if (actor.roles.includes("hr_admin")) return true;
  if (!topology.targetTeamId) return false;

  if (
    actor.roles.includes("manager") &&
    (stage.approver_role === "manager" ||
      stage.approver_role === "team_lead") &&
    topology.isManagerOfTeam
  ) {
    return true;
  }

  return (
    actor.roles.includes("team_lead") &&
    stage.approver_role === "team_lead" &&
    topology.isTeamLeadOfTeam
  );
}
