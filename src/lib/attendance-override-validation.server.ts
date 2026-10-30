import { isArchivedStatus } from "@/lib/fnf";

/**
 * Shared validation for approver/HR writes to attendance_entries outside
 * the normal punch/leave-approval paths (the Report screen's single and
 * batch override). F26/F45: neither override function validated the date
 * format, refused a future date, checked the code exists/isn't archived,
 * or blocked an approver from editing their own past attendance; the batch
 * path also never checked join date, exit date or an archived employee —
 * an admin-client write bypasses the RLS rule (migration 0030) that would
 * otherwise catch those.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertValidOverrideDate(date: string, today: string): void {
  if (!DATE_RE.test(date)) {
    throw new Error(`Invalid date: ${date}.`);
  }
  // Guard against a syntactically valid but non-existent calendar date
  // (e.g. 2026-02-30), which Date normalizes silently.
  const [y, m, d] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m! - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw new Error(`Invalid date: ${date}.`);
  }
  if (date > today) {
    throw new Error(
      "Attendance cannot be marked for a future date through an override.",
    );
  }
}

export type OverrideCode = {
  id: string;
  short_code: string;
  archived: boolean;
};

export function assertUsableOverrideCode(
  code: OverrideCode | null | undefined,
): asserts code is OverrideCode {
  if (!code) throw new Error("Unknown attendance code.");
  if (code.archived) throw new Error("This attendance code is archived.");
}

export type OverrideTargetEmployee = {
  id: string;
  join_date: string;
  exit_date: string | null;
  last_working_day?: string | null;
  offboarding_status?: string | null;
};

/**
 * Refuses a write for a date before the employee joined, after their last
 * working day/exit date, or for an employee who has completed F&F
 * settlement — the same rule RLS applies to a direct client write
 * (migration 0030), which this admin-client path would otherwise bypass.
 */
export function assertEmployeeEditableOnDate(
  emp: OverrideTargetEmployee,
  date: string,
): void {
  if (isArchivedStatus(emp.offboarding_status)) {
    throw new Error(
      "This employee has completed Full & Final settlement; attendance can no longer be edited.",
    );
  }
  if (emp.join_date && date < emp.join_date) {
    throw new Error("Cannot mark attendance before the employee's join date.");
  }
  const lwd = emp.last_working_day || emp.exit_date;
  if (lwd && date > lwd) {
    throw new Error(
      "Cannot mark attendance after the employee's last working day.",
    );
  }
}

/**
 * F26: an approver may not use the override path to edit their own past
 * attendance — that must go through a second approver (or, for HR, an
 * explicit flagged flow), never a unilateral self-correction.
 */
export function assertNotSelfEditingPastDay(
  actorEmployeeId: string,
  targetEmployeeId: string,
  date: string,
  today: string,
): void {
  if (actorEmployeeId === targetEmployeeId && date < today) {
    throw new Error(
      "You cannot override your own past attendance. Ask another approver or HR to make this change.",
    );
  }
}
