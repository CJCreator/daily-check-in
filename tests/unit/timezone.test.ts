import test from "node:test";
import assert from "node:assert/strict";

import { addDaysIso, formatDateInIst } from "../../src/lib/timezone";

test("F67: addDaysIso steps a calendar date without UTC/local drift, month/year rollover included", () => {
  assert.equal(addDaysIso("2026-01-31", 1), "2026-02-01");
  assert.equal(addDaysIso("2026-12-31", 1), "2027-01-01");
  assert.equal(addDaysIso("2026-02-28", 1), "2026-03-01"); // non-leap year
  assert.equal(addDaysIso("2028-02-28", 1), "2028-02-29"); // leap year
  assert.equal(addDaysIso("2026-09-15", 60), "2026-11-14");
  assert.equal(addDaysIso("2026-09-15", 0), "2026-09-15");
});

test("F67: addDaysIso gives the same result regardless of the process's local timezone", () => {
  const originalTz = process.env.TZ;
  try {
    process.env.TZ = "America/New_York"; // UTC-5, behind
    const fromNy = addDaysIso("2026-09-15", 60);
    process.env.TZ = "Asia/Kolkata"; // UTC+5:30, ahead
    const fromIst = addDaysIso("2026-09-15", 60);
    assert.equal(fromNy, fromIst);
    assert.equal(fromNy, "2026-11-14");
  } finally {
    process.env.TZ = originalTz;
  }
});

test("F67: formatDateInIst is stable across the process's local timezone", () => {
  const originalTz = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const fromNy = formatDateInIst("2026-09-15T23:45:00Z"); // late evening UTC -> next day in IST
    process.env.TZ = "Asia/Kolkata";
    const fromIst = formatDateInIst("2026-09-15T23:45:00Z");
    assert.equal(fromNy, fromIst);
    assert.equal(fromNy, "2026-09-16");
  } finally {
    process.env.TZ = originalTz;
  }
});
