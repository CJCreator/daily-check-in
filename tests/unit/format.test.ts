import test from "node:test";
import assert from "node:assert/strict";

import {
  formatDateIst,
  formatDateTimeIst,
  formatNumberIn,
  formatRupees,
  formatTimeIst,
  formatWeekdayDayIst,
  getTodayInIst,
  yearInIst,
} from "../../src/lib/format";

test("dates show in IST even when the instant is a different UTC day", () => {
  // 20:00 UTC on 31 Dec is 01:30 IST on 1 Jan.
  assert.equal(formatDateIst("2026-12-31T20:00:00Z"), "1 Jan 2027");
  assert.equal(yearInIst("2026-12-31T20:00:00Z"), 2027);
});

test("a plain YYYY-MM-DD day is not shifted", () => {
  assert.equal(formatDateIst("2026-12-01"), "1 Dec 2026");
  assert.equal(formatWeekdayDayIst("2026-12-01"), "Tue 1");
});

test("date and time are IST, 12-hour", () => {
  assert.match(
    formatDateTimeIst("2026-12-01T10:15:00Z"),
    /^1 Dec 2026,? 3:45 pm$/i,
  );
  assert.match(formatTimeIst("2026-12-01T10:15:00Z"), /^3:45 pm$/i);
});

test("bad or empty dates give empty text", () => {
  assert.equal(formatDateIst(null), "");
  assert.equal(formatDateIst("nope"), "");
  assert.equal(formatTimeIst(undefined), "");
});

test("money uses rupees and lakh grouping", () => {
  assert.equal(formatRupees(123456).replace(/\s/g, ""), "₹1,23,456");
  assert.equal(
    formatRupees(1234.5, { decimals: 2 }).replace(/\s/g, ""),
    "₹1,234.50",
  );
  assert.equal(formatRupees(null).replace(/\s/g, ""), "₹0");
  assert.equal(formatNumberIn(1234567), "12,34,567");
});

test("getTodayInIst is a YYYY-MM-DD day", () => {
  assert.match(getTodayInIst(), /^\d{4}-\d{2}-\d{2}$/);
});
