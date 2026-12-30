/**
 * Pure row mapping for holiday bulk import. Dates come from `parseHolidayUploadFile`
 * as `yyyy-mm-dd` strings to avoid UTC round-trips shifting Excel date cells by a day.
 */
import { readSheetDate, SHEET_DATE_FORMATS } from "@/lib/bulk-dates";

export type ParsedHolidayRow = {
  holiday_date: string;
  name: string;
  is_optional: boolean;
};

function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

type HolidayRowResult =
  { holiday: ParsedHolidayRow } | { column: "Date" | "Name"; problem: string };

function readHolidayRow(row: Record<string, unknown>): HolidayRowResult {
  const dateVal = (row["Date"] ??
    row["date"] ??
    row["Holiday Date"] ??
    row["holiday_date"]) as string | Date | undefined;
  const nameVal = (row["Name"] ??
    row["name"] ??
    row["Holiday Name"] ??
    row["holiday_name"] ??
    row["Title"]) as string | undefined;
  const optVal = (row["Optional"] ??
    row["optional"] ??
    row["Is Optional"] ??
    row["is_optional"]) as string | boolean | undefined;

  if (!dateVal) return { column: "Date", problem: "is empty" };
  // Spreadsheet parsers can yield Date objects at local midnight; use local fields so .toISOString() never shifts the day.
  const date =
    dateVal instanceof Date
      ? formatLocalDate(dateVal)
      : readSheetDate(String(dateVal));
  if (!date)
    return {
      column: "Date",
      problem: `"${String(dateVal).trim()}" is not a real date, use ${SHEET_DATE_FORMATS}`,
    };
  const name = String(nameVal ?? "").trim();
  if (!name) return { column: "Name", problem: "is empty" };

  return {
    holiday: {
      holiday_date: date,
      name,
      is_optional:
        String(optVal).toLowerCase() === "true" ||
        String(optVal).toLowerCase() === "yes",
    },
  };
}

export function parseHolidayImportRow(
  row: Record<string, unknown>,
): ParsedHolidayRow | null {
  const result = readHolidayRow(row);
  return "holiday" in result ? result.holiday : null;
}

/** The column the upload reader puts each row's sheet row number in. */
export const SHEET_ROW_KEY = "__row";

export function readHolidayImport(rows: Record<string, unknown>[]): {
  holidays: ParsedHolidayRow[];
  refused: string[];
} {
  const holidays: ParsedHolidayRow[] = [];
  const refused: string[] = [];
  rows.forEach((row, index) => {
    const result = readHolidayRow(row);
    if ("holiday" in result) holidays.push(result.holiday);
    else
      refused.push(
        `Row ${row[SHEET_ROW_KEY] ?? index + 2}, ${result.column}: ${result.problem}`,
      );
  });
  return { holidays, refused };
}
