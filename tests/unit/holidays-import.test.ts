import test from "node:test";
import assert from "node:assert/strict";

import ExcelJS from "exceljs";

import {
  parseHolidayImportRow,
  readHolidayImport,
} from "../../src/lib/holidays-import";
import { parseHeaderedWorkbook } from "../../src/lib/bulk-upload.server";

test("REM-017: an uploaded holiday workbook maps to the same calendar dates under any TZ", async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Holidays");
  sheet.addRow(["Date", "Name", "Optional"]);
  const dated = sheet.addRow([
    new Date(Date.UTC(2026, 0, 26)),
    "Republic Day",
    "No",
  ]);
  dated.getCell(1).numFmt = "yyyy-mm-dd";
  sheet.addRow(["2026-11-01", "Optional Festival", "Yes"]);
  const bytes = new Uint8Array((await book.xlsx.writeBuffer()) as ArrayBuffer);

  const originalTz = process.env.TZ;
  try {
    for (const tz of ["Asia/Kolkata", "America/New_York", "UTC"]) {
      process.env.TZ = tz;
      const raw = await parseHeaderedWorkbook(bytes);
      const mapped = raw.map((row) => parseHolidayImportRow(row));
      assert.deepEqual(
        mapped.map((h) => [h?.holiday_date, h?.name, h?.is_optional]),
        [
          ["2026-01-26", "Republic Day", false],
          ["2026-11-01", "Optional Festival", true],
        ],
        `mismatch under TZ=${tz}`,
      );
    }
  } finally {
    process.env.TZ = originalTz;
  }
});

test("F20: a holiday date string round-trips regardless of process timezone", () => {
  const originalTz = process.env.TZ;
  try {
    for (const tz of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = tz;
      const row = parseHolidayImportRow({
        Date: "2026-01-26",
        Name: "Republic Day",
      });
      assert.equal(row?.holiday_date, "2026-01-26", `mismatch under TZ=${tz}`);
    }
  } finally {
    process.env.TZ = originalTz;
  }
});

test("F20: a Date object (e.g. cellDates without raw/dateNF) still maps to its own calendar date", () => {
  // A Date at local midnight for 2026-01-26 — must not shift a day via a
  // UTC round-trip, regardless of the running process's timezone.
  const d = new Date(2026, 0, 26, 0, 0, 0);
  const row = parseHolidayImportRow({ Date: d, Name: "Republic Day" });
  assert.equal(row?.holiday_date, "2026-01-26");
});

test("F20: flexible column names and optional-flag parsing", () => {
  assert.deepEqual(
    parseHolidayImportRow({
      "Holiday Date": "2026-12-25",
      "Holiday Name": "Christmas",
      "Is Optional": "Yes",
    }),
    { holiday_date: "2026-12-25", name: "Christmas", is_optional: true },
  );
  assert.equal(
    parseHolidayImportRow({ date: "2026-08-15", name: "Independence Day" })
      ?.is_optional,
    false,
  );
});

test("F20: a row missing a date or name is skipped", () => {
  assert.equal(parseHolidayImportRow({ Name: "No Date" }), null);
  assert.equal(parseHolidayImportRow({ Date: "2026-01-01" }), null);
});

test("item 74: slashed holiday dates are read day first", () => {
  assert.equal(
    parseHolidayImportRow({ Date: "05/01/2027", Name: "A" })?.holiday_date,
    "2027-01-05",
  );
  assert.equal(
    parseHolidayImportRow({ Date: "26/01/2027", Name: "B" })?.holiday_date,
    "2027-01-26",
  );
});

test("item 74: refused rows are listed with their sheet row and column", async () => {
  const bytes = new TextEncoder().encode(
    "Date,Name\n26/01/2027,Republic Day\n\n31/02/2027,Bad\n01/05/27,Short year\n,No date\n2027-08-15,\n",
  );
  const rows = await parseHeaderedWorkbook(bytes, undefined, "__row");
  const { holidays, refused } = readHolidayImport(rows);

  assert.deepEqual(
    holidays.map((h) => h.holiday_date),
    ["2027-01-26"],
  );
  assert.deepEqual(
    refused.map((r) => r.split(":")[0]),
    ["Row 4, Date", "Row 5, Date", "Row 6, Date", "Row 7, Name"],
  );
});
