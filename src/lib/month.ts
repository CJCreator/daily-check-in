/** Month and day helpers for keys such as "2026-08". Everything uses the local calendar. */

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** A month key in YYYY-MM form. */
export function monthKey(date: Date): string {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}`;
}

export function currentMonthKey(): string {
  return monthKey(new Date());
}

const MONTH_KEY_PATTERN = /^(\d{4})-(\d{2})$/;

/** True only for a real YYYY-MM month (01-12). */
export function isValidMonthKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = MONTH_KEY_PATTERN.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

/** Route search helper: a valid month key, or undefined so the caller falls back to the current month. */
export function sanitizeMonthParam(value: unknown): string | undefined {
  return isValidMonthKey(value) ? value : undefined;
}

/** F65: the last *completed* month — the sensible default for a payroll run picker. */
export function previousMonthKey(): string {
  return shiftMonth(currentMonthKey(), -1);
}

/** Local midnight on the first of the month. Throws on a key that is not a real month. */
export function monthStart(key: string): Date {
  if (!isValidMonthKey(key)) throw new RangeError("Invalid month key");
  return new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1);
}

/** The last millisecond of the month. */
export function monthEnd(key: string): Date {
  const start = monthStart(key);
  return new Date(
    start.getFullYear(),
    start.getMonth() + 1,
    0,
    23,
    59,
    59,
    999,
  );
}

export function monthLabel(key: string): string {
  const start = monthStart(key);
  return `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}`;
}

export function shiftMonth(key: string, delta: number): string {
  const start = monthStart(key);
  return monthKey(new Date(start.getFullYear(), start.getMonth() + delta, 1));
}

export function isoDate(date: Date): string {
  return `${monthKey(date)}-${pad(date.getDate())}`;
}

export function daysInMonth(key: string): Date[] {
  const start = monthStart(key);
  const end = monthEnd(key);
  const days: Date[] = [];
  for (let d = 1; d <= end.getDate(); d++) {
    days.push(new Date(start.getFullYear(), start.getMonth(), d));
  }
  return days;
}

export function monthRange(key: string): { from: string; to: string } {
  return { from: isoDate(monthStart(key)), to: isoDate(monthEnd(key)) };
}
