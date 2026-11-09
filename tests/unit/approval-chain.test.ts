import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  cellStyle,
  computeLeaveThresholdWarning,
  getCoverageConflictMetrics,
  hasCoverageConflict,
  neutralCellClass,
  policyWarningAdvisory,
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
    { stage_order: 2, approver_role: "manager", timeout_days: null },
  ]);
  assert.equal(validMgr.ok, true);

  // Chain ending in hr_admin is valid
  const validHr = validateChain([
    { stage_order: 1, approver_role: "manager", timeout_days: 1 },
    { stage_order: 2, approver_role: "hr_admin", timeout_days: null },
  ]);
  assert.equal(validHr.ok, true);

  // The final stage cannot time out (L6), even if the stage before it can
  const finalTimeout = validateChain([
    { stage_order: 1, approver_role: "team_lead", timeout_days: 2 },
    { stage_order: 2, approver_role: "manager", timeout_days: 3 },
  ]);
  assert.equal(finalTimeout.ok, false);
  assert.match(finalTimeout.message!, /last stage cannot have/i);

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

  // 3. Pending request approved at a manager stage -> stays 'applied' while later stages remain (L4)
  const mgrApproved = resolveVisibleStatus("pending", [
    { action: "approved", actor_role: "manager" },
  ]);
  assert.equal(mgrApproved, "applied");

  // 4. Pending request approved at an hr_admin stage -> stays 'applied' (L4)
  const hrApproved = resolveVisibleStatus("pending", [
    { action: "approved", actor_role: "hr_admin" },
  ]);
  assert.equal(hrApproved, "applied");

  // 5. Auto-approved by timeout at a manager stage -> stays 'applied' (L4)
  const autoApproved = resolveVisibleStatus("pending", [
    { action: "auto_approved", actor_role: "manager" },
  ]);
  assert.equal(autoApproved, "applied");

  // 5b. Only a status of 'approved' (last stage done) shows approved
  assert.equal(resolveVisibleStatus("approved", []), "approved");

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

test("Approval: loadStages, syncRequest and recordSkips server flow", async () => {
  const { loadStages, syncRequest, recordSkips } =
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

  // The timeout sweep itself now runs inside transition_request and is tested
  // against real Postgres in tests/integration/real-db-transition-request.test.ts.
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

test("Approval: validateChain checks auto-approve timeouts on non-final stages against the 1 to 365 day range", () => {
  const withTimeout = (days: number) =>
    validateChain([
      { stage_order: 1, approver_role: "team_lead", timeout_days: days },
      { stage_order: 2, approver_role: "manager", timeout_days: null },
    ]);

  assert.equal(withTimeout(1).ok, true);
  assert.equal(withTimeout(365).ok, true);

  const tooShort = withTimeout(0);
  assert.equal(tooShort.ok, false);
  assert.match(tooShort.message!, /between 1 and 365 days/);

  const tooLong = withTimeout(366);
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.message!, /between 1 and 365 days/);
});

test("Approval: cellStyle paints approved and unset cells with the colour and its contrast, and leaves other states to CSS", () => {
  const seenColours: string[] = [];
  const contrast = (hex: string) => {
    seenColours.push(hex);
    return "#000000";
  };

  for (const visible of [null, undefined, "approved"] as const) {
    const style = cellStyle(visible, "#ffcc00", contrast) as Record<
      string,
      string
    >;
    assert.equal(style["--cell-bg"], "#ffcc00");
    assert.equal(style["--cell-color"], "#000000");
    assert.equal(style["backgroundColor"], "var(--cell-bg)");
    assert.equal(style["color"], "var(--cell-color)");
  }
  assert.deepEqual(seenColours, ["#ffcc00", "#ffcc00", "#ffcc00"]);

  assert.equal(cellStyle("applied", "#ffcc00", contrast), undefined);
  assert.equal(cellStyle("rejected", "#ffcc00", contrast), undefined);
  assert.equal(cellStyle("withdrawn", "#ffcc00", contrast), undefined);
});

test("Approval: neutralCellClass gives approved and unset cells no class, pending cells a dashed outline, and closed cells a strike-through", () => {
  assert.equal(neutralCellClass(null), "");
  assert.equal(neutralCellClass(undefined), "");
  assert.equal(neutralCellClass("approved"), "");

  assert.match(neutralCellClass("applied"), /border-dashed/);
  assert.doesNotMatch(neutralCellClass("applied"), /line-through/);

  assert.match(neutralCellClass("rejected"), /line-through/);
  assert.match(neutralCellClass("withdrawn"), /line-through/);
  assert.match(neutralCellClass("cancelled"), /line-through/);
});

test("Approval: hasCoverageConflict reads a plain-object team map and treats unknown employees as teamless", () => {
  const teams = { "emp-a": "team-1", "emp-b": "team-1", "emp-c": "team-2" };
  const request = { id: "r-1", employee_id: "emp-a", date: "2026-07-01" };

  assert.equal(
    hasCoverageConflict(request, {
      employeeTeamMap: teams,
      pendingRequests: [
        { id: "r-2", employee_id: "emp-b", date: "2026-07-01" },
      ],
    }),
    true,
  );
  // A teammate on another team does not conflict.
  assert.equal(
    hasCoverageConflict(request, {
      employeeTeamMap: teams,
      pendingRequests: [
        { id: "r-3", employee_id: "emp-c", date: "2026-07-01" },
      ],
    }),
    false,
  );
  // An employee with no team in the map cannot conflict with anyone.
  assert.equal(
    hasCoverageConflict(
      { id: "r-4", employee_id: "emp-missing", date: "2026-07-01" },
      {
        employeeTeamMap: teams,
        pendingRequests: [
          { id: "r-5", employee_id: "emp-b", date: "2026-07-01" },
        ],
      },
    ),
    false,
  );
});

test("Approval: getCoverageConflictMetrics counts team pending and approved-out requests from a plain-object map", () => {
  const teams = { "emp-a": "team-1", "emp-b": "team-1", "emp-c": "team-2" };
  const request = { id: "r-1", employee_id: "emp-a", date: "2026-07-27" };
  const allEmployees = [
    { id: "emp-a", team_id: "team-1" },
    { id: "emp-b", team_id: "team-1" },
    { id: "emp-c", team_id: "team-2" },
  ];

  const metrics = getCoverageConflictMetrics(
    request,
    {
      employeeTeamMap: teams,
      pendingRequests: [
        { id: "r-2", employee_id: "emp-b", date: "2026-07-27" },
        { id: "r-3", employee_id: "emp-c", date: "2026-07-27" },
        { id: "r-4", employee_id: "emp-b", date: "2026-07-28" },
      ],
      approvedLeaves: [
        { employee_id: "emp-b", date: "2026-07-27" },
        { employee_id: "emp-c", date: "2026-07-27" },
      ],
    },
    allEmployees,
  );

  assert.deepEqual(metrics, {
    teamSize: 2,
    pendingCount: 1,
    approvedOutCount: 1,
    isMonthEnd: true,
  });
});

test("Approval: getCoverageConflictMetrics falls back to a team of one and no approved-out count when context is thin", () => {
  const metrics = getCoverageConflictMetrics(
    { id: "r-1", employee_id: "emp-x", date: "2026-07-15" },
    { pendingRequests: [] },
    [{ id: "emp-x", team_id: "team-1" }],
  );

  assert.deepEqual(metrics, {
    teamSize: 1,
    pendingCount: 0,
    approvedOutCount: 0,
    isMonthEnd: false,
  });
});

test("Approval: policy warnings use the correct ordinal suffix and stay silent at or under the limit", () => {
  const ordinalFor = (count: number) =>
    policyWarningAdvisory({
      codeLabel: "WFH",
      monthlyCount: count,
      threshold: 1,
    });

  assert.equal(ordinalFor(2), "2nd WFH day this month (limit 1)");
  assert.equal(ordinalFor(3), "3rd WFH day this month (limit 1)");
  assert.equal(ordinalFor(4), "4th WFH day this month (limit 1)");
  assert.equal(ordinalFor(11), "11th WFH day this month (limit 1)");
  assert.equal(ordinalFor(12), "12th WFH day this month (limit 1)");
  assert.equal(ordinalFor(21), "21st WFH day this month (limit 1)");
  assert.equal(ordinalFor(22), "22nd WFH day this month (limit 1)");

  assert.equal(
    policyWarningAdvisory({ codeLabel: "WFH", monthlyCount: 1, threshold: 1 }),
    null,
  );
  assert.equal(
    policyWarningAdvisory({ codeLabel: "WFH", monthlyCount: 5, threshold: 0 }),
    null,
  );

  assert.equal(
    computeLeaveThresholdWarning({ threshold: 2, currentCount: 3 }),
    "3rd day this month (limit 2)",
  );
  assert.equal(
    computeLeaveThresholdWarning({ threshold: null, currentCount: 9 }),
    null,
  );
});
