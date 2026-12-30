/**
 * Pure per-location holiday calendar helpers. `location_id === null` applies to
 * all locations; resolve employee calendars via `holidaysForEmployee`.
 */

export type LocatedHoliday = {
  date: string;
  is_optional?: boolean | null;
  location_id?: string | null | undefined;
};

export function holidaysForEmployee<
  T extends { location_id?: string | null | undefined },
>(holidays: readonly T[], locationId: string | null | undefined): T[] {
  return holidays.filter(
    (h) => !h.location_id || (!!locationId && h.location_id === locationId),
  );
}

/** Optional holidays are excluded unless requested. */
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
