import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";
import {
  hasCoverageConflict,
  requestsAwaiting,
  validateChain,
  type RequestEvent,
} from "../../src/lib/approval";
import { getStageSummary } from "../../src/lib/stage-view";
import {
  restoreLeaveConsumption,
  getOrInitializeLeaveBalance,
  recordLeaveConsumption,
} from "../../src/lib/leave-balance.server";
import {
  submitLeaveRequestRangeCore,
  processLeaveDecision,
  overrideLeaveRequestCore,
} from "../../src/lib/approvals.functions";
import * as flowFns from "../../src/lib/chain-flow.server";
import { stageApproverUserIds } from "../../src/lib/notify.server";
import { getApprovalChainStagesData } from "../../scripts/seed-company";

test("WP1 / F37: submitLeaveRequestRangeCore filters weekends and company holidays", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // 2026-01-24 (Sat), 2026-01-25 (Sun), 2026-01-26 (Mon - Republic Day, paid holiday)
  // Selecting 2026-01-24 to 2026-01-26 has ZERO working days
  await assert.rejects(
    async () => {
      await submitLeaveRequestRangeCore({
        startDate: "2026-01-24",
        endDate: "2026-01-26",
        codeId: TEST_IDS.codes.requiresApproval,
        note: "Weekend and holiday off",
        context: { supabase: client, userId: TEST_IDS.users.employee },
      });
    },
    {
      message: /No working days in the selected date range/i,
    },
  );

  // Selecting 2026-01-23 (Fri) to 2026-01-27 (Tue)
  // Working days should only be Fri Jan 23 and Tue Jan 27 (2 days)
  const result = await submitLeaveRequestRangeCore({
    startDate: "2026-01-23",
    endDate: "2026-01-27",
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Long weekend leave",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });

  assert.equal(result.count, 2);
  const inserted = db.tables.leave_requests.filter((r) =>
    result.requestIds.includes(r.id),
  );
  assert.deepEqual(inserted.map((r) => r.date).sort(), [
    "2026-01-23",
    "2026-01-27",
  ]);
});

test("WP1 / F97: Past-dated leave requires reason and blocks if payslip already exists", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // Past dates relative to 2026-09-21: e.g. 2026-05-11 to 2026-05-12
  // 1. Rejects without a note/reason
  await assert.rejects(
    async () => {
      await submitLeaveRequestRangeCore({
        startDate: "2026-05-11",
        endDate: "2026-05-12",
        codeId: TEST_IDS.codes.requiresApproval,
        note: "",
        context: { supabase: client, userId: TEST_IDS.users.employee },
      });
    },
    {
      message: /A reason is required when requesting leave for past dates/i,
    },
  );

  // 2. Add an approved payslip covering May 2026 for this employee
  db.tables.payslips.push({
    id: "slip-may-2026",
    employee_id: TEST_IDS.employees.employee,
    period_start: "2026-05-01",
    period_end: "2026-05-31",
    status: "approved",
  });

  await assert.rejects(
    async () => {
      await submitLeaveRequestRangeCore({
        startDate: "2026-05-11",
        endDate: "2026-05-12",
        codeId: TEST_IDS.codes.requiresApproval,
        note: "Medical emergency in May",
        context: { supabase: client, userId: TEST_IDS.users.employee },
      });
    },
    {
      message: /a payslip has already been generated for this period/i,
    },
  );

  // 3. Past-dated request for a period WITHOUT a payslip succeeds with [Past-dated] prefix
  const validPast = await submitLeaveRequestRangeCore({
    startDate: "2026-04-13",
    endDate: "2026-04-14",
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Emergency personal work",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  assert.equal(validPast.count, 2);
  const req = db.tables.leave_requests.find(
    (r) => r.id === validPast.requestIds[0],
  );
  assert.match(req!.note!, /^\[Past-dated\] Emergency personal work/);
});

test("WP1 / F43: Requester cannot approve or override their own leave request", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient() as unknown as SupabaseClient;

  // Manager creates a leave request for themselves
  const mgrEmpId = TEST_IDS.employees.manager;
  const mgrUserId = TEST_IDS.users.manager;

  db.tables.leave_requests.push({
    id: "req-mgr-self",
    employee_id: mgrEmpId,
    code_id: TEST_IDS.codes.requiresApproval,
    date: "2026-10-15",
    current_stage: 1,
    status: "pending",
    visible_status: "applied",
    chain_id: TEST_IDS.chains.orgDefault,
  });

  // 1. Manager attempts to decide/approve their own request
  await assert.rejects(
    async () => {
      await processLeaveDecision(
        client,
        flowFns,
        "req-mgr-self",
        "approve",
        null,
        { id: mgrEmpId },
        ["manager"],
      );
    },
    {
      message: /cannot approve.*own request/i,
    },
  );

  // 2. Manager attempts to override their own request
  await assert.rejects(
    async () => {
      await overrideLeaveRequestCore(
        client,
        flowFns,
        "req-mgr-self",
        "approve",
        null,
        { id: mgrEmpId },
        ["manager"],
      );
    },
    {
      message: /You cannot override your own request/i,
    },
  );

  // 3. stageApproverUserIds excludes the requester from notifications and approver lists
  const approvers = await stageApproverUserIds(
    client,
    { stage_order: 1, approver_role: "manager", timeout_days: null },
    mgrEmpId,
  );
  assert.ok(
    !approvers.includes(mgrUserId),
    "Requester's userId must be filtered out",
  );
});

test("WP1 / F44: hasCoverageConflict is team-scoped and requestsAwaiting supports step-in", () => {
  const teamAlpha = "team-alpha";
  const teamBeta = "team-beta";

  const employeeTeamMap = new Map([
    ["emp-1", teamAlpha],
    ["emp-2", teamAlpha],
    ["emp-3", teamBeta],
  ]);

  const pendingRequests = [
    { id: "req-1", employee_id: "emp-1", date: "2026-11-02" },
  ];

  const approvedLeaves = [{ employee_id: "emp-2", date: "2026-11-05" }];

  const context = { employeeTeamMap, pendingRequests, approvedLeaves };

  // 1. Same date, same team pending request -> conflict
  const conflictPending = hasCoverageConflict(
    { id: "req-new-1", employee_id: "emp-2", date: "2026-11-02" },
    context,
  );
  assert.equal(conflictPending, true);

  // 2. Same date, same team approved leave -> conflict
  const conflictApproved = hasCoverageConflict(
    { id: "req-new-2", employee_id: "emp-1", date: "2026-11-05" },
    context,
  );
  assert.equal(conflictApproved, true);

  // 3. Same date, DIFFERENT team -> NO conflict
  const noConflictDiffTeam = hasCoverageConflict(
    { id: "req-new-3", employee_id: "emp-3", date: "2026-11-02" },
    context,
  );
  assert.equal(noConflictDiffTeam, false);

  // 4. requestsAwaiting: manager stepping in on a team_lead stage
  const chains = [
    {
      id: "chain-1",
      stages: [
        {
          stage_order: 1,
          approver_role: "team_lead" as const,
          timeout_days: 2,
        },
        {
          stage_order: 2,
          approver_role: "manager" as const,
          timeout_days: null,
        },
      ],
    },
  ];

  const testRequests = [
    {
      id: "req-stepin-1",
      employee_id: "emp-1",
      status: "pending" as const,
      chain_id: "chain-1",
      current_stage: 1,
    },
  ];

  // Manager reviewing team_lead stage -> isStepIn = true
  const managerQueue = requestsAwaiting(
    testRequests,
    chains,
    ["manager"],
    "emp-mgr",
  );
  assert.equal(managerQueue.length, 1);
  assert.equal(managerQueue[0]!.isStepIn, true);

  // Team lead reviewing team_lead stage -> isStepIn = false
  const leadQueue = requestsAwaiting(
    testRequests,
    chains,
    ["team_lead"],
    "emp-lead",
  );
  assert.equal(leadQueue.length, 1);
  assert.equal(leadQueue[0]!.isStepIn, false);

  // HR Admin reviewing team_lead stage -> isStepIn = true
  const hrQueue = requestsAwaiting(
    testRequests,
    chains,
    ["hr_admin"],
    "emp-hr",
  );
  assert.equal(hrQueue.length, 1);
  assert.equal(hrQueue[0]!.isStepIn, true);
});

test("WP1 / F39: restoreLeaveConsumption restores balance and clamps to 0", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient() as unknown as SupabaseClient;

  const empId = "emp-restore-clean";
  const codeId = TEST_IDS.codes.requiresApproval;
  // Initialize balance with used_days = 2
  await getOrInitializeLeaveBalance(client, empId, 2026, codeId);
  await recordLeaveConsumption(client, empId, 2026, 2, codeId);

  const before = await getOrInitializeLeaveBalance(client, empId, 2026, codeId);
  assert.equal(before.used_days, 2);

  // Restore 1.5 days (fractional weight supported)
  await restoreLeaveConsumption(client, empId, 2026, 1.5, codeId);
  const afterPartial = await getOrInitializeLeaveBalance(
    client,
    empId,
    2026,
    codeId,
  );
  assert.equal(afterPartial.used_days, 0.5);

  // Restore 2 days (exceeds remaining used_days: 0.5 -> clamps to 0)
  await restoreLeaveConsumption(client, empId, 2026, 2, codeId);
  const afterClamp = await getOrInitializeLeaveBalance(
    client,
    empId,
    2026,
    codeId,
  );
  assert.equal(afterClamp.used_days, 0);
});

test("WP1 / F91: validateChain and seeded company approval chains have terminating stages", () => {
  // 1. validateChain checks
  const tlOnly = [
    { stage_order: 1, approver_role: "team_lead" as const, timeout_days: 2 },
  ];
  assert.equal(validateChain(tlOnly).ok, false);

  const validManager = [
    { stage_order: 1, approver_role: "team_lead" as const, timeout_days: 2 },
    { stage_order: 2, approver_role: "manager" as const, timeout_days: null },
  ];
  assert.equal(validateChain(validManager).ok, true);

  // 2. Verify all seeded stages from scripts/seed-company.ts
  const seededStages = getApprovalChainStagesData();
  const stagesByChain = new Map<string, typeof seededStages>();
  for (const s of seededStages) {
    const list = stagesByChain.get(s.chain_id) ?? [];
    list.push(s);
    stagesByChain.set(s.chain_id, list);
  }

  assert.ok(stagesByChain.size > 0, "Seeded chains must exist");
  for (const [chainId, stages] of stagesByChain.entries()) {
    const validation = validateChain(stages);
    assert.equal(
      validation.ok,
      true,
      `Chain ${chainId} must pass validateChain`,
    );

    // Verify terminating stage has timeout_days === null
    const sorted = [...stages].sort((a, b) => a.stage_order - b.stage_order);
    const last = sorted[sorted.length - 1]!;
    assert.equal(
      last.timeout_days,
      null,
      `Final stage of chain ${chainId} must have timeout_days = null`,
    );
  }
});

test("WP1 / F89 & F102: getStageSummary generates honest, accurate status labels", () => {
  const nameOf = (id: string | null | undefined) =>
    id === "emp-mgr"
      ? "Sarah Connor"
      : id === "emp-hr"
        ? "John Doe"
        : "Someone";

  // 1. Approved by HR (with nameOf: "Approved by HR (John Doe)", without: "Approved by HR")
  const hrApprovedEvents: RequestEvent[] = [
    {
      id: "ev-1",
      request_id: "req-1",
      stage_order: 2,
      action: "approved",
      actor_role: "hr_admin",
      actor_employee_id: "emp-hr",
      comment: "Signed off by HR",
      created_at: new Date().toISOString(),
    },
  ];
  const summaryHr = getStageSummary(hrApprovedEvents, "approved", { nameOf });
  assert.equal(summaryHr, "Approved by HR (John Doe)");

  const summaryHrNoName = getStageSummary(hrApprovedEvents, "approved");
  assert.equal(summaryHrNoName, "Approved by HR");

  // 2. Auto-approved by timeout
  const timeoutEvents: RequestEvent[] = [
    {
      id: "ev-2",
      request_id: "req-2",
      stage_order: 2,
      action: "auto_approved",
      actor_role: "manager",
      actor_employee_id: null,
      comment: null,
      created_at: new Date().toISOString(),
    },
  ];
  const summaryTimeout = getStageSummary(timeoutEvents, "approved", { nameOf });
  assert.equal(summaryTimeout, "Auto-approved by timeout");

  // 3. Skip-level override approval
  const overrideEvents: RequestEvent[] = [
    {
      id: "ev-3",
      request_id: "req-3",
      stage_order: 1,
      action: "skip_level_override",
      actor_role: "manager",
      actor_employee_id: "emp-mgr",
      comment: "Urgent signoff",
      created_at: new Date().toISOString(),
    },
  ];
  const summaryOverride = getStageSummary(overrideEvents, "approved", {
    nameOf,
  });
  assert.equal(summaryOverride, "Approved by skip-level manager (override)");

  // 4. Stage skipped
  const skippedEvents: RequestEvent[] = [
    {
      id: "ev-4",
      request_id: "req-4",
      stage_order: 1,
      action: "skipped",
      actor_role: "team_lead",
      actor_employee_id: null,
      comment: null,
      created_at: new Date().toISOString(),
    },
  ];
  const summarySkipped = getStageSummary(skippedEvents, "pending", { nameOf });
  assert.equal(summarySkipped, "Step 1 skipped • Waiting for step 2");

  // 5. Rejection with comment
  const rejectedEvents: RequestEvent[] = [
    {
      id: "ev-5",
      request_id: "req-5",
      stage_order: 1,
      action: "rejected",
      actor_role: "team_lead",
      actor_employee_id: "emp-lead",
      comment: "Project milestone on this date",
      created_at: new Date().toISOString(),
    },
  ];
  const summaryRejected = getStageSummary(rejectedEvents, "rejected", {
    nameOf,
  });
  assert.equal(summaryRejected, "Rejected: Project milestone on this date");
});
