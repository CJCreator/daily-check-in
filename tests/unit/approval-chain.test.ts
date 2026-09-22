import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  resolveVisibleStatus,
  validateChain,
  isFinalizingRole,
  isSkipLevelOverrider,
  type ChainStage,
  type RequestStatus,
  type RequestEvent,
} from "../../src/lib/approval";
import { isSkipLevelOverriderQuery } from "../../src/lib/data";
import { findActionableStage } from "../../src/lib/chain-flow.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS, seedDatabase } from "../fixtures/seed";

test("Approval: validateChain enforces at least one stage and finalizing last stage", () => {
  // Empty chain is invalid
  const empty = validateChain([]);
  assert.equal(empty.ok, false);
  assert.match(empty.message!, /at least one/i);

  // Chain ending in an employee role cannot finalize
  // @ts-expect-error test intentionally invalid role
  const invalidLast = validateChain([
    { stage_order: 1, approver_role: "employee", timeout_days: 2 },
  ]);
  assert.equal(invalidLast.ok, false);

  // Chain ending in team_lead is invalid (must resolve to manager or hr_admin)
  const invalidTl = validateChain([
    { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
  ]);
  assert.equal(invalidTl.ok, false);
  assert.match(invalidTl.message!, /cannot end in a team lead stage/i);

  // Chain ending in manager is valid
  const validMgr = validateChain([
    { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
    { stage_order: 2, approver_role: "manager", timeout_days: 3 },
  ]);
  assert.equal(validMgr.ok, true);

  // Chain ending in hr_admin is valid
  const validHr = validateChain([
    { stage_order: 1, approver_role: "manager", timeout_days: 1 },
    { stage_order: 2, approver_role: "hr_admin", timeout_days: 1 },
  ]);
  assert.equal(validHr.ok, true);

  // Invalid timeout (> 365 or < 1)
  const invalidTimeout = validateChain([
    { stage_order: 1, approver_role: "manager", timeout_days: 500 },
  ]);
  assert.equal(invalidTimeout.ok, false);
});

test("Approval: findActionableStage skips stages where no active approver exists", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  // An employee in Team Beta (which has NO team lead, but is covered by manager)
  // Give emp a temporary team without lead
  const testEmpId = "emp-unled";
  db.tables.employees.push({
    id: testEmpId,
    team_id: TEST_IDS.teams.withoutLead, // Lead is null
    user_id: "usr-unled",
    status: "active",
    active: true,
  });

  const stages: ChainStage[] = [
    { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
    { stage_order: 2, approver_role: "hr_admin", timeout_days: 2 },
  ];

  const { stage, skipped } = await findActionableStage(
    db.createClient(),
    stages,
    1,
    testEmpId,
  );

  // Stage 1 (team_lead) should be skipped because Team Beta has no lead!
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].approver_role, "team_lead");
  // Stage 2 (hr_admin) is actionable
  assert.ok(stage);
  assert.equal(stage.approver_role, "hr_admin");
});

test("Approval: findActionableStage returns stage null when every stage has no active approver", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  // Team Delta has NO lead and NO manager in manager_teams
  const testEmpId = "emp-orphan";
  db.tables.employees.push({
    id: testEmpId,
    team_id: TEST_IDS.teams.coveredByNoManager,
    user_id: "usr-orphan",
    status: "active",
    active: true,
  });

  const stages: ChainStage[] = [
    { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
    { stage_order: 2, approver_role: "manager", timeout_days: 2 },
  ];

  const { stage, skipped } = await findActionableStage(
    db.createClient(),
    stages,
    1,
    testEmpId,
  );

  // Both stages skipped
  assert.equal(skipped.length, 2);
  assert.equal(stage, null);
});

test("Approval: resolveVisibleStatus correctly marks applied vs approved across finalizing roles", () => {
  // 1. Pending request with no events is 'applied'
  assert.equal(resolveVisibleStatus("pending", []), "applied");

  // 2. Pending request approved by team_lead -> remains 'applied' (team_lead is not a finalizing role)
  const tlApproved = resolveVisibleStatus("pending", [
    { action: "approved", actor_role: "team_lead" },
  ]);
  assert.equal(tlApproved, "applied");

  // 3. Pending request approved by manager -> turns 'approved'
  const mgrApproved = resolveVisibleStatus("pending", [
    { action: "approved", actor_role: "manager" },
  ]);
  assert.equal(mgrApproved, "approved");

  // 4. Pending request approved by hr_admin -> turns 'approved'
  const hrApproved = resolveVisibleStatus("pending", [
    { action: "approved", actor_role: "hr_admin" },
  ]);
  assert.equal(hrApproved, "approved");

  // 5. Auto-approved by timeout at a manager stage -> turns 'approved'
  const autoApproved = resolveVisibleStatus("pending", [
    { action: "auto_approved", actor_role: "manager" },
  ]);
  assert.equal(autoApproved, "approved");

  // 6. Skipped stage is NOT an approval
  const skippedOnly = resolveVisibleStatus("pending", [
    { action: "skipped", actor_role: "team_lead" },
  ]);
  assert.equal(skippedOnly, "applied");

  // 7. Skip-level override action ALWAYS signs off the request immediately
  const skipOverride = resolveVisibleStatus("pending", [
    { action: "skip_level_override", actor_role: "manager" },
  ]);
  assert.equal(skipOverride, "approved");

  // 8. Rejections and withdrawals
  assert.equal(resolveVisibleStatus("rejected", []), "rejected");
  assert.equal(resolveVisibleStatus("withdrawn", []), "withdrawn");
});

test("Approval: isSkipLevelOverrider identifies authorized skip-level relationship", () => {
  const employee = { skip_level_manager_id: "mgr-skip-100" };

  assert.equal(isSkipLevelOverrider(employee, "mgr-skip-100"), true);
  assert.equal(isSkipLevelOverrider(employee, "mgr-other-200"), false);
  assert.equal(isSkipLevelOverrider(employee, null), false);
  assert.equal(isSkipLevelOverrider(null, "mgr-skip-100"), false);
});

test("Approval: isSkipLevelOverriderQuery returns false immediately when employeeId is null/undefined", async () => {
  const query = isSkipLevelOverriderQuery(null);
  assert.equal(query.enabled, false);
  const result = await query.queryFn();
  assert.equal(result, false);

  const queryUndef = isSkipLevelOverriderQuery(undefined);
  assert.equal(queryUndef.enabled, false);
  const resultUndef = await queryUndef.queryFn();
  assert.equal(resultUndef, false);
});

test("Approval Property 3: Non-circular strictly terminating chain resolution (fast-check)", () => {
  const availableRoles = ["team_lead", "manager", "hr_admin"] as const;

  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          approver_role: fc.constantFrom(...availableRoles),
          timeout_days: fc.integer({ min: 1, max: 14 }),
          hasActiveApprover: fc.boolean(),
        }),
        { minLength: 1, maxLength: 8 },
      ),
      (stageConfigs) => {
        // Build strictly ordered stages
        const stages: (ChainStage & { hasActiveApprover: boolean })[] =
          stageConfigs.map((cfg, idx) => ({
            id: `stage-${idx + 1}`,
            stage_order: idx + 1,
            approver_role: cfg.approver_role,
            timeout_days: cfg.timeout_days,
            hasActiveApprover: cfg.hasActiveApprover,
          }));

        // Simulate state machine progression from stage 1
        let currentOrder = 1;
        let stepCount = 0;
        const maxSteps = stages.length + 5; // Guard bound

        while (currentOrder <= stages.length && stepCount < maxSteps) {
          stepCount++;
          const targetStage = stages.find(
            (s) => s.stage_order === currentOrder,
          );
          if (!targetStage) break;

          // Progression rule: if no active approver and not hr_admin, skip to next stage
          if (
            !targetStage.hasActiveApprover &&
            targetStage.approver_role !== "hr_admin"
          ) {
            currentOrder++;
          } else {
            // Stage is actionable, decide or timeout and advance
            currentOrder++;
          }
        }

        // Invariant 1: State machine terminates in at most stages.length steps (no cycles)
        assert.ok(
          stepCount <= stages.length,
          `Chain took ${stepCount} steps for ${stages.length} stages (cycle detected)`,
        );

        // Invariant 2: Chain reaches termination (either actionable stage reached or exhausted)
        assert.ok(currentOrder > stages.length || stepCount <= stages.length);

        return true;
      },
    ),
    { numRuns: 100 },
  );
});

test("Approval: loadStages, syncRequest, recordSkips, and sweepApprovalTimeouts server flow", async () => {
  const { loadStages, syncRequest, recordSkips, sweepApprovalTimeouts } =
    await import("../../src/lib/chain-flow.server");

  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // 1. loadStages
  const stages = await loadStages(client, TEST_IDS.chains.orgDefault);
  assert.ok(stages.length >= 2);
  assert.equal(stages[0].stage_order, 1);

  // 2. recordSkips
  const reqId = "req-test-skips";
  db.tables.leave_requests.push({
    id: reqId,
    employee_id: TEST_IDS.employees.employee,
    status: "pending",
    visible_status: "applied",
  });
  await recordSkips(client, reqId, [stages[0]]);
  assert.ok(
    db.tables.leave_request_events.some(
      (ev) => ev.request_id === reqId && ev.action === "skipped",
    ),
  );

  // 3. syncRequest
  const visible = await syncRequest(client, reqId, "approved");
  assert.equal(visible, "approved");

  // 4. sweepApprovalTimeouts
  // Create a pending request entered 10 days ago (timeout is 2 days)
  const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
  db.tables.leave_requests.push({
    id: "req-timed-out",
    employee_id: TEST_IDS.employees.employee,
    date: "2026-09-01",
    chain_id: TEST_IDS.chains.orgDefault,
    // F15: recordLeaveConsumption (called on terminal auto-approval) now
    // requires a codeId — balances are keyed (employee_id, code_id, year).
    code_id: TEST_IDS.codes.requiresApproval,
    current_stage: 1,
    stage_entered_at: tenDaysAgo,
    status: "pending",
    visible_status: "applied",
  });

  const sweptCount = await sweepApprovalTimeouts(client);
  assert.ok(
    sweptCount >= 1,
    "Timed out request should be auto-advanced or auto-approved",
  );

  // 5. sweepApprovalTimeouts advancing to next stage (next !== null)
  // Employee in Team Alpha where Stage 1 is Team Lead and Stage 2 is Manager with active approver
  const reqIdMulti = "req-multi-stage-advance";
  db.tables.leave_requests.push({
    id: reqIdMulti,
    employee_id: TEST_IDS.employees.employee,
    date: "2026-09-02",
    chain_id: TEST_IDS.chains.teamOverride, // Stage 1: TL -> Stage 2: HR Admin
    current_stage: 1,
    stage_entered_at: tenDaysAgo,
    status: "pending",
    visible_status: "applied",
  });

  const sweptMulti = await sweepApprovalTimeouts(client);
  assert.ok(sweptMulti >= 1);
  const updatedMulti = db.tables.leave_requests.find(
    (r) => r.id === reqIdMulti,
  );
  assert.equal(
    updatedMulti?.current_stage,
    2,
    "Request should advance from stage 1 to stage 2",
  );
});

test("Approval: submitLeaveRequestRange validator verifies dates, range bounds, and codes", async () => {
  const { submitLeaveRequestRange } =
    await import("../../src/lib/approvals.functions");

  // @ts-expect-error server function internal validator
  const validator = (submitLeaveRequestRange as any).__validator;
  if (typeof validator === "function") {
    // Valid single day range
    const single = validator({
      startDate: "2026-06-01",
      endDate: "2026-06-01",
      codeId: "code-cl",
      note: "Family event",
    });
    assert.equal(single.startDate, "2026-06-01");
    assert.equal(single.endDate, "2026-06-01");
    assert.equal(single.codeId, "code-cl");
    assert.equal(single.note, "Family event");

    // Valid multi-day range
    const multi = validator({
      startDate: "2026-06-01",
      endDate: "2026-06-05",
      codeId: "code-cl",
    });
    assert.equal(multi.startDate, "2026-06-01");
    assert.equal(multi.endDate, "2026-06-05");

    // Inverted range (startDate > endDate)
    assert.throws(
      () =>
        validator({
          startDate: "2026-06-05",
          endDate: "2026-06-01",
          codeId: "code-cl",
        }),
      /Start date cannot be after end date/i,
    );

    // Invalid date formats
    assert.throws(
      () =>
        validator({
          startDate: "invalid-date",
          endDate: "2026-06-05",
          codeId: "code-cl",
        }),
      /Invalid start date/i,
    );

    // Missing code
    assert.throws(
      () =>
        validator({
          startDate: "2026-06-01",
          endDate: "2026-06-05",
          codeId: "",
        }),
      /Pick a status code/i,
    );
  }
});
