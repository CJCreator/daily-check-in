import test from "node:test";
import assert from "node:assert/strict";

import {
  currentMonthKey,
  isValidMonthKey,
  monthKey,
  monthLabel,
  previousMonthKey,
  sanitizeMonthParam,
  shiftMonth,
} from "../../src/lib/month";
import { checkSelfPunchEligibility } from "../../src/lib/punch-bounds";

test("F65: previousMonthKey is exactly one month before the current one", () => {
  const now = monthKey(new Date());
  assert.equal(previousMonthKey(), shiftMonth(now, -1));
});

test("F65: previousMonthKey rolls back across a year boundary", () => {
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
});

test("FE-08: isValidMonthKey accepts only real YYYY-MM months", () => {
  assert.equal(isValidMonthKey("2026-01"), true);
  assert.equal(isValidMonthKey("2026-12"), true);
  assert.equal(isValidMonthKey("2026-13"), false);
  assert.equal(isValidMonthKey("2026-00"), false);
  assert.equal(isValidMonthKey("abc"), false);
  assert.equal(isValidMonthKey("2026-7"), false);
  assert.equal(isValidMonthKey("2026-07-01"), false);
  assert.equal(isValidMonthKey(""), false);
  assert.equal(isValidMonthKey(undefined), false);
  assert.equal(isValidMonthKey(202607), false);
});

test("FE-08: sanitizeMonthParam keeps valid keys and drops everything else", () => {
  assert.equal(sanitizeMonthParam("2026-08"), "2026-08");
  assert.equal(sanitizeMonthParam("abc"), undefined);
  assert.equal(sanitizeMonthParam("2026-13"), undefined);
  assert.equal(sanitizeMonthParam(["2026-08"]), undefined);
  assert.equal(sanitizeMonthParam(undefined), undefined);
});

test("FE-08: a malformed month never reaches date formatting as Invalid Date", () => {
  // Before the fix, monthLabel("abc") threw a RangeError from date-fns format.
  assert.doesNotThrow(() => monthLabel(currentMonthKey()));
  assert.equal(
    sanitizeMonthParam("abc") ?? currentMonthKey(),
    currentMonthKey(),
  );
});

test("FE-46: self-punch eligibility keeps the existing check order and messages", () => {
  const base = {
    date: "2026-11-09",
    today: "2026-11-09",
    lastWorkingDay: null,
    isSettled: false,
    existingEntry: null,
    code: { self_punchable: true, requires_approval: false },
  };

  assert.deepEqual(checkSelfPunchEligibility(base), { allowed: true });

  const settled = checkSelfPunchEligibility({ ...base, isSettled: true });
  assert.equal(settled.allowed, false);
  assert.match(
    settled.allowed ? "" : settled.message,
    /Full & Final settlement/,
  );

  const afterLwd = checkSelfPunchEligibility({
    ...base,
    lastWorkingDay: "2026-11-01",
  });
  assert.equal(afterLwd.allowed, false);
  assert.equal(
    afterLwd.allowed ? "" : afterLwd.message,
    "Cannot mark attendance after your Last Working Day (2026-11-01).",
  );

  const notToday = checkSelfPunchEligibility({ ...base, date: "2026-11-08" });
  assert.equal(notToday.allowed, false);
  assert.match(notToday.allowed ? "" : notToday.message, /only mark today/);

  const leaveAttached = checkSelfPunchEligibility({
    ...base,
    existingEntry: { leave_request_id: "lr-1", approval_state: "approved" },
  });
  assert.equal(leaveAttached.allowed, false);
  assert.match(leaveAttached.allowed ? "" : leaveAttached.message, /withdraw/);

  const awaiting = checkSelfPunchEligibility({
    ...base,
    existingEntry: { leave_request_id: null, approval_state: "applied" },
  });
  assert.equal(awaiting.allowed, false);
  assert.match(awaiting.allowed ? "" : awaiting.message, /awaiting approval/);

  const notSelfPunchable = checkSelfPunchEligibility({
    ...base,
    code: { self_punchable: false, requires_approval: false },
  });
  assert.equal(notSelfPunchable.allowed, false);
  assert.match(
    notSelfPunchable.allowed ? "" : notSelfPunchable.message,
    /manager or HR/,
  );

  const needsApproval = checkSelfPunchEligibility({
    ...base,
    code: { self_punchable: true, requires_approval: true },
  });
  assert.equal(needsApproval.allowed, false);
});
