import test from "node:test";
import assert from "node:assert/strict";

/**
 * Mirror of the year-end leave balance rollover computation specified in ADR 0010:
 * At year end (December 31 -> January 1), unused leave is carried forward
 * up to the configured max_cl_carry_forward cap (default 3 days).
 */
function rolloverLeaveBalance({
  currentBalance,
  maxCarryForward = 3,
  annualGrant = 1,
}) {
  const carriedForward = Math.min(Math.max(0, currentBalance), maxCarryForward);
  const newBalance = carriedForward + annualGrant;
  const expired = Math.max(0, currentBalance - carriedForward);
  return {
    carriedForward,
    newBalance,
    expired,
  };
}

test("Leave balance below cap carries forward in full", () => {
  const res = rolloverLeaveBalance({
    currentBalance: 2,
    maxCarryForward: 3,
    annualGrant: 1, // Jan 1 grant
  });
  assert.equal(res.carriedForward, 2);
  assert.equal(res.expired, 0);
  assert.equal(res.newBalance, 3);
});

test("Leave balance exceeding cap expires the excess", () => {
  const res = rolloverLeaveBalance({
    currentBalance: 7,
    maxCarryForward: 3,
    annualGrant: 1,
  });
  assert.equal(res.carriedForward, 3);
  assert.equal(res.expired, 4);
  assert.equal(res.newBalance, 4);
});

test("Zero leave balance carries forward zero without errors", () => {
  const res = rolloverLeaveBalance({
    currentBalance: 0,
    maxCarryForward: 3,
    annualGrant: 1,
  });
  assert.equal(res.carriedForward, 0);
  assert.equal(res.expired, 0);
  assert.equal(res.newBalance, 1);
});
