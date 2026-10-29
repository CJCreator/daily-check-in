import {
  canCorrectAttendanceForEmployee,
  type AttendanceCorrectionActor,
} from "@/lib/attendance-correction";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";

type Db = any;

export type PayrollLockState = {
  hasLockedRun: boolean;
  locked: boolean;
};

export async function loadAttendanceCorrectionTopology(
  db: Db,
  actor: AttendanceCorrectionActor,
): Promise<{ managedTeamIds: string[]; leadTeamIds: string[] }> {
  const [managerTeams, leadTeams] = await Promise.all([
    roleGrantsAtLeast(actor.roles, "manager", "attendance.correct", "managed")
      ? db
          .from("manager_teams")
          .select("team_id")
          .eq("manager_employee_id", actor.employeeId)
      : Promise.resolve({ data: [] }),
    roleGrantsAtLeast(actor.roles, "team_lead", "attendance.correct", "team")
      ? db.from("teams").select("id").eq("lead_employee_id", actor.employeeId)
      : Promise.resolve({ data: [] }),
  ]);

  return {
    managedTeamIds: ((managerTeams?.data ?? []) as { team_id: string }[]).map(
      (row) => row.team_id,
    ),
    leadTeamIds: ((leadTeams?.data ?? []) as { id: string }[]).map(
      (row) => row.id,
    ),
  };
}

export async function assertCanCorrectAttendance(
  db: Db,
  actor: AttendanceCorrectionActor,
  targetEmployeeIds: string[],
  message: string,
): Promise<void> {
  if (holdsAtLeast(actor.roles, "attendance.correct", "org")) return;

  const [{ data: targets }, topology] = await Promise.all([
    db
      .from("employees")
      .select("id, team_id, skip_level_manager_id")
      .in("id", targetEmployeeIds),
    loadAttendanceCorrectionTopology(db, actor),
  ]);

  const targetById = new Map<string, any>(
    ((targets ?? []) as any[]).map((target) => [target.id, target]),
  );

  for (const targetEmployeeId of targetEmployeeIds) {
    const target = targetById.get(targetEmployeeId);
    if (
      !canCorrectAttendanceForEmployee(
        actor,
        target
          ? {
              teamId: target.team_id ?? null,
              skipLevelManagerId: target.skip_level_manager_id ?? null,
            }
          : undefined,
        topology,
      )
    ) {
      throw new Error(message);
    }
  }
}

export async function supersedeLeaveRequest(
  db: Db,
  flowFns: any,
  params: {
    requestId: string;
    actorEmployeeId: string | null;
    actorRole: string;
    comment: string;
  },
): Promise<void> {
  const { data: request } = await db
    .from("leave_requests")
    .select("id, status, date, code_id, employee_id")
    .eq("id", params.requestId)
    .maybeSingle();

  await db.from("leave_request_events").insert({
    request_id: params.requestId,
    stage_order: null,
    action: "withdrawn",
    actor_employee_id: params.actorEmployeeId,
    actor_role: params.actorRole,
    comment: params.comment,
  });
  await flowFns.syncRequest(db, params.requestId, "withdrawn");

  if (request?.status !== "approved") return;

  const { restoreApprovedLeaveBalance } =
    await import("@/lib/leave-approval.server");
  await restoreApprovedLeaveBalance(db, request);
}

export async function payrollLockState(
  db: Db,
  employeeIds: string[],
  dates: string[],
): Promise<PayrollLockState> {
  if (employeeIds.length === 0 || dates.length === 0) {
    return { hasLockedRun: false, locked: false };
  }

  const sortedDates = [...dates].sort();
  const minDate = sortedDates[0]!;
  const maxDate = sortedDates[sortedDates.length - 1]!;

  const { data: lockedRuns } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end")
    .lte("period_start", maxDate)
    .gte("period_end", minDate)
    .in("status", ["finalized", "published"]);

  if (!lockedRuns || lockedRuns.length === 0) {
    return { hasLockedRun: false, locked: false };
  }

  const { data: lockedSlips } = await db
    .from("payslips")
    .select("payroll_run_id, employee_id")
    .in("employee_id", employeeIds)
    .in(
      "payroll_run_id",
      (lockedRuns as any[]).map((run) => run.id),
    );

  if (!lockedSlips || lockedSlips.length === 0) {
    return { hasLockedRun: true, locked: false };
  }

  const lockedKeys = new Set(
    (lockedSlips as any[]).map(
      (slip) => `${slip.payroll_run_id}:${slip.employee_id}`,
    ),
  );

  for (const employeeId of employeeIds) {
    for (const date of dates) {
      for (const run of lockedRuns as any[]) {
        if (
          date >= run.period_start &&
          date <= run.period_end &&
          lockedKeys.has(`${run.id}:${employeeId}`)
        ) {
          return { hasLockedRun: true, locked: true };
        }
      }
    }
  }

  return { hasLockedRun: true, locked: false };
}
