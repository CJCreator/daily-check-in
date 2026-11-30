/**
 * Single source of truth for corporate operational timezone (Asia/Kolkata, IST, UTC+5:30).
 * Prevents date boundary mismatches between client and server around midnight UTC.
 */

export const OPERATIONAL_TIMEZONE = "Asia/Kolkata";

/** Returns the current date formatted as YYYY-MM-DD in Asia/Kolkata. */
export function getTodayInIst(): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: OPERATIONAL_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

/** Formats any Date or ISO timestamp into YYYY-MM-DD in Asia/Kolkata. */
export function formatDateInIst(date: Date | string | number): string {
  const d =
    typeof date === "string" || typeof date === "number"
      ? new Date(date)
      : date;
  if (isNaN(d.getTime())) return "";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: OPERATIONAL_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(d);
}

/** Returns the current year (number) in Asia/Kolkata. */
export function getCurrentYearInIst(): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: OPERATIONAL_TIMEZONE,
    year: "numeric",
  });
  return Number(formatter.format(new Date()));
}

/** Checks whether an ISO date string (YYYY-MM-DD) is in the future in Asia/Kolkata. */
export function isFutureDateInIst(dateStr: string): boolean {
  return dateStr > getTodayInIst();
}

/**
 * F16: Returns the current month (1-12) in Asia/Kolkata. Used alongside
 * `getCurrentYearInIst` so the monthly accrual sweep credits the month IST
 * considers current, not the server's UTC month (a run in the last ~5.5
 * hours of a UTC month is still the *next* month in IST).
 */
export function getCurrentMonthInIst(): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: OPERATIONAL_TIMEZONE,
    month: "numeric",
  });
  return Number(formatter.format(new Date()));
}

/**
 * The month a leave-accrual run at `at` credits: the IST calendar month that
 * instant falls in. The scheduler fires at 00:10 IST on the 1st (18:40 UTC the
 * day before), so this is the month that has just started. Year and month come
 * from one instant, so a run at the turn of the year cannot pair December with
 * the new year.
 */
export function accrualPeriodAt(at: Date = new Date()): {
  year: number;
  month: number;
} {
  const [y, m] = formatDateInIst(at).split("-").map(Number);
  return { year: y ?? NaN, month: m ?? NaN };
}

/**
 * F67: Add `days` to a YYYY-MM-DD string without UTC parsing drift.
 * Treats the input as a date in Asia/Kolkata, increments it by the given
 * number of days and returns YYYY-MM-DD. Works correctly under any TZ env.
 */
export function addDaysIso(dateStr: string, days: number): string {
  // Parse the year/month/day parts directly — avoids midnight UTC ambiguity.
  const parts = dateStr.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  // Build a Date at noon IST (UTC+5:30 = UTC+19800s) to safely clear DST issues.
  const utcMs = Date.UTC(y, m - 1, d, 12, 0, 0) + days * 86_400_000;
  return formatDateInIst(new Date(utcMs));
}
