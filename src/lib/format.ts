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

/** Money in rupees, en-IN grouping, for example "₹1,23,456" (no paise unless asked). */
export function formatRupees(
  amount: number | null | undefined,
  options: { decimals?: number } = {},
): string {
  const decimals = options.decimals ?? 0;
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number(amount ?? 0));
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
