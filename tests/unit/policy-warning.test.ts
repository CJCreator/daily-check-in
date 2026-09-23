import test from "node:test";
import assert from "node:assert/strict";

import {
  countMonthlyCodeRequests,
  policyWarningAdvisory,
  computeLeaveThresholdWarning,
} from "../../src/lib/approval";

test("F59: countMonthlyCodeRequests counts approved+pending requests for the same code/month only", () => {
  const requests = [
    {
      employee_id: "e1",
      code_id: "wfh",
      date: "2026-09-02",
      status: "approved",
    },
    {
      employee_id: "e1",
      code_id: "wfh",
      date: "2026-09-10",
      status: "pending",
    },
    // different code — not counted
    {
      employee_id: "e1",
      code_id: "cl",
      date: "2026-09-15",
      status: "approved",
    },
    // different employee — not counted
    {
      employee_id: "e2",
      code_id: "wfh",
      date: "2026-09-16",
      status: "approved",
    },
    // different month — not counted
    {
      employee_id: "e1",
      code_id: "wfh",
      date: "2026-08-30",
      status: "approved",
    },
    // rejected — not counted
    {
      employee_id: "e1",
      code_id: "wfh",
      date: "2026-09-20",
      status: "rejected",
    },
  ];

  assert.equal(countMonthlyCodeRequests(requests, "e1", "wfh", "2026-09"), 2);
});

test("F59: policyWarningAdvisory is advisory-only — null below/at threshold, a message once it's exceeded", () => {
  assert.equal(
    policyWarningAdvisory({ codeLabel: "WFH", monthlyCount: 2, threshold: 2 }),
    null,
  );
  assert.equal(
    policyWarningAdvisory({ codeLabel: "WFH", monthlyCount: 1, threshold: 2 }),
    null,
  );
  assert.equal(
    policyWarningAdvisory({ codeLabel: "WFH", monthlyCount: 3, threshold: 2 }),
    "3rd WFH day this month (limit 2)",
  );
  // No threshold configured -> never advises
  assert.equal(
    policyWarningAdvisory({
      codeLabel: "WFH",
      monthlyCount: 10,
      threshold: null,
    }),
    null,
  );
  assert.equal(
    policyWarningAdvisory({ codeLabel: "WFH", monthlyCount: 10, threshold: 0 }),
    null,
  );
});

test("F59: computeLeaveThresholdWarning ordinal suffixes", () => {
  assert.equal(
    computeLeaveThresholdWarning({ threshold: 2, currentCount: 11 }),
    "11th day this month (limit 2)",
  );
  assert.equal(
    computeLeaveThresholdWarning({ threshold: 2, currentCount: 21 }),
    "21st day this month (limit 2)",
  );
  assert.equal(
    computeLeaveThresholdWarning({ threshold: 5, currentCount: 5 }),
    null,
  );
});
