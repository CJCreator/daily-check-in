import test from "node:test";
import assert from "node:assert/strict";

import {
  validatePasswordComplexity,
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

test("F5: sensitive statutory PII access is logged durably via recordAuditLog (NFR-4.1), not an in-memory buffer", async () => {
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
    actorUserId: "user-hr-123",
    action: "read_statutory_identifiers",
    entityType: "employee",
    metadata: { fields: ["pan", "uan", "esi_number"], count: 1 },
  });

  assert.equal(insertedRows.length, 1);
  assert.equal(insertedRows[0].actor_user_id, "user-hr-123");
  assert.equal(insertedRows[0].action, "read_statutory_identifiers");
  assert.deepEqual(insertedRows[0].metadata.fields, [
    "pan",
    "uan",
    "esi_number",
  ]);
});

test("Redirect URL sanitization rejects open redirect and phishing destinations", () => {
  // 1. Valid set-password path succeeds (host header stands in for APP_URL,
  // which real callers should supply — see the F4 tests above for the
  // APP_URL-configured path and the fail-closed production behaviour).
  const valid = sanitizeRedirectUrl(
    "https://company.lovable.app/set-password",
    "company.lovable.app",
  );
  assert.equal(valid, "https://company.lovable.app/set-password");

  // 2. Non-auth arbitrary destination is rejected
  assert.throws(
    () =>
      sanitizeRedirectUrl(
        "https://company.lovable.app/dashboard",
        "company.lovable.app",
      ),
    /designated authentication path/i,
  );

  // 3. Javascript protocol is rejected
  assert.throws(
    () => sanitizeRedirectUrl("javascript:alert(1)", "company.lovable.app"),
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

  // 5. No APP_URL and no host header at all is refused outright — this used
  // to silently pass any URL through unchecked.
  assert.throws(
    () => sanitizeRedirectUrl("https://company.lovable.app/set-password"),
    /cannot validate redirect url/i,
  );
});

test("F4: an evil origin is rejected even when APP_URL is configured (the throw used to be swallowed by its own catch)", () => {
  const prevAppUrl = process.env.APP_URL;
  process.env.APP_URL = "https://company.lovable.app";
  try {
    assert.throws(
      () => sanitizeRedirectUrl("https://evil.example.net/set-password"),
      /domain does not match/i,
    );
    // Matching origin still passes.
    const ok = sanitizeRedirectUrl("https://company.lovable.app/set-password");
    assert.equal(ok, "https://company.lovable.app/set-password");
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test("F4: production mode fails closed without APP_URL, instead of trusting any host header", () => {
  const prevAppUrl = process.env.APP_URL;
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.APP_URL;
  process.env.NODE_ENV = "production";
  try {
    assert.throws(
      () =>
        sanitizeRedirectUrl(
          "https://evil.example.net/set-password",
          "company.lovable.app",
        ),
      /APP_URL must be configured/i,
    );
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test("F4: a literal 'Host: localhost' header no longer bypasses the host check outside production", () => {
  const prevAppUrl = process.env.APP_URL;
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.APP_URL;
  process.env.NODE_ENV = "development";
  try {
    assert.throws(
      () =>
        sanitizeRedirectUrl(
          "https://evil.example.net/set-password",
          "localhost",
        ),
      /host does not match/i,
    );
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test("F5: a failed audit insert is surfaced (logged) instead of silently vanishing, and can be made critical", async () => {
  const originalError = console.error;
  const loggedMessages = [];
  console.error = (...args) => loggedMessages.push(args.join(" "));
  try {
    const failingDb = {
      from: () => ({
        insert: async () => ({ error: { message: "permission denied" } }),
      }),
    };

    // Non-critical: logs, does not throw.
    await recordAuditLog(failingDb, {
      actorUserId: "u1",
      action: "test_action",
      entityType: "employee",
    });
    assert.ok(
      loggedMessages.some((m) => m.includes("permission denied")),
      "expected the failed insert's error to be logged",
    );

    // Critical: the caller must see the failure.
    await assert.rejects(
      () =>
        recordAuditLog(
          failingDb,
          { actorUserId: "u1", action: "test_action", entityType: "employee" },
          { critical: true },
        ),
      /Could not record audit log/,
    );
  } finally {
    console.error = originalError;
  }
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
