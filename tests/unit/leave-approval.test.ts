import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase } from "../fixtures/seed";
import * as flowFns from "../../src/lib/chain-flow.server";
import {
  decide,
  decideBatch,
  LOP_CONVERTED_SHORT_CODES,
  override,
  withdraw,
} from "../../src/lib/leave-approval.server";

const actor = { employeeId: "emp-mgr-003", roles: ["manager" as const] };

test("Leave Approval: decisions reject an empty rejection reason before touching the database", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  await assert.rejects(
    () =>
      decide(
        db.createClient(),
        flowFns,
        { requestId: "missing", action: "reject", comment: "  " },
        actor,
      ),
    { message: /reason is required/i },
  );
});

test("Leave Approval: a batch reports each failed request without aborting the others", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  const result = await decideBatch(
    db.createClient(),
    flowFns,
    ["missing-a", "missing-b"],
    "approve",
    null,
    actor,
  );

  assert.equal(result.total, 2);
  assert.deepEqual(result.succeeded, []);
  assert.deepEqual(
    result.failed.map((failure) => failure.id),
    ["missing-a", "missing-b"],
  );
  assert.match(result.failed[0]!.reason, /not found/i);
});

/**
 * Skip-level override (SRV-12). The override path writes the status and the
 * balance itself, so it must apply the same payroll-lock and balance rules
 * that decide() and cancellation apply.
 */
type SeedCode = { id: string; short_code: string; payroll_treatment: string };

const CL_CODE: SeedCode = {
  id: "code-cl",
  short_code: "CL",
  payroll_treatment: "leave_deduction",
};
const SL_CODE: SeedCode = {
  id: "code-sl",
  short_code: "SL",
  payroll_treatment: "leave_deduction",
};
const HCL_CODE: SeedCode = {
  id: "code-hcl",
  short_code: "HCL",
  payroll_treatment: "leave_deduction",
};

function seedSkipLevelScenario(
  db: InMemoryTestDatabase,
  options: {
    accrued: number;
    payrollStatus?: "draft" | "finalized" | "published" | null;
    code?: SeedCode;
    /** Whether the code has a leave_rules row. Defaults to true. */
    withRule?: boolean;
    /** Extra pending requests for the same employee and code (ids req-override-2, ...). */
    extraRequests?: number;
  },
) {
  const code = options.code ?? CL_CODE;
  db.tables.employees.push({
    id: "emp-target",
    name: "Target Employee",
    team_id: null,
    reporting_manager_id: null,
    skip_level_manager_id: actor.employeeId,
  });
  db.tables.attendance_codes.push({ ...code });
  if (options.withRule !== false) {
    db.tables.leave_rules.push({
      code_id: code.id,
      team_id: null,
      requires_balance_check: true,
      monthly_allowance: 1,
      max_carry_forward: 0,
    });
  }
  db.tables.leave_balances.push({
    id: `lb-target-${code.short_code.toLowerCase()}`,
    employee_id: "emp-target",
    code_id: code.id,
    year: 2026,
    carried_forward_days: 0,
    accrued_days: options.accrued,
    used_days: 0,
  });
  db.tables.leave_requests.push({
    id: "req-override-1",
    employee_id: "emp-target",
    date: "2026-03-10",
    code_id: code.id,
    status: "pending",
    chain_id: null,
    current_stage: null,
    request_kind: "leave",
  });
  for (let i = 0; i < (options.extraRequests ?? 0); i++) {
    db.tables.leave_requests.push({
      id: `req-override-${i + 2}`,
      employee_id: "emp-target",
      date: `2026-03-${String(11 + i).padStart(2, "0")}`,
      code_id: code.id,
      status: "pending",
      chain_id: null,
      current_stage: null,
      request_kind: "leave",
    });
  }
  if (options.payrollStatus) {
    db.tables.payroll_runs.push({
      id: "run-march",
      period_start: "2026-03-01",
      period_end: "2026-03-31",
      status: options.payrollStatus,
    });
  }
}

const noopFlowFns = {
  loadStages: async () => [],
  callTransition: async () => ({
    visible_status: "approved",
    status: "approved",
  }),
  notifyAfterTransition: async () => {},
  syncRequest: async () => {},
};

test("Leave Approval (SRV-12): override refuses to approve a request dated in a finalized payroll month", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 5, payrollStatus: "finalized" });

  await assert.rejects(
    () =>
      override(
        db.createClient(),
        noopFlowFns,
        { requestId: "req-override-1", action: "approve", comment: null },
        actor,
      ),
    { message: /payroll for 2026-03-10 is finalized/i },
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "pending");
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-cl");
  assert.equal(balance?.used_days, 0);
});

test("Leave Approval (SRV-12): override refuses to approve a request dated in a published payroll month", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 5, payrollStatus: "published" });

  await assert.rejects(
    () =>
      override(
        db.createClient(),
        noopFlowFns,
        { requestId: "req-override-1", action: "approve", comment: null },
        actor,
      ),
    { message: /is finalized/i },
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "pending");
});

test("Leave Approval (SRV-12): override still approves when payroll is open and the balance covers the leave", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 5, payrollStatus: null });

  await override(
    db.createClient(),
    noopFlowFns,
    { requestId: "req-override-1", action: "approve", comment: null },
    actor,
  );

  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-cl");
  assert.equal(balance?.used_days, 1);
});

// The refusal uses SL, not CL: CL overdraw converts to loss of pay (D8) and is no longer refused.
test("Leave Approval (SRV-12): override refuses to approve when the approval would take the balance below zero", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 0, payrollStatus: null, code: SL_CODE });

  await assert.rejects(
    () =>
      override(
        db.createClient(),
        noopFlowFns,
        { requestId: "req-override-1", action: "approve", comment: null },
        actor,
      ),
    { message: /insufficient leave balance/i },
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "pending");
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-sl");
  assert.equal(balance?.used_days, 0);
  assert.equal(db.tables.leave_request_events.length, 0);
});

test("Leave Approval (D8): a casual-leave overdraw is approved and converted to loss of pay, not refused", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 0, payrollStatus: null, code: CL_CODE });

  await override(
    db.createClient(),
    noopFlowFns,
    { requestId: "req-override-1", action: "approve", comment: null },
    actor,
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "approved");
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-cl");
  assert.equal(balance?.used_days, 1);
});

test("Leave Approval (D8): the loss-of-pay exclusion list is exactly CL, so SL and PL stay refused", () => {
  assert.deepEqual([...LOP_CONVERTED_SHORT_CODES], ["CL"]);
});

test("Leave Approval (SRV-12): approval is refused for a leave deduction code with no leave rule, and nothing is written", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, {
    accrued: 5,
    payrollStatus: null,
    code: HCL_CODE,
    withRule: false,
  });

  await assert.rejects(
    () =>
      override(
        db.createClient(),
        noopFlowFns,
        { requestId: "req-override-1", action: "approve", comment: null },
        actor,
      ),
    { message: /no leave rule is set for HCL/i },
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "pending");
  assert.equal(db.tables.leave_balances.length, 1);
  const balance = db.tables.leave_balances[0];
  assert.equal(balance?.used_days, 0);
  assert.equal(db.tables.leave_request_events.length, 0);
});

test("Leave Approval (SRV-12): a rejection of a leave with no leave rule is still allowed", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, {
    accrued: 5,
    payrollStatus: null,
    code: HCL_CODE,
    withRule: false,
  });

  await override(
    db.createClient(),
    noopFlowFns,
    { requestId: "req-override-1", action: "reject", comment: "Not needed" },
    actor,
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "rejected");
});

test("Leave Approval (SRV-12): a rejection in a finalized payroll month is still allowed and moves no balance", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 5, payrollStatus: "finalized" });

  await override(
    db.createClient(),
    noopFlowFns,
    { requestId: "req-override-1", action: "reject", comment: "Not needed" },
    actor,
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "rejected");
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-cl");
  assert.equal(balance?.used_days, 0);
});

test("Leave Approval (SRV-12): an approval in a draft payroll month still succeeds", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 5, payrollStatus: "draft" });

  await override(
    db.createClient(),
    noopFlowFns,
    { requestId: "req-override-1", action: "approve", comment: null },
    actor,
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "approved");
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-cl");
  assert.equal(balance?.used_days, 1);
});

test("Leave Approval (SRV-12): an approval that leaves the balance exactly at zero succeeds", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 1, payrollStatus: null, code: SL_CODE });

  await override(
    db.createClient(),
    noopFlowFns,
    { requestId: "req-override-1", action: "approve", comment: null },
    actor,
  );

  const request = db.tables.leave_requests.find(
    (r) => r.id === "req-override-1",
  );
  assert.equal(request?.status, "approved");
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-sl");
  assert.equal(balance?.used_days, 1);
});

test("Leave Approval (SRV-12/NEW-REM-012-1): two overrides on two requests cannot both spend the last day of a balance", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, {
    accrued: 1,
    payrollStatus: null,
    code: SL_CODE,
    extraRequests: 1,
  });

  const results = await Promise.allSettled([
    override(
      db.createClient(),
      noopFlowFns,
      { requestId: "req-override-1", action: "approve", comment: null },
      actor,
    ),
    override(
      db.createClient(),
      noopFlowFns,
      { requestId: "req-override-2", action: "approve", comment: null },
      actor,
    ),
  ]);

  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const refused = results.find((r) => r.status === "rejected");
  assert.match(
    (refused as PromiseRejectedResult).reason.message,
    /insufficient leave balance/i,
  );
  const approved = db.tables.leave_requests.filter(
    (r) => r.status === "approved",
  );
  assert.equal(approved.length, 1);
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-sl");
  assert.equal(balance?.used_days, 1);
});

test("Leave Approval: override rejects an unknown request through the same module", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  await assert.rejects(
    () =>
      override(
        db.createClient(),
        flowFns,
        { requestId: "missing", action: "approve", comment: null },
        actor,
      ),
    { message: /not found/i },
  );
});

test("Leave Approval: withdrawal is part of the same module and rejects an unknown request", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  await assert.rejects(
    () =>
      withdraw(
        db.createClient(),
        flowFns,
        { requestId: "missing" },
        { employeeId: actor.employeeId },
      ),
    { message: /not found/i },
  );
});
