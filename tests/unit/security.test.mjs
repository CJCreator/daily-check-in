import test from "node:test";
import assert from "node:assert/strict";

import {
  validatePasswordComplexity,
  logPiiAccess,
  getRecentPiiAccessLogs,
  HR_ADMIN_IDLE_TIMEOUT_MS,
  MANAGER_IDLE_TIMEOUT_MS,
  sanitizeRedirectUrl,
  recordAuditLog,
  safeCompareTokens,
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
    recents.some(
      (r) =>
        r.actorUserId === "user-hr-123" && r.targetEmployeeId === "emp-456",
    ),
  );
});

test("Redirect URL sanitization rejects open redirect and phishing destinations", () => {
  // 1. Valid set-password path succeeds
  const valid = sanitizeRedirectUrl("https://company.lovable.app/set-password");
  assert.equal(valid, "https://company.lovable.app/set-password");

  // 2. Non-auth arbitrary destination is rejected
  assert.throws(
    () => sanitizeRedirectUrl("https://company.lovable.app/dashboard"),
    /designated authentication path/i,
  );

  // 3. Javascript protocol is rejected
  assert.throws(
    () => sanitizeRedirectUrl("javascript:alert(1)"),
    /must use http or https/i,
  );

  // 4. Host header mismatch rejects external phishing domain
  assert.throws(
    () =>
      sanitizeRedirectUrl(
        "https://evil-phishing.test/set-password",
        "company.lovable.app",
      ),
    /host does not match application host/i,
  );
});

test("Audit log persistence records audit action with metadata to database table", async () => {
  const insertedRows = [];
  const mockDb = {
    from: (tableName) => {
      assert.equal(tableName, "audit_logs");
      return {
        insert: async (payload) => {
          insertedRows.push(payload);
          return { error: null };
        },
      };
    },
  };

  await recordAuditLog(mockDb, {
    actorUserId: "usr-admin-789",
    action: "payroll_override",
    entityType: "payroll_run",
    entityId: "run-2026-09",
    metadata: { reason: "Manual blocker bypass for approved exception" },
    ipAddress: "192.168.1.50",
    userAgent: "Mozilla/5.0",
  });

  assert.equal(insertedRows.length, 1);
  assert.equal(insertedRows[0].actor_user_id, "usr-admin-789");
  assert.equal(insertedRows[0].action, "payroll_override");
  assert.equal(insertedRows[0].entity_type, "payroll_run");
  assert.equal(insertedRows[0].entity_id, "run-2026-09");
  assert.equal(
    insertedRows[0].metadata.reason,
    "Manual blocker bypass for approved exception",
  );
  assert.equal(insertedRows[0].ip_address, "192.168.1.50");
});

test("safeCompareTokens verifies matching tokens and rejects mismatches safely", async () => {
  const secret = "lovable_super_secret_cron_token_123456";

  // Exact match
  assert.equal(await safeCompareTokens(secret, secret), true);

  // Different token
  assert.equal(await safeCompareTokens("wrong_token", secret), false);

  // Substring or prefix
  assert.equal(await safeCompareTokens(secret.slice(0, 10), secret), false);

  // Missing / empty inputs
  assert.equal(await safeCompareTokens(null, secret), false);
  assert.equal(await safeCompareTokens(secret, undefined), false);
  assert.equal(await safeCompareTokens("", ""), false);
});
