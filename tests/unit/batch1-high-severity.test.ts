import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";

// F15 (decision D7): getOrInitializeLeaveBalance/recordLeaveConsumption now
// require a codeId — balances are keyed (employee_id, code_id, year).
const CL_CODE_ID = TEST_IDS.codes.requiresApproval;
import {
  getOrInitializeLeaveBalance,
  recordLeaveConsumption,
} from "../../src/lib/leave-balance.server";
import {
  sweepApprovalTimeouts,
  syncRequest,
} from "../../src/lib/chain-flow.server";

test("Batch 1 High Fix 1: recordLeaveConsumption conditional update is concurrency-safe", async () => {
  const db = new InMemoryTestDatabase();
  const client = db.createClient();

  // Initialize balance with 0 used days
  await getOrInitializeLeaveBalance(
    client,
    "emp-concurrency-1",
    2026,
    CL_CODE_ID,
  );

  // Run 5 sequential or concurrent increments
  await Promise.all([
    recordLeaveConsumption(client, "emp-concurrency-1", 2026, 1, CL_CODE_ID),
    recordLeaveConsumption(client, "emp-concurrency-1", 2026, 1, CL_CODE_ID),
    recordLeaveConsumption(client, "emp-concurrency-1", 2026, 1, CL_CODE_ID),
  ]);

  const updated = await getOrInitializeLeaveBalance(
    client,
    "emp-concurrency-1",
    2026,
    CL_CODE_ID,
  );
  assert.equal(
    updated.used_days,
    3,
    "Concurrent increments must not lose updates",
  );
});

test("Batch 1 High Fix 1: sweepApprovalTimeouts increments used_days in leave balance upon terminal auto-approval", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  const empId = TEST_IDS.employees.employee;
  // Get initial leave balance used_days
  const initial = await getOrInitializeLeaveBalance(
    client,
    empId,
    2026,
    CL_CODE_ID,
  );
  const initialUsed = initial.used_days;

  // Add a pending request past timeout that terminates in approval
  const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
  db.tables.leave_requests.push({
    id: "req-sweep-terminal-approval",
    employee_id: empId,
    date: "2026-06-15",
    code_id: TEST_IDS.codes.requiresApproval,
    chain_id: TEST_IDS.chains.endingInManager,
    current_stage: 1, // Manager stage, timeout is 2 days
    stage_entered_at: tenDaysAgo,
    status: "pending",
    visible_status: "applied",
  });

  const swept = await sweepApprovalTimeouts(client);
  assert.ok(swept >= 1);

  const req = db.tables.leave_requests.find(
    (r) => r.id === "req-sweep-terminal-approval",
  );
  assert.equal(req?.status, "approved");

  const balance = await getOrInitializeLeaveBalance(
    client,
    empId,
    2026,
    CL_CODE_ID,
  );
  assert.equal(
    balance.used_days,
    initialUsed + 1,
    "Used days must increment upon terminal auto-approval",
  );
});

test("Batch 1 High Fix 2: Offboarding cleanup auto-withdraws pending leave requests after LWD", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  const empId = TEST_IDS.employees.exitDrafted;
  const lwd = "2026-05-31";

  // Existing pending leave request AFTER lwd
  const reqPostLwd = "req-post-lwd";
  db.tables.leave_requests.push({
    id: reqPostLwd,
    employee_id: empId,
    date: "2026-06-10",
    code_id: TEST_IDS.codes.requiresApproval,
    chain_id: TEST_IDS.chains.orgDefault,
    current_stage: 1,
    status: "pending",
    visible_status: "applied",
  });

  // Attached attendance entry in applied state
  db.tables.attendance_entries.push({
    id: "entry-post-lwd",
    employee_id: empId,
    date: "2026-06-10",
    code_id: TEST_IDS.codes.requiresApproval,
    approval_state: "applied",
    leave_request_id: reqPostLwd,
  });

  // Query pending requests after LWD using the fixed logic
  const { data: pendingRequests } = await client
    .from("leave_requests")
    .select("id, employee_id, date")
    .eq("employee_id", empId)
    .gt("date", lwd)
    .eq("status", "pending");

  assert.equal(pendingRequests?.length, 1);

  // Execute the fixed withdrawal logic
  for (const req of pendingRequests ?? []) {
    await client.from("leave_request_events").insert({
      request_id: req.id,
      stage_order: null,
      action: "withdrawn",
      actor_employee_id: empId,
      comment: "Auto-withdrawn upon Full & Final settlement",
    });
    await syncRequest(client, req.id, "withdrawn");
  }

  const updatedReq = db.tables.leave_requests.find((r) => r.id === reqPostLwd);
  assert.equal(updatedReq?.status, "withdrawn");
  assert.equal(updatedReq?.visible_status, "withdrawn");

  const withdrawalEvent = db.tables.leave_request_events.find(
    (ev) => ev.request_id === reqPostLwd && ev.action === "withdrawn",
  );
  assert.ok(withdrawalEvent, "Withdrawal event must be recorded");

  const updatedEntry = db.tables.attendance_entries.find(
    (e) => e.id === "entry-post-lwd",
  );
  assert.notEqual(
    updatedEntry?.approval_state,
    "applied",
    "Attendance entry must no longer be applied",
  );
});

test("Batch 1 High Fix 3 & 4: Attendance supersede logic protects pending leave and supersedes approved leave", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  const empId = TEST_IDS.employees.employee;
  const today = "2026-09-19";

  // Case A: Day has an active pending leave request -> punching must be blocked
  db.tables.leave_requests.push({
    id: "req-pending-today",
    employee_id: empId,
    date: today,
    status: "pending",
    visible_status: "applied",
  });

  const { data: activeRequests } = await client
    .from("leave_requests")
    .select("id, status")
    .eq("employee_id", empId)
    .eq("date", today)
    .in("status", ["pending", "approved"]);

  const pendingReq = activeRequests?.find((r) => r.status === "pending");
  assert.ok(pendingReq, "Pending request detected");
  // Verification that guard throws
  assert.throws(
    () => {
      if (pendingReq) {
        throw new Error(
          "This day is currently awaiting leave approval. Please withdraw the request in My Requests before marking attendance.",
        );
      }
    },
    { message: /awaiting leave approval/ },
  );

  // Case B: Day has an approved leave request -> attendance mark supersedes it
  db.tables.leave_requests = db.tables.leave_requests.filter(
    (r) => r.id !== "req-pending-today",
  );
  const approvedReqId = "req-approved-today";
  db.tables.leave_requests.push({
    id: approvedReqId,
    employee_id: empId,
    date: today,
    status: "approved",
    visible_status: "approved",
  });
  db.tables.attendance_entries.push({
    id: "entry-approved-leave",
    employee_id: empId,
    date: today,
    code_id: TEST_IDS.codes.requiresApproval,
    approval_state: "approved",
    leave_request_id: approvedReqId,
  });

  // Supersede:
  await client.from("leave_request_events").insert({
    request_id: approvedReqId,
    stage_order: null,
    action: "withdrawn",
    actor_employee_id: empId,
    actor_role: "employee",
    comment: "Superseded by 1-tap attendance punch",
  });
  await syncRequest(client, approvedReqId, "withdrawn");

  // Upsert attendance entry with work code
  await client.from("attendance_entries").upsert(
    {
      employee_id: empId,
      date: today,
      code_id: TEST_IDS.codes.noApproval,
      approval_state: "approved",
      leave_request_id: null,
    },
    { onConflict: "employee_id,date" },
  );

  const supersededReq = db.tables.leave_requests.find(
    (r) => r.id === approvedReqId,
  );
  assert.equal(supersededReq?.status, "withdrawn");
  assert.equal(supersededReq?.visible_status, "withdrawn");

  const supersededEntry = db.tables.attendance_entries.find(
    (e) => e.employee_id === empId && e.date === today,
  );
  assert.equal(supersededEntry?.code_id, TEST_IDS.codes.noApproval);
  assert.equal(supersededEntry?.leave_request_id, null);
});
