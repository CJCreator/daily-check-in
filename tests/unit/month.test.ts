import test from "node:test";
import assert from "node:assert/strict";

import { monthKey, previousMonthKey, shiftMonth } from "../../src/lib/month";

test("F65: previousMonthKey is exactly one month before the current one", () => {
  const now = monthKey(new Date());
  assert.equal(previousMonthKey(), shiftMonth(now, -1));
});

test("F65: previousMonthKey rolls back across a year boundary", () => {
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
});
