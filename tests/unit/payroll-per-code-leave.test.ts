import test from "node:test";
import assert from "node:assert/strict";

import {
  computePayslip,
  DEFAULT_RULE,
  type RuleParams,
} from "../../src/lib/payroll";

// WP 4.6, bug L1: each leave code is checked against its own balance, not the CL pool.
const rule: RuleParams = { ...DEFAULT_RULE, cl_monthly_allowance: 2 };
const treatments = {
  CL: { treatment: "leave_deduction" as const },
  SL: { treatment: "leave_deduction" as const },
  AL: { treatment: "leave_deduction" as const },
};

function run(extra: Partial<Parameters<typeof computePayslip>[0]>) {
  return computePayslip({
    approvedCodes: [
      ...Array(22).fill("P"),
      ...Array(4).fill("CL"),
      ...Array(4).fill("SL"),
    ],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
    codeTreatmentMap: treatments,
    ...extra,
  });
}

test("L1: SL usage is not charged against a zero CL balance when SL has its own balance", () => {
  const res = run({
    approvedCodes: [...Array(26).fill("P"), ...Array(4).fill("SL")],
    leaveAvailableByCode: { CL: 0, SL: 5 },
  });
  assert.equal(res.loss_of_pay_days, 0, "SL within its own balance is not LOP");
});

test("L1: each code is charged only for days beyond its own balance", () => {
  const res = run({
    leaveAvailableByCode: { CL: 2, SL: 1 },
  });
  // CL: 4 used, 2 available -> 2 excess. SL: 4 used, 1 available -> 3 excess.
  assert.equal(res.loss_of_pay_days, 5);
});

test("L1: a leave code with no balance row falls back to the monthly allowance", () => {
  const res = run({
    approvedCodes: [...Array(26).fill("P"), ...Array(4).fill("SL")],
    leaveAvailableByCode: {},
  });
  // SL: 4 used against the rule's monthly allowance of 2 -> 2 excess.
  assert.equal(res.loss_of_pay_days, 2);
});

test("L1: without per-code balances the single pool is unchanged", () => {
  const res = run({ availableLeaveBalance: 3 });
  // CL + SL = 8 used against a pool of 3 -> 5 excess.
  assert.equal(res.loss_of_pay_days, 5);
});
