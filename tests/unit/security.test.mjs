import test from "node:test";
import assert from "node:assert/strict";

import {
  validatePasswordComplexity,
  logPiiAccess,
  getRecentPiiAccessLogs,
  HR_ADMIN_IDLE_TIMEOUT_MS,
  MANAGER_IDLE_TIMEOUT_MS,
} from "../../src/lib/security.ts";

test("Password complexity validation enforces 8+ chars, upper, lower, digit, and special char", () => {
  // Too short
  assert.equal(validatePasswordComplexity("Aa1!").valid, false);

  // Missing uppercase
  assert.equal(validatePasswordComplexity("password123!").valid, false);

  // Missing lowercase
  assert.equal(validatePasswordComplexity("PASSWORD123!").valid, false);

  // Missing digit
  assert.equal(validatePasswordComplexity("Password!@#").valid, false);

  // Missing special char
  assert.equal(validatePasswordComplexity("Password123").valid, false);

  // Valid password
  const result = validatePasswordComplexity("Str0ng!Pass");
  assert.equal(result.valid, true);
  assert.equal(result.error, undefined);
});

test("Session timeouts follow NFR-3.2 role specifications", () => {
  // HR Admin: 30 minutes (1,800,000 ms)
  assert.equal(HR_ADMIN_IDLE_TIMEOUT_MS, 30 * 60 * 1000);

  // Manager and Team Lead: 60 minutes (3,600,000 ms)
  assert.equal(MANAGER_IDLE_TIMEOUT_MS, 60 * 60 * 1000);
});

test("Sensitive statutory PII access logging records actor, target, fields, and timestamp (NFR-4.1)", () => {
  const log = logPiiAccess({
    actorUserId: "user-hr-123",
    targetEmployeeId: "emp-456",
    fieldsAccessed: ["pan", "uan", "esi_number"],
    accessReason: "Monthly statutory compliance audit",
  });

  assert.equal(log.actorUserId, "user-hr-123");
  assert.equal(log.targetEmployeeId, "emp-456");
  assert.deepEqual(log.fieldsAccessed, ["pan", "uan", "esi_number"]);
  assert.ok(log.timestamp);

  const recents = getRecentPiiAccessLogs(10);
  assert.ok(
    recents.some((r) => r.actorUserId === "user-hr-123" && r.targetEmployeeId === "emp-456"),
  );
});
