import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase } from "../fixtures/seed";
import * as flowFns from "../../src/lib/chain-flow.server";
import {
  decide,
  decideBatch,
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
function seedSkipLevelScenario(
  db: InMemoryTestDatabase,
  options: {
    accrued: number;
    payrollStatus?: "draft" | "finalized" | "published" | null;
  },
) {
  db.tables.employees.push({
    id: "emp-target",
    name: "Target Employee",
    team_id: null,
    reporting_manager_id: null,
    skip_level_manager_id: actor.employeeId,
  });
  db.tables.attendance_codes.push({ id: "code-cl", short_code: "CL" });
  db.tables.leave_rules.push({
    code_id: "code-cl",
    team_id: null,
    requires_balance_check: true,
    monthly_allowance: 1,
    max_carry_forward: 0,
  });
  db.tables.leave_balances.push({
    id: "lb-target-cl",
    employee_id: "emp-target",
    code_id: "code-cl",
    year: 2026,
    carried_forward_days: 0,
    accrued_days: options.accrued,
    used_days: 0,
  });
  db.tables.leave_requests.push({
    id: "req-override-1",
    employee_id: "emp-target",
    date: "2026-03-10",
    code_id: "code-cl",
    status: "pending",
    chain_id: null,
    current_stage: null,
    request_kind: "leave",
  });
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

test("Leave Approval (SRV-12): override refuses to approve when the approval would take the balance below zero", async () => {
  const db = new InMemoryTestDatabase();
  seedSkipLevelScenario(db, { accrued: 0, payrollStatus: null });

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
  const balance = db.tables.leave_balances.find((b) => b.id === "lb-target-cl");
  assert.equal(balance?.used_days, 0);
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
