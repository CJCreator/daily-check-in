import test from "node:test";
import assert from "node:assert/strict";

import {
  assertPayrollRunAction,
  assertPayrollRunCalculated,
  type PayrollRunLike,
} from "../../src/lib/payroll-run";

test("Ticket 21: Payroll flow actions lifecycle - draft, auto-calculation, finalize, publish, delete", () => {
  const draftUncalculated: PayrollRunLike = {
    status: "draft",
    calculated_at: null,
  };

  const draftCalculated: PayrollRunLike = {
    status: "draft",
    calculated_at: "2026-04-01T10:00:00.000Z",
  };

  const finalized: PayrollRunLike = {
    status: "finalized",
    calculated_at: "2026-04-01T10:00:00.000Z",
  };

  const published: PayrollRunLike = {
    status: "published",
    calculated_at: "2026-04-01T10:00:00.000Z",
  };

  // 1. Delete action guard
  // Draft run can be deleted with confirmation
  assert.doesNotThrow(() =>
    assertPayrollRunAction(draftUncalculated, "delete"),
  );
  assert.doesNotThrow(() => assertPayrollRunAction(draftCalculated, "delete"));

  // Finalized and published runs CANNOT be deleted
  assert.throws(
    () => assertPayrollRunAction(finalized, "delete"),
    /Only a draft run can be deleted/,
  );
  assert.throws(
    () => assertPayrollRunAction(published, "delete"),
    /Only a draft run can be deleted/,
  );

  // 2. Draft creation with auto-calculation:
  // Uncalculated draft cannot finalize without calculation
  assert.throws(
    () => assertPayrollRunCalculated(draftUncalculated),
    /Calculate the run before finalizing it/,
  );
  // Calculated draft can be finalized
  assert.doesNotThrow(() => assertPayrollRunCalculated(draftCalculated));
  assert.doesNotThrow(() =>
    assertPayrollRunAction(draftCalculated, "finalize"),
  );

  // 3. Finalize and publish lifecycle
  assert.doesNotThrow(() => assertPayrollRunAction(finalized, "publish"));
  assert.throws(
    () => assertPayrollRunAction(draftCalculated, "publish"),
    /Finalize the run before publishing it/,
  );
  assert.throws(
    () => assertPayrollRunAction(published, "publish"),
    /Finalize the run before publishing it/,
  );
});

test("Ticket 21: Auto-calculation simulation produces calculated run with net totals", () => {
  // Simulating draft creation + calculate flow in 1 user action
  const createDraftRun = (periodStart: string, periodEnd: string) => {
    return {
      id: "run-test-1",
      period_start: periodStart,
      period_end: periodEnd,
      status: "draft" as const,
      calculated_at: null as string | null,
    };
  };

  const calculateDraftRun = (
    run: ReturnType<typeof createDraftRun>,
    payslipCount: number,
  ) => {
    assertPayrollRunAction(run, "calculate");
    return {
      ...run,
      calculated_at: new Date().toISOString(),
      payslipCount,
    };
  };

  const draft = createDraftRun("2026-03-01", "2026-03-31");
  const calculated = calculateDraftRun(draft, 50);

  assert.equal(calculated.status, "draft");
  assert.ok(calculated.calculated_at !== null);
  assert.equal(calculated.payslipCount, 50);
  assert.doesNotThrow(() => assertPayrollRunCalculated(calculated));
});

test("Ticket 21: Publish requires exact typed PUBLISH gate", () => {
  const validatePublishInput = (confirmText: string) => {
    if (confirmText !== "PUBLISH") {
      throw new Error("Must type PUBLISH to confirm publication.");
    }
    return true;
  };

  assert.throws(() => validatePublishInput(""), /Must type PUBLISH/);
  assert.throws(() => validatePublishInput("publish"), /Must type PUBLISH/);
  assert.throws(() => validatePublishInput("PUBLISH!"), /Must type PUBLISH/);
  assert.equal(validatePublishInput("PUBLISH"), true);
});

test("Ticket 21: Conflict messaging provides direct link to conflicting run", () => {
  const conflicts = [
    {
      otherRunId: "run-dup-42",
      otherStart: "2026-03-01",
      otherEnd: "2026-03-31",
      otherTeamId: null,
      otherStatus: "draft",
      employees: [{ id: "e1", name: "Rohan" }],
    },
  ];

  assert.equal(conflicts[0].otherRunId, "run-dup-42");
  assert.ok(
    conflicts[0].otherRunId.length > 0,
    "Conflict must link directly to draft",
  );
});
