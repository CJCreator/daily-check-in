/**
 * One place for how the app shows dates, times and money: always India time
 * (Asia/Kolkata) and en-IN style, never the device's own clock or language.
 */
import { OPERATIONAL_TIMEZONE, getTodayInIst } from "@/lib/timezone";

export { getTodayInIst };

const LOCALE = "en-IN";

function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * A plain calendar day (YYYY-MM-DD) is parsed at noon UTC so IST never moves
 * it to another day.
 */
function toDateOrDay(value: Date | string | number | null | undefined) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return toDate(`${value}T12:00:00Z`);
  }
  return toDate(value);
}

function fmt(
  value: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions,
): string {
  const d = toDateOrDay(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: OPERATIONAL_TIMEZONE,
    ...options,
  }).format(d);
}

/** A date in IST, for example "1 Dec 2026". Empty text if the value is not a date. */
export function formatDateIst(
  value: Date | string | number | null | undefined,
): string {
  return fmt(value, { day: "numeric", month: "short", year: "numeric" });
}

/** A date and time in IST, for example "1 Dec 2026, 3:45 pm". */
export function formatDateTimeIst(
  value: Date | string | number | null | undefined,
): string {
  return fmt(value, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

/** A time of day in IST, for example "3:45 pm". */
export function formatTimeIst(
  value: Date | string | number | null | undefined,
): string {
  return fmt(value, { hour: "numeric", minute: "2-digit", hour12: true });
}

/** Short day label in IST, for example "Mon 1". */
export function formatWeekdayDayIst(
  value: Date | string | number | null | undefined,
): string {
  return fmt(value, { weekday: "short", day: "numeric" });
}

/** Long weekday name in IST, for example "Tuesday". */
export function formatWeekdayLongIst(
  value: Date | string | number | null | undefined,
): string {
  return fmt(value, { weekday: "long" });
}

/** Long month name in IST, for example "December". */
export function formatMonthLongIst(
  value: Date | string | number | null | undefined,
): string {
  return fmt(value, { month: "long" });
}

/** Year in IST as a number (NaN if the value is not a date). */
export function yearInIst(
  value: Date | string | number | null | undefined,
): number {
  return Number(fmt(value, { year: "numeric" }).replace(/\D/g, "")) || NaN;
}

/**
 * The one way to show money: rupees, en-IN grouping (lakh/crore), for example
 * "₹1,23,456" or "₹1,23,456.50". Missing or non-numeric amounts show "—" (not a fake "₹0").
 * `decimals`: "auto" (the default, owner's choice) shows 2 decimals only when the amount
 * has paise; a number fixes the paise.
 */
export function formatInr(
  amount: number | string | null | undefined,
  options: { decimals?: number | "auto"; fallback?: string } = {},
): string {
  const fallback = options.fallback ?? "—";
  if (amount === null || amount === undefined || amount === "") return fallback;
  const n = Number(amount);
  if (!Number.isFinite(n)) return fallback;
  let decimals = options.decimals ?? "auto";
  if (decimals === "auto") {
    decimals = Math.round(n * 100) % 100 === 0 ? 0 : 2;
  }
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);
}

/**
 * Money in rupees, en-IN grouping: "₹1,23,456", or "₹1,23,456.50" when there are paise
 * (owner's choice: paise only when there are any). Kept for older callers, where a
 * missing amount means zero (a blank payslip deduction is ₹0). New code should use formatInr.
 */
export function formatRupees(
  amount: number | null | undefined,
  options: { decimals?: number | "auto" } = {},
): string {
  return formatInr(Number(amount ?? 0), {
    ...options,
    decimals: options.decimals ?? "auto",
  });
}

/** A plain number with en-IN grouping, for example "1,23,456". */
export function formatNumberIn(
  amount: number | null | undefined,
  options: { decimals?: number } = {},
): string {
  const decimals = options.decimals;
  return new Intl.NumberFormat(
    LOCALE,
    decimals === undefined
      ? { maximumFractionDigits: 3 }
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals },
  ).format(Number(amount ?? 0));
}

/**
 * Short day label in IST, for example "Wed 9 Dec". The year is added only when
 * it is not the current year ("Wed 9 Dec 2027"). Empty text for a bad date.
 */
export function formatDayShortIst(
  value: Date | string | number | null | undefined,
  now: Date = new Date(),
): string {
  const d = toDateOrDay(value);
  if (!d) return "";
  const sameYear = yearInIst(d) === yearInIst(now);
  return fmt(d, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).replace(/,/g, "");
}

/**
 * Relative time for recent events: "just now", "5 min ago", "3 h ago",
 * "2 days ago". After 7 days (or for a future time) it shows the date, for
 * example "1 Dec 2026". Empty text for a bad date.
 */
export function formatRelativeIst(
  value: Date | string | number | null | undefined,
  now: Date = new Date(),
): string {
  const d = toDateOrDay(value);
  if (!d) return "";
  const diff = now.getTime() - d.getTime();
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  if (diff < 0 || diff > 7 * DAY) return formatDateIst(d);
  if (diff < MIN) return "just now";
  if (diff < HOUR) return `${Math.floor(diff / MIN)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/**
 * Count plus the right word: plural(1, "account") is "1 account",
 * plural(3, "account") is "3 accounts", plural(2, "person", "people") is
 * "2 people". The count uses en-IN grouping ("12,345 accounts").
 */
export function plural(
  count: number,
  singular: string,
  pluralForm?: string,
): string {
  const word = count === 1 ? singular : (pluralForm ?? `${singular}s`);
  return `${formatNumberIn(count)} ${word}`;
}
