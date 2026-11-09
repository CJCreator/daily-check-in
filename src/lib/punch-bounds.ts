/**
 * Punch bounds (spec 4.5): no attendance punch before the employee's
 * join date or after their last working day. Dates are YYYY-MM-DD, so
 * string comparison is chronological. Both bounds are inclusive.
 */
export type PunchBounds = {
  joinDate?: string | null;
  lastWorkingDay?: string | null;
};

export type PunchBoundsResult =
  { allowed: true } | { allowed: false; message: string };

export type SelfPunchInput = {
  date: string;
  today: string;
  lastWorkingDay: string | null | undefined;
  isSettled: boolean;
  existingEntry: {
    leave_request_id?: string | null | undefined;
    approval_state?: string | null | undefined;
  } | null;
  code: {
    self_punchable?: boolean | null | undefined;
    requires_approval?: boolean | null | undefined;
  } | null;
};

/**
 * Business rule for a self-marked punch (FE-46): only today, only before the last working
 * day, never after Full & Final, never over a leave request or a pending approval, and only
 * for self-punchable codes that do not need approval. The database trigger (migration 0036)
 * enforces the code rule too; this keeps the client rule testable and in one place.
 */
export function checkSelfPunchEligibility(
  input: SelfPunchInput,
): PunchBoundsResult {
  const { date, today, lastWorkingDay, isSettled, existingEntry, code } = input;
  if (isSettled) {
    return {
      allowed: false,
      message:
        "Your account has completed Full & Final settlement. Attendance marking is disabled.",
    };
  }
  if (lastWorkingDay && date > lastWorkingDay) {
    return {
      allowed: false,
      message: `Cannot mark attendance after your Last Working Day (${lastWorkingDay}).`,
    };
  }
  if (date !== today) {
    return {
      allowed: false,
      message:
        "You can only mark today here. Apply for leave or request a correction for other days.",
    };
  }
  if (existingEntry?.leave_request_id) {
    return {
      allowed: false,
      message:
        "This day is attached to a leave request. Please withdraw the request in My Requests before marking attendance.",
    };
  }
  if (existingEntry?.approval_state === "applied") {
    return {
      allowed: false,
      message:
        "This day is currently awaiting approval. Please withdraw the request in My Requests before marking attendance.",
    };
  }
  if (!code?.self_punchable || code.requires_approval) {
    return {
      allowed: false,
      message: "This attendance code can only be set by your manager or HR.",
    };
  }
  return { allowed: true };
}

export function checkPunchBounds(
  date: string,
  bounds: PunchBounds,
): PunchBoundsResult {
  if (bounds.joinDate && date < bounds.joinDate) {
    return {
      allowed: false,
      message: `You can't mark attendance before your join date (${bounds.joinDate}).`,
    };
  }
  if (bounds.lastWorkingDay && date > bounds.lastWorkingDay) {
    return {
      allowed: false,
      message: `You can't mark attendance after your last working day (${bounds.lastWorkingDay}).`,
    };
  }
  return { allowed: true };
}
