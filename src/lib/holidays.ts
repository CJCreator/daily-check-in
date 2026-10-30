/**
 * Holiday calendars per location (WP 6.8). Pure.
 *
 * A holiday row with `location_id` null applies to every location; a row with a
 * location id applies to that location only. An employee's holiday set for a
 * date is the union of both kinds. Every consumer (payroll, leave day counting,
 * attendance, reports, home screens) must resolve holidays through
 * `holidaysForEmployee` rather than filtering ad hoc.
 */

export type LocatedHoliday = {
  date: string;
  is_optional?: boolean | null;
  location_id?: string | null | undefined;
};

/** The holidays that apply to an employee at `locationId` (all-location rows plus that location's rows). */
export function holidaysForEmployee<
  T extends { location_id?: string | null | undefined },
>(holidays: readonly T[], locationId: string | null | undefined): T[] {
  return holidays.filter(
    (h) => !h.location_id || (!!locationId && h.location_id === locationId),
  );
}

/** Dates of the holidays that apply to the employee. Optional holidays are excluded unless asked for. */
export function holidayDatesForEmployee(
  holidays: readonly LocatedHoliday[],
  locationId: string | null | undefined,
  opts: { includeOptional?: boolean } = {},
): Set<string> {
  const out = new Set<string>();
  for (const h of holidaysForEmployee(holidays, locationId)) {
    if (h.is_optional && !opts.includeOptional) continue;
    out.add(h.date);
  }
  return out;
}

/**
 * Stable strings for hashing a holiday calendar. All-location rows stay the bare
 * date (so fingerprints of single-office data are unchanged); location rows are
 * prefixed with the location id.
 */
export function holidayFingerprintEntries(
  holidays: readonly LocatedHoliday[],
): string[] {
  return holidays.map((h) =>
    h.location_id ? `${h.location_id}:${h.date}` : h.date,
  );
}

/**
 * The implicit attendance codes payroll adds for one employee: "PH" for each
 * mandatory holiday of their calendar and "WO" for each scheduled week-off that
 * is not a holiday, on days they have not marked, within their scoped range.
 * Also the working days in the full period on their calendar.
 */
export function payrollCalendarForEmployee(args: {
  periodDates: readonly string[];
  start: string;
  countUntil: string;
  markedDates: ReadonlySet<string>;
  holidayDates: ReadonlySet<string>;
  isWeekOff: (date: string) => boolean;
}): { implicitCodes: string[]; workingDaysInPeriod: number } {
  const { periodDates, start, countUntil, markedDates, holidayDates } = args;
  const implicitCodes: string[] = [];
  for (const hDate of holidayDates) {
    if (hDate >= start && hDate <= countUntil && !markedDates.has(hDate)) {
      implicitCodes.push("PH");
    }
  }
  if (start <= countUntil) {
    for (const d of periodDates) {
      if (d < start || d > countUntil) continue;
      if (!markedDates.has(d) && !holidayDates.has(d) && args.isWeekOff(d)) {
        implicitCodes.push("WO");
      }
    }
  }
  let workingDaysInPeriod = 0;
  for (const d of periodDates) {
    if (!holidayDates.has(d) && !args.isWeekOff(d)) workingDaysInPeriod++;
  }
  return { implicitCodes, workingDaysInPeriod };
}
