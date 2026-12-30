import {
  canCorrectAttendanceForEmployee,
  type AttendanceCorrectionActor,
} from "@/lib/attendance-correction";
import { holdsAtLeast, roleGrantsAtLeast } from "@/lib/permissions";
import type * as ChainFlow from "@/lib/chain-flow.server";
import type { Role } from "@/lib/roles";
import { dbError } from "@/lib/user-message";

type Db = any;
/** The employee columns the attendance-correction check reads. */
type TargetRow = {
  id: string;
  team_id: string | null;
  skip_level_manager_id: string | null;
};

type FlowFns = {
  syncRequest: (
    ...args: Parameters<typeof ChainFlow.syncRequest>
  ) => Promise<unknown>;
};

type PayrollLockState = {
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
      : Promise.resolve({ data: [], error: null }),
    roleGrantsAtLeast(actor.roles, "team_lead", "attendance.correct", "team")
      ? db.from("teams").select("id").eq("lead_employee_id", actor.employeeId)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (managerTeams.error)
    throw dbError(managerTeams.error, "Could not load your teams.");
  if (leadTeams.error)
    throw dbError(leadTeams.error, "Could not load your teams.");

  return {
    managedTeamIds: ((managerTeams.data ?? []) as { team_id: string }[]).map(
      (row) => row.team_id,
    ),
    leadTeamIds: ((leadTeams.data ?? []) as { id: string }[]).map(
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

  const [{ data: targets, error: targetsErr }, topology] = await Promise.all([
    db
      .from("employees")
      .select("id, team_id, skip_level_manager_id")
      .in("id", targetEmployeeIds),
    loadAttendanceCorrectionTopology(db, actor),
  ]);
  if (targetsErr) throw dbError(targetsErr, "Could not load the employees.");

  const targetById = new Map(
    ((targets ?? []) as TargetRow[]).map((target) => [target.id, target]),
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

/**
 * Refuses a browser-supplied leave request ID unless it is that person's request
 * on that day, so an override cannot withdraw anyone else's leave.
 */
export async function assertLeaveRequestsMatchDays(
  db: Db,
  claims: { requestId: string | null; employeeId: string; date: string }[],
): Promise<void> {
  const sent = claims.filter((c) => c.requestId);
  if (sent.length === 0) return;
  const { data, error } = await db
    .from("leave_requests")
    .select("id, employee_id, date")
    .in(
      "id",
      sent.map((c) => c.requestId),
    );
  if (error) throw dbError(error, "Could not load leave requests.");
  const byId = new Map(
    ((data ?? []) as { id: string; employee_id: string; date: string }[]).map(
      (r) => [r.id, r],
    ),
  );
  for (const claim of sent) {
    const found = byId.get(claim.requestId!);
    if (found?.employee_id !== claim.employeeId || found.date !== claim.date) {
      throw new Error(
        "That leave request does not belong to this person and day. Refresh and try again.",
      );
    }
  }
}

export async function supersedeLeaveRequest(
  db: Db,
  flowFns: FlowFns,
  params: {
    requestId: string;
    actorEmployeeId: string | null;
    actorRole: Role;
    comment: string;
  },
): Promise<void> {
  const { data: request, error: requestErr } = await db
    .from("leave_requests")
    .select("id, status, date, code_id, employee_id, request_kind")
    .eq("id", params.requestId)
    .maybeSingle();
  if (requestErr)
    throw dbError(requestErr, "Could not load the leave request.");

  if (request?.date && request.employee_id) {
    const lock = await payrollLockState(
      db,
      [request.employee_id],
      [request.date],
    );
    if (lock.locked) {
      throw new Error(
        "Cannot change leave inside a finalized or published payroll period.",
      );
    }
  }

  const { error: eventErr } = await db.from("leave_request_events").insert({
    request_id: params.requestId,
    stage_order: null,
    action: "withdrawn",
    actor_employee_id: params.actorEmployeeId,
    actor_role: params.actorRole,
    comment: params.comment,
  });
  if (eventErr) throw dbError(eventErr, "Could not save leave request events.");
  await flowFns.syncRequest(db, params.requestId, "withdrawn");

  // An approved regularization never moved a balance (transition_request), so there is none to give back.
  if (
    request?.status !== "approved" ||
    request.request_kind === "regularization"
  )
    return;

  const { restoreApprovedLeaveBalance } =
    await import("@/lib/leave-approval.server");
  await restoreApprovedLeaveBalance(db, request);
  await markDraftRunsNeedRecalc(db, [request.date]);
}

/**
 * Marks draft payroll runs covering any of these dates as "needs recalculation".
 * Call after an attendance or leave override lands on a draft period.
 * Safe before migration 0134: if the column is missing the update fails quietly
 * and the override goes ahead without the flag (same as before this change).
 */
export async function markDraftRunsNeedRecalc(
  db: Db,
  dates: string[],
): Promise<void> {
  if (dates.length === 0) return;
  const sorted = [...dates].sort();
  try {
    const result = await db
      .from("payroll_runs")
      .update({ needs_recalc: true })
      .eq("status", "draft")
      .lte("period_start", sorted[sorted.length - 1]!)
      .gte("period_end", sorted[0]!);
    const error = (
      result as { error?: { code?: string; message?: string } | null } | null
    )?.error;
    if (error) {
      const isMissingNeedsRecalc =
        (error.code === "PGRST204" || error.code === "42703") &&
        /needs_recalc/i.test(error.message ?? "");
      if (!isMissingNeedsRecalc) {
        console.error(
          "[markDraftRunsNeedRecalc] Failed to flag draft payroll runs:",
          { code: error.code, dates: sorted },
        );
      }
    }
  } catch (err) {
    console.error(
      "[markDraftRunsNeedRecalc] Exception while flagging draft payroll runs:",
      { err, dates: sorted },
    );
  }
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

  // Any finalized or published run covering a date locks it, whichever employee the leave is for.
  // Same rule as payroll_locked_for (migration 0087).
  const { data: lockedRuns, error: lockedErr } = await db
    .from("payroll_runs")
    .select("id, period_start, period_end")
    .lte("period_start", maxDate)
    .gte("period_end", minDate)
    .in("status", ["finalized", "published"]);
  // Fail closed: an unreadable calendar must not read as "not locked".
  if (lockedErr)
    throw dbError(lockedErr, "Could not check the payroll calendar.");

  if (!lockedRuns || lockedRuns.length === 0) {
    return { hasLockedRun: false, locked: false };
  }

  for (const date of dates) {
    for (const run of lockedRuns) {
      if (date >= run.period_start && date <= run.period_end) {
        return { hasLockedRun: true, locked: true };
      }
    }
  }

  return { hasLockedRun: true, locked: false };
}
