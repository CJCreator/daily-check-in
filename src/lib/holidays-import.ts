/**
 * Pure row mapping for holiday bulk import. Dates come from `parseHolidayUploadFile`
 * as `yyyy-mm-dd` strings to avoid UTC round-trips shifting Excel date cells by a day.
 */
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

export function parseHolidayImportRow(
  row: Record<string, unknown>,
): ParsedHolidayRow | null {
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

  if (!nameVal || !dateVal) return null;

  // Spreadsheet parsers can yield Date objects at local midnight; use local fields so .toISOString() never shifts the day.
  let formattedDate = "";
  if (dateVal instanceof Date) {
    formattedDate = formatLocalDate(dateVal);
  } else if (typeof dateVal === "string") {
    const trimmed = dateVal.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      formattedDate = trimmed;
    } else {
      const d = new Date(trimmed);
      if (!isNaN(d.getTime())) {
        formattedDate = formatLocalDate(d);
      }
    }
  }

  if (!formattedDate) return null;

  return {
    holiday_date: formattedDate,
    name: String(nameVal).trim(),
    is_optional:
      String(optVal).toLowerCase() === "true" ||
      String(optVal).toLowerCase() === "yes",
  };
}
