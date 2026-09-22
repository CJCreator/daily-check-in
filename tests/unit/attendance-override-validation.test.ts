import test from "node:test";
import assert from "node:assert/strict";

import {
  assertValidOverrideDate,
  assertUsableOverrideCode,
  assertEmployeeEditableOnDate,
  assertNotSelfEditingPastDay,
} from "../../src/lib/attendance-override-validation.server";

const TODAY = "2026-09-22";

test("F26: assertValidOverrideDate rejects a malformed date", () => {
  assert.throws(
    () => assertValidOverrideDate("22-09-2026", TODAY),
    /Invalid date/,
  );
  assert.throws(
    () => assertValidOverrideDate("not-a-date", TODAY),
    /Invalid date/,
  );
});

test("F26: assertValidOverrideDate rejects a calendar-invalid date (e.g. 30 Feb)", () => {
  assert.throws(
    () => assertValidOverrideDate("2026-02-30", TODAY),
    /Invalid date/,
  );
});

test("F26: assertValidOverrideDate rejects a future date", () => {
  assert.throws(
    () => assertValidOverrideDate("2026-09-23", TODAY),
    /future date/,
  );
});

test("F26: assertValidOverrideDate accepts today and past dates", () => {
  assert.doesNotThrow(() => assertValidOverrideDate(TODAY, TODAY));
  assert.doesNotThrow(() => assertValidOverrideDate("2026-01-01", TODAY));
});

test("F26: assertUsableOverrideCode rejects an unknown or archived code", () => {
  assert.throws(
    () => assertUsableOverrideCode(null),
    /Unknown attendance code/,
  );
  assert.throws(
    () =>
      assertUsableOverrideCode({ id: "1", short_code: "X", archived: true }),
    /archived/,
  );
  assert.doesNotThrow(() =>
    assertUsableOverrideCode({ id: "1", short_code: "P", archived: false }),
  );
});

test("F45: assertEmployeeEditableOnDate rejects a date before join", () => {
  assert.throws(
    () =>
      assertEmployeeEditableOnDate(
        { id: "e1", join_date: "2026-06-01", exit_date: null },
        "2026-05-01",
      ),
    /before the employee's join date/,
  );
});

test("F45: assertEmployeeEditableOnDate rejects a date after the last working day", () => {
  assert.throws(
    () =>
      assertEmployeeEditableOnDate(
        {
          id: "e1",
          join_date: "2020-01-01",
          exit_date: null,
          last_working_day: "2026-09-10",
        },
        "2026-09-15",
      ),
    /after the employee's last working day/,
  );
});

test("F45: assertEmployeeEditableOnDate rejects any date for a settled and archived employee", () => {
  assert.throws(
    () =>
      assertEmployeeEditableOnDate(
        {
          id: "e1",
          join_date: "2020-01-01",
          exit_date: null,
          offboarding_status: "settled_and_archived",
        },
        "2020-06-01",
      ),
    /completed Full & Final settlement/,
  );
});

test("F45: assertEmployeeEditableOnDate allows a date within the employment window", () => {
  assert.doesNotThrow(() =>
    assertEmployeeEditableOnDate(
      { id: "e1", join_date: "2020-01-01", exit_date: null },
      "2026-09-15",
    ),
  );
});

test("F26: assertNotSelfEditingPastDay blocks an approver editing their own past day", () => {
  assert.throws(
    () => assertNotSelfEditingPastDay("emp-1", "emp-1", "2026-09-10", TODAY),
    /cannot override your own past attendance/,
  );
});

test("F26: assertNotSelfEditingPastDay allows editing someone else's past day", () => {
  assert.doesNotThrow(() =>
    assertNotSelfEditingPastDay("emp-1", "emp-2", "2026-09-10", TODAY),
  );
});

test("F26: assertNotSelfEditingPastDay allows editing your own *today* (not a past day)", () => {
  assert.doesNotThrow(() =>
    assertNotSelfEditingPastDay("emp-1", "emp-1", TODAY, TODAY),
  );
});
