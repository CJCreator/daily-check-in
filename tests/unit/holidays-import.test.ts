import test from "node:test";
import assert from "node:assert/strict";

import { parseHolidayImportRow } from "../../src/lib/holidays-import";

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
