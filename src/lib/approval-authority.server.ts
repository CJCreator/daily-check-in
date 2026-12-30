import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import {
  canActorActOnStage,
  type ApprovalActor,
  type ApprovalTargetTopology,
} from "@/lib/approval-authority";
import type { ChainStage } from "@/lib/approval";
import { dbError } from "@/lib/server-utils.server";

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

  const { data: target, error: targetError } = await db
    .from("employees")
    .select("team_id")
    .eq("id", targetEmployeeId)
    .maybeSingle();
  if (targetError) throw dbError(targetError, "Could not load the employee.");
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
      : Promise.resolve({ data: null, error: null }),
    roleGrantsAtLeast(actor.roles, "team_lead", "request.approve", "team")
      ? db
          .from("teams")
          .select("id")
          .eq("id", targetTeamId)
          .eq("lead_employee_id", actor.employeeId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (managerLink.error || leadTeam.error) {
    throw dbError(
      (managerLink.error ?? leadTeam.error) as { message: string },
      "Could not check the approval route.",
    );
  }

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
