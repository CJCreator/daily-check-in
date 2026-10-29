import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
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
  return (
    roleGrantsAtLeast(roles, "team_lead", "attendance.correct", "team") ||
    roleGrantsAtLeast(roles, "manager", "attendance.correct", "managed") ||
    holdsAtLeast(roles, "attendance.correct", "org")
  );
}

export function canCorrectAttendanceForEmployee(
  actor: AttendanceCorrectionActor,
  target: AttendanceCorrectionTarget | undefined,
  topology: AttendanceCorrectionTopology,
): boolean {
  if (holdsAtLeast(actor.roles, "attendance.correct", "org")) return true;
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
