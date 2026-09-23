/**
 * F20: pure row-mapping logic for the holidays bulk-import, pulled out of
 * the route component so the date-parsing fix (avoid a UTC round-trip that
 * shifts an Excel date cell by a day) is unit-testable without a DOM/xlsx
 * harness.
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

  // A spreadsheet library can hand back Date objects at local midnight for
  // the calendar date it read. Reading those back with .toISOString()
  // (UTC) can shift the date by one day depending on the browser's/xlsx
  // parse options' local timezone. Use the local calendar fields instead
  // so the imported date matches what's in the file. The route calls
  // sheet_to_json with { raw: false, dateNF: "yyyy-mm-dd" }, so in
  // practice dateVal already arrives as a "yyyy-mm-dd" string — the Date
  // branch here is defensive for any caller that doesn't set those options.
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
