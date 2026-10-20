import type { Role } from "@/lib/roles";

export type AttendanceCorrectionActor = {
  employeeId: string;
  roles: Role[];
};

export type AttendanceCorrectionTarget = {
  teamId: string | null;
  skipLevelManagerId?: string | null;
};

export type AttendanceCorrectionTopology = {
  managedTeamIds: readonly string[];
  leadTeamIds: readonly string[];
};

export function isAttendanceCorrector(roles: Role[]): boolean {
  return roles.some(
    (role) => role === "team_lead" || role === "manager" || role === "hr_admin",
  );
}

export function canCorrectAttendanceForEmployee(
  actor: AttendanceCorrectionActor,
  target: AttendanceCorrectionTarget | undefined,
  topology: AttendanceCorrectionTopology,
): boolean {
  if (actor.roles.includes("hr_admin")) return true;
  if (!target) return false;

  if (target.teamId) {
    if (
      topology.managedTeamIds.includes(target.teamId) ||
      topology.leadTeamIds.includes(target.teamId)
    ) {
      return true;
    }
  }

  return target.skipLevelManagerId === actor.employeeId;
}
