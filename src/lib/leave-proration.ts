/**
 * Pure helpers for prorating a monthly leave accrual for employees who join
 * or leave mid-month (spec 5.4, WP 4.7).
 *
 * Rule: a month's allowance is scaled by the share of the calendar month the
 * employee was employed, then rounded to the nearest half day. A full month
 * returns the allowance unchanged.
 *
 * Dates are ISO strings (YYYY-MM-DD) and are compared as calendar dates, so
 * no timezone is involved. A missing join date means "employed since before
 * the month"; a missing exit date means "employed past the month".
 */

/** Number of days in a calendar month (month is 1-12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Days of the month on which the employee was employed, from 0 to the
 * month length. `exitDate` is the last working day (inclusive).
 */
export function employedDaysInMonth(
  year: number,
  month: number,
  joinDate?: string | null,
  exitDate?: string | null,
): number {
  const total = daysInMonth(year, month);
  const prefix = `${year}-${String(month).padStart(2, "0")}`;

  // The first employed day of the month.
  let start = 1;
  if (joinDate) {
    if (joinDate > `${prefix}-${String(total).padStart(2, "0")}`) return 0;
    if (joinDate >= `${prefix}-01`) start = Number(joinDate.slice(8, 10));
  }

  // The last employed day of the month.
  let end = total;
  if (exitDate) {
    if (exitDate < `${prefix}-01`) return 0;
    if (exitDate < `${prefix}-${String(total).padStart(2, "0")}`) {
      end = Number(exitDate.slice(8, 10));
    }
  }

  return Math.max(0, end - start + 1);
}

/**
 * The accrual for one month after proration. Returns the full allowance when
 * the employee was employed for the whole month, and 0 when they were not
 * employed at all that month.
 */
export function prorateMonthlyAllowance(
  allowance: number,
  year: number,
  month: number,
  joinDate?: string | null,
  exitDate?: string | null,
): number {
  if (!(allowance > 0)) return 0;
  const total = daysInMonth(year, month);
  const employed = employedDaysInMonth(year, month, joinDate, exitDate);
  if (employed <= 0) return 0;
  if (employed >= total) return allowance;
  // Round to the nearest half day.
  return Math.round(((allowance * employed) / total) * 2) / 2;
}
