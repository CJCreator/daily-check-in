export type Draft = {
  id?: string;
  holiday_date: string;
  name: string;
  is_optional: boolean;
  /** Null: every location. */
  location_id: string | null;
};

export type ImportRow = {
  holiday_date: string;
  name: string;
  is_optional: boolean;
};

/** One approved leave day on a date that has just become a holiday. */
export type LeaveOnHoliday = { employeeName: string; date: string };

/**
 * Plain-English message listing approved leave that falls on a holiday HR just
 * saved. Nothing is changed for them; HR decides what to do. Returns null when
 * there is nothing to show.
 */
export function describeLeaveOnHoliday(
  leave: LeaveOnHoliday[] | undefined | null,
): string | null {
  if (!leave || leave.length === 0) return null;
  const lines = leave.map((l) => `${l.employeeName} (${l.date})`).join(", ");
  return `Saved. These people already have approved leave on this holiday, and nothing was changed for them: ${lines}. Please sort each one out.`;
}
