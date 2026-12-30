import { formatDateIst } from "@/lib/format";

/** The date shapes an upload accepts, for messages and template notes. */
export const SHEET_DATE_FORMATS = "DD/MM/YYYY or YYYY-MM-DD";

/**
 * Reads a date typed in a spreadsheet as `YYYY-MM-DD`. Slashed and dashed dates are day first,
 * as written in India. Null for anything else, including impossible dates and two-digit years.
 */
export function readSheetDate(value: string): string | null {
  const text = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const dayFirst = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/.exec(text);
  let year: number, month: number, day: number;
  if (iso) [year, month, day] = [+iso[1]!, +iso[2]!, +iso[3]!];
  else if (dayFirst)
    [day, month, year] = [+dayFirst[1]!, +dayFirst[3]!, +dayFirst[4]!];
  else return null;
  if (year < 1900 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    return null;
  return date.toISOString().slice(0, 10);
}

/** For the review screen: the day a date column was read as, for example "9 Jan 2026". */
export function dateAsRead(column: string, value: string): string | null {
  if (!/(^|_)date$|^effective_from$/.test(column)) return null;
  const day = readSheetDate(value);
  return day ? formatDateIst(day) : null;
}
