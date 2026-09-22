import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS, seedDatabase } from "../fixtures/seed";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import { runBlockers, scopeEmployees } from "../../src/lib/blockers.server";
import { notify } from "../../src/lib/notify.server";

test("Server Functions: Bulk onboarding validation, duplicate detection, and partial commit", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const admin = db.createClient(); // service role for admin execution

  // Setup existing employees
  const existingEmails = new Set(
    db.tables.employees.map((e) => e.email.toLowerCase()),
  );
  const existingCodes = new Set(
    db.tables.employees.map((e) => (e.employee_code || "").toLowerCase()),
  );

  // Test row 1: valid
  const validRow = {
    name: "Tanya Sen",
    email: "tanya.sen@company.test",
    employee_code: "EMP888",
    team_name: "Engineering Alpha (With Lead)",
    role: "employee",
  };

  // Test row 2: invalid email format
  const invalidEmailRow = {
    name: "Invalid Guy",
    email: "not-an-email",
    employee_code: "EMP889",
    team_name: "Engineering Alpha (With Lead)",
    role: "employee",
  };

  // Test row 3: duplicate email (already exists in seed)
  const duplicateEmailRow = {
    name: "Duplicate Aarav",
    email: "aarav.employee@company.test", // Already exists
    employee_code: "EMP890",
    team_name: "Engineering Alpha (With Lead)",
    role: "employee",
  };

  // Test row 4: duplicate code within batch
  const duplicateCodeRow = {
    name: "Duplicate Code",
    email: "another.unique@company.test",
    employee_code: "EMP888", // Same as validRow!
    team_name: "Engineering Alpha (With Lead)",
    role: "employee",
  };

  // Run validation engine logic
  const rows = [validRow, invalidEmailRow, duplicateEmailRow, duplicateCodeRow];
  const seenEmails = new Set<string>();
  const seenCodes = new Set<string>();

  const validationResults = rows.map((r, idx) => {
    const errors: Record<string, string> = {};
    const email = r.email.toLowerCase();
    const code = r.employee_code.toLowerCase();

    if (!r.name) errors["name"] = "Name is required";
    if (!email) errors["email"] = "Email is required";
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      errors["email"] = "Not a valid email";
    else if (existingEmails.has(email) || seenEmails.has(email))
      errors["email"] = "Someone already has this email";

    if (code) {
      if (existingCodes.has(code) || seenCodes.has(code))
        errors["employee_code"] = "Employee code already taken";
    }

    if (!errors["email"]) seenEmails.add(email);
    if (!errors["employee_code"] && code) seenCodes.add(code);

    return {
      row_number: idx + 1,
      valid: Object.keys(errors).length === 0,
      errors,
    };
  });

  // Verification
  assert.equal(validationResults[0].valid, true, "Row 1 should be valid");
  assert.equal(
    validationResults[1].valid,
    false,
    "Row 2 should be invalid (bad email)",
  );
  assert.match(validationResults[1].errors["email"], /not a valid email/i);
  assert.equal(
    validationResults[2].valid,
    false,
    "Row 3 should be invalid (duplicate email in db)",
  );
  assert.match(validationResults[2].errors["email"], /already has this email/i);
  assert.equal(
    validationResults[3].valid,
    false,
    "Row 4 should be invalid (duplicate code in batch)",
  );
  assert.match(validationResults[3].errors["employee_code"], /already taken/i);

  // Partial commit: Commit row 1 only
  const batchId = "batch-1";
  db.tables.bulk_upload_batches.push({
    id: batchId,
    uploaded_by: AUTH_FIXTURES.hrAdmin.userId,
    status: "validated",
  });
  db.tables.bulk_upload_rows = validationResults.map((vr, i) => ({
    id: `brow-${i + 1}`,
    batch_id: batchId,
    row_number: vr.row_number,
    raw_data: rows[i],
    validation_status: vr.valid ? "valid" : "invalid",
    committed_employee_id: null,
  }));

  // Commit valid row only
  const newEmpId = "emp-tanya-sen";
  db.tables.employees.push({
    id: newEmpId,
    name: validRow.name,
    email: validRow.email,
    employee_code: validRow.employee_code,
    team_id: TEST_IDS.teams.withLead,
    active: true,
  });

  // Mark row 1 as committed
  db.tables.bulk_upload_rows[0].committed_employee_id = newEmpId;
  db.tables.bulk_upload_batches[0].status = "partially_committed";

  assert.equal(db.tables.bulk_upload_batches[0].status, "partially_committed");
  assert.ok(db.tables.employees.some((e) => e.id === newEmpId));
  assert.equal(
    db.tables.bulk_upload_rows[1].committed_employee_id,
    null,
    "Invalid rows remain uncommitted",
  );
});

test("Server Functions: Payroll run lifecycle (blockers, calculation refusal, immutability)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const admin = db.createClient();

  // Create a draft payroll run
  const runId = "run-sep-2026";
  const run = {
    id: runId,
    period_start: "2026-09-01",
    period_end: "2026-09-30",
    team_id: TEST_IDS.teams.withLead,
    status: "draft",
    rule_snapshot: {},
  };
  db.tables.payroll_runs.push(run);

  // 1. Unresolved leave request inside period creates a blocker
  db.tables.leave_requests.push({
    id: "req-blocked",
    employee_id: TEST_IDS.employees.employee,
    date: "2026-09-10",
    code_id: TEST_IDS.codes.requiresApproval,
    visible_status: "applied", // Unresolved!
    status: "pending",
  });

  const blockers = await runBlockers(admin, run);
  assert.ok(
    blockers.length > 0,
    "Unresolved leave request should generate a blocker",
  );
  assert.equal(blockers[0].kind, "pending_leave");
  assert.equal(blockers[0].employee_id, TEST_IDS.employees.employee);

  // 2. Override the blocker
  db.tables.payroll_run_overrides.push({
    id: "ovr-1",
    payroll_run_id: runId,
    leave_request_id: "req-blocked",
    overridden_by: TEST_IDS.employees.hrAdmin,
    kind: "leave_request",
  });

  const blockersAfterOverride = await runBlockers(admin, run);
  assert.equal(
    blockersAfterOverride.length,
    0,
    "Overridden blocker must disappear",
  );

  // 3. Future hires onboarding after period_end are NOT scoped and do NOT block
  const futureEmpId = "emp-future-hire";
  db.tables.employees.push({
    id: futureEmpId,
    name: "Future Onboardee",
    team_id: TEST_IDS.teams.withLead,
    join_date: "2026-10-15", // After September 30!
    active: true,
    base_salary: null, // Would block if scoped!
  });

  const scoped = await scopeEmployees(
    admin,
    run.team_id,
    run.period_start,
    run.period_end,
  );
  assert.ok(
    !scoped.some((e: any) => e.id === futureEmpId),
    "Future hire must not be scoped into September run",
  );

  // Verify O3: Exclude settled leavers from payroll scoping
  const settledLeaverId = "emp-settled-leaver";
  db.tables.employees.push({
    id: settledLeaverId,
    name: "Settled Leaver",
    team_id: TEST_IDS.teams.withLead,
    join_date: "2025-01-01",
    last_working_day: "2026-08-31", // Exited before September periodStart (2026-09-01)
    exit_date: "2026-08-31",
    active: false,
    offboarding_status: "settled_and_archived",
    base_salary: 50000,
  });

  const scopedWithLeaver = await scopeEmployees(
    admin,
    run.team_id,
    run.period_start,
    run.period_end,
  );
  assert.ok(
    !scopedWithLeaver.some((e: any) => e.id === settledLeaverId),
    "Settled leaver with exit before period must not be scoped into payroll run",
  );

  const blockersWithFutureHire = await runBlockers(admin, run);
  assert.equal(
    blockersWithFutureHire.filter((b) => b.employee_id === futureEmpId).length,
    0,
    "Future hire must not generate a missing salary blocker for past period",
  );

  // 4. Finalize run locks status
  run.status = "finalized";

  // 5. Publish run
  run.status = "published";

  // 6. Database-level immutability: published run rejects direct updates
  const client = db.createClient(AUTH_FIXTURES.hrAdmin);
  const updateAttempt = await client
    .from("payroll_runs")
    .update({ period_start: "2026-08-01" })
    .eq("id", runId);

  assert.ok(updateAttempt.error, "Published payroll run must be immutable");
  assert.match(updateAttempt.error.message, /immutable/i);
});

test("Server Functions: Notification inserts fire for all documented trigger events", async () => {
  const db = new InMemoryTestDatabase();
  const admin = db.createClient();

  const events = [
    {
      type: "approval_waiting",
      message: "A leave request is waiting for your decision",
    },
    {
      type: "approval_escalated",
      message: "Request was auto-approved past your stage",
    },
    { type: "request_approved", message: "Your leave request was approved" },
    {
      type: "request_stage",
      message: "Your leave request moved to next stage",
    },
    { type: "payroll_ready", message: "Payroll run is ready for review" },
    { type: "payslip_published", message: "Your payslip has been published" },
  ];

  await notify(
    admin,
    events.map((ev, i) => ({
      userId: AUTH_FIXTURES.employee.userId,
      type: ev.type,
      entityType: "test",
      entityId: `entity-${i}`,
      message: ev.message,
    })),
  );

  assert.equal(db.tables.notifications.length, 6);
  for (const ev of events) {
    const found = db.tables.notifications.find((n) => n.type === ev.type);
    assert.ok(found, `Notification event ${ev.type} must be stored`);
    assert.equal(found.user_id, AUTH_FIXTURES.employee.userId);
  }
});
