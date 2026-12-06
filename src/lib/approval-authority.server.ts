import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import {
  canActorActOnStage,
  type ApprovalActor,
  type ApprovalTargetTopology,
} from "@/lib/approval-authority";
import type { ChainStage } from "@/lib/approval";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];
type Db = AdminClient;

export async function loadApprovalTopology(
  db: Db,
  actor: ApprovalActor,
  targetEmployeeId: string,
): Promise<ApprovalTargetTopology> {
  const empty: ApprovalTargetTopology = {
    targetTeamId: null,
    isTeamLeadOfTeam: false,
    isManagerOfTeam: false,
  };

  if (holdsAtLeast(actor.roles, "request.approve", "org")) return empty;

  const { data: target } = await db
    .from("employees")
    .select("team_id")
    .eq("id", targetEmployeeId)
    .maybeSingle();
  const targetTeamId = (target?.team_id as string | null) ?? null;
  if (!targetTeamId) return empty;

  const [managerLink, leadTeam] = await Promise.all([
    roleGrantsAtLeast(actor.roles, "manager", "request.approve", "managed")
      ? db
          .from("manager_teams")
          .select("id")
          .eq("team_id", targetTeamId)
          .eq("manager_employee_id", actor.employeeId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    roleGrantsAtLeast(actor.roles, "team_lead", "request.approve", "team")
      ? db
          .from("teams")
          .select("id")
          .eq("id", targetTeamId)
          .eq("lead_employee_id", actor.employeeId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    targetTeamId,
    isTeamLeadOfTeam: Boolean(leadTeam?.data),
    isManagerOfTeam: Boolean(managerLink?.data),
  };
}

export async function canEmployeeActOnStage(
  db: Db,
  stage: ChainStage,
  actor: ApprovalActor,
  targetEmployeeId: string,
): Promise<boolean> {
  const topology = await loadApprovalTopology(db, actor, targetEmployeeId);
  return canActorActOnStage(stage, actor, topology);
}
