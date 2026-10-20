import test from "node:test";
import assert from "node:assert/strict";

import {
  assertPayrollRunAction,
  assertPayrollRunCalculated,
  computeInputFingerprint,
  type PayrollRunLike,
} from "../../src/lib/payroll-run";

const draft: PayrollRunLike = {
  status: "draft",
  calculated_at: null,
};

const calculated: PayrollRunLike = {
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

test("Payroll Run: a draft can be calculated and edited, but not finalized before calculation", () => {
  assert.doesNotThrow(() => assertPayrollRunAction(draft, "calculate"));
  assert.doesNotThrow(() => assertPayrollRunAction(draft, "set_deduction"));
  assert.doesNotThrow(() => assertPayrollRunAction(draft, "finalize"));
  assert.throws(
    () => assertPayrollRunCalculated(draft),
    /Calculate the run before finalizing it/,
  );
  assert.throws(
    () => assertPayrollRunAction(draft, "publish"),
    /Finalize the run before publishing it/,
  );
});

test("Payroll Run: a calculated draft can be finalized or recalculated", () => {
  assert.doesNotThrow(() => assertPayrollRunAction(calculated, "finalize"));
  assert.doesNotThrow(() => assertPayrollRunCalculated(calculated));
  assert.doesNotThrow(() => assertPayrollRunAction(calculated, "calculate"));
});

test("Payroll Run: only a finalized run can be published, and only once", () => {
  assert.doesNotThrow(() => assertPayrollRunAction(finalized, "publish"));
  assert.throws(
    () => assertPayrollRunAction(published, "publish"),
    /Finalize the run before publishing it/,
  );
  assert.throws(
    () => assertPayrollRunAction(published, "calculate"),
    /Only a draft run can be recalculated/,
  );
});

test("Payroll Run: the input fingerprint ignores row order and notices code/leave-rule edits", async () => {
  const entries = [
    {
      employee_id: "e1",
      date: "2026-03-01",
      code_id: "c1",
      approval_state: "approved",
      updated_at: "2026-03-01T00:00:00.000Z",
    },
    {
      employee_id: "e2",
      date: "2026-03-01",
      code_id: "c2",
      approval_state: "approved",
      updated_at: "2026-03-01T00:00:00.000Z",
    },
  ];
  const employees = [{ id: "e1", base_salary: 1000, team_id: "t1" }];
  const holidays = ["2026-03-08", "2026-03-03"];
  const codes = [
    { id: "c1", payroll_treatment: "paid_working", day_weight: 1 },
  ];
  const rules = [
    {
      code_id: "c1",
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 3,
    },
  ];

  const first = await computeInputFingerprint(
    entries,
    employees,
    holidays,
    codes,
    rules,
  );
  const reordered = await computeInputFingerprint(
    [...entries].reverse(),
    employees,
    [...holidays].reverse(),
    codes,
    rules,
  );
  const editedCode = await computeInputFingerprint(
    entries,
    employees,
    holidays,
    [{ ...codes[0]!, payroll_treatment: "unpaid_loss_of_pay" }],
    rules,
  );
  const editedRule = await computeInputFingerprint(
    entries,
    employees,
    holidays,
    codes,
    [{ ...rules[0]!, annual_quota: 15 }],
  );

  assert.equal(first, reordered);
  assert.notEqual(first, editedCode);
  assert.notEqual(first, editedRule);
});
