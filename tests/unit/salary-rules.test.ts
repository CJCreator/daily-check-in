import test from "node:test";
import assert from "node:assert/strict";

import {
  validateSalaryRulePayload,
  type SalaryRuleWritePayload,
} from "../../src/lib/salary-rules.functions";

// F41: server-side range validation must cover every field the UI can
// write, not just the four the old browser-side check covered.

test("F41: validateSalaryRulePayload accepts a fully valid payload", () => {
  const payload: SalaryRuleWritePayload = {
    standard_days_per_period: 30,
    cl_monthly_allowance: 1.5,
    late_arrivals_per_lop: 4,
    basic_percentage: 50,
    pt_amount: 200,
    pt_threshold_gross: 15000,
    max_cl_carry_forward: 3,
    pf_rate_percentage: 12,
    pf_wage_ceiling: 15000,
    esi_rate_percentage: 0.75,
    esi_wage_ceiling: 21000,
    week_off_pattern: "five_day",
  };
  assert.doesNotThrow(() => validateSalaryRulePayload(payload));
});

test("F41: standard days must be within 1-31", () => {
  assert.throws(() =>
    validateSalaryRulePayload({ standard_days_per_period: 0 }),
  );
  assert.throws(() =>
    validateSalaryRulePayload({ standard_days_per_period: 32 }),
  );
  assert.doesNotThrow(() =>
    validateSalaryRulePayload({ standard_days_per_period: 31 }),
  );
  assert.doesNotThrow(() =>
    validateSalaryRulePayload({ standard_days_per_period: 1 }),
  );
});

test("F41: rates must be within 0-100", () => {
  for (const field of [
    "basic_percentage",
    "pf_rate_percentage",
    "esi_rate_percentage",
  ] as const) {
    assert.throws(
      () => validateSalaryRulePayload({ [field]: -1 }),
      `${field} must reject negative`,
    );
    assert.throws(
      () => validateSalaryRulePayload({ [field]: 101 }),
      `${field} must reject over 100`,
    );
    assert.doesNotThrow(() => validateSalaryRulePayload({ [field]: 0 }));
    assert.doesNotThrow(() => validateSalaryRulePayload({ [field]: 100 }));
  }
});

test("F41: amounts must be non-negative", () => {
  for (const field of [
    "cl_monthly_allowance",
    "pt_amount",
    "pt_threshold_gross",
    "max_cl_carry_forward",
    "pf_wage_ceiling",
    "esi_wage_ceiling",
  ] as const) {
    assert.throws(() => validateSalaryRulePayload({ [field]: -1 }));
    assert.doesNotThrow(() => validateSalaryRulePayload({ [field]: 0 }));
  }
});

test("F41: late arrivals per LOP day must be at least 1", () => {
  assert.throws(() => validateSalaryRulePayload({ late_arrivals_per_lop: 0 }));
  assert.doesNotThrow(() =>
    validateSalaryRulePayload({ late_arrivals_per_lop: 1 }),
  );
});

test("F41: an unrecognized week-off pattern is refused", () => {
  assert.throws(() =>
    validateSalaryRulePayload({ week_off_pattern: "four_day" }),
  );
});

// D12: custom week-off days must be saveable — validated, not silently
// dropped.
test("F41/D12: a Custom week-off pattern requires at least one weekday", () => {
  assert.throws(
    () =>
      validateSalaryRulePayload({
        week_off_pattern: "custom",
        custom_week_off_days: [],
      }),
    /at least one weekday/,
  );
  assert.throws(() =>
    validateSalaryRulePayload({
      week_off_pattern: "custom",
      custom_week_off_days: null,
    }),
  );
  assert.doesNotThrow(() =>
    validateSalaryRulePayload({
      week_off_pattern: "custom",
      custom_week_off_days: [0, 3, 6],
    }),
  );
});

test("F41/D12: custom week-off day values must be valid weekdays (0-6)", () => {
  assert.throws(() =>
    validateSalaryRulePayload({
      week_off_pattern: "custom",
      custom_week_off_days: [7],
    }),
  );
  assert.throws(() =>
    validateSalaryRulePayload({
      week_off_pattern: "custom",
      custom_week_off_days: [-1],
    }),
  );
  assert.throws(() =>
    validateSalaryRulePayload({
      week_off_pattern: "custom",
      custom_week_off_days: [1.5],
    }),
  );
});
