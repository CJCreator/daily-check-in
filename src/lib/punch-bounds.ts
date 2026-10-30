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
