import test from "node:test";
import assert from "node:assert/strict";

import { computePayslip as compute, isWeekOff, toParams } from "@/lib/payroll";

/** The real calculation, under the short names these tests read. */
function computePayslip(input) {
  const slip = compute({ ...input, rule: toParams(input.rule) });
  return {
    basicWage: slip.basic_wage,
    autoPf: slip.deduction_pf,
    autoEsi: slip.deduction_esi,
  };
}

test("Sparse rule inheritance: team row inherits active org default values for null fields", () => {
  const orgRule = {
    standard_days_per_period: 26,
    cl_monthly_allowance: 2.0,
    late_arrivals_per_lop: 3,
    basic_percentage: 40,
    pt_amount: 250,
    pt_threshold_gross: 20000,
    max_cl_carry_forward: 5,
    week_off_pattern: "six_day",
    pf_rate_percentage: 12.0,
    pf_wage_ceiling: 15000,
    esi_rate_percentage: 0.75,
    esi_wage_ceiling: 21000,
  };

  const teamRowWithOverrides = {
    team_id: "team-sales",
    standard_days_per_period: null, // Should inherit 26 from org
    cl_monthly_allowance: 1.0, // Explicit override
    late_arrivals_per_lop: null, // Should inherit 3 from org
    basic_percentage: null, // Should inherit 40 from org
    pt_amount: null, // Should inherit 250 from org
    pt_threshold_gross: null,
    max_cl_carry_forward: null,
    week_off_pattern: "five_day", // Explicit override
  };

  const resolved = toParams(teamRowWithOverrides, orgRule);

  assert.equal(resolved.standard_days_per_period, 26);
  assert.equal(resolved.cl_monthly_allowance, 1.0);
  assert.equal(resolved.late_arrivals_per_lop, 3);
  assert.equal(resolved.basic_percentage, 40);
  assert.equal(resolved.pt_amount, 250);
  assert.equal(resolved.week_off_pattern, "five_day");
});

test("Week-off pattern: 5-day week identifies Saturday and Sunday as week-offs", () => {
  // 2026-09-01 is Tuesday, 2026-09-05 is Saturday, 2026-09-06 is Sunday
  assert.equal(isWeekOff("2026-09-01", "five_day"), false);
  assert.equal(isWeekOff("2026-09-04", "five_day"), false); // Friday
  assert.equal(isWeekOff("2026-09-05", "five_day"), true); // Saturday
  assert.equal(isWeekOff("2026-09-06", "five_day"), true); // Sunday
});

test("Week-off pattern: 6-day week treats Saturday as a normal working day and Sunday as week-off", () => {
  assert.equal(isWeekOff("2026-09-05", "six_day"), false); // Saturday is working
  assert.equal(isWeekOff("2026-09-06", "six_day"), true); // Sunday is week-off
});

test("Week-off pattern: alternate_saturday treats 2nd and 4th Saturdays as week-offs", () => {
  // September 2026:
  // Sept 5 = 1st Saturday -> Working
  // Sept 12 = 2nd Saturday -> Week-Off
  // Sept 19 = 3rd Saturday -> Working
  // Sept 26 = 4th Saturday -> Week-Off
  assert.equal(
    isWeekOff("2026-09-05", "alternate_saturday"),
    false,
    "1st Sat should be working",
  );
  assert.equal(
    isWeekOff("2026-09-12", "alternate_saturday"),
    true,
    "2nd Sat should be week-off",
  );
  assert.equal(
    isWeekOff("2026-09-19", "alternate_saturday"),
    false,
    "3rd Sat should be working",
  );
  assert.equal(
    isWeekOff("2026-09-26", "alternate_saturday"),
    true,
    "4th Sat should be week-off",
  );
  assert.equal(
    isWeekOff("2026-09-13", "alternate_saturday"),
    true,
    "Sunday should be week-off",
  );
});

test("Statutory parameterization: custom PF rate (10%) and custom wage ceiling (₹20,000)", () => {
  const customRule = {
    basic_percentage: 50,
    pf_rate_percentage: 10.0, // Custom 10% instead of standard 12%
    pf_wage_ceiling: 20000, // Custom ₹20k ceiling instead of ₹15k
  };

  // Base salary ₹50,000 -> Gross ₹50,000 -> Basic ₹25,000.
  // Capped at ₹20,000 ceiling. PF = 10% of 20,000 = ₹2,000.
  const result = computePayslip({
    rule: customRule,
    baseSalary: 50000,
    scopedDays: 30,
    approvedCodes: Array(30).fill("P"),
    isPfEligible: true,
    pfCapped: true,
  });

  assert.equal(result.basicWage, 25000);
  assert.equal(result.autoPf, 2000);
});

test("Statutory parameterization: custom ESI wage ceiling enables coverage for higher earners", () => {
  const standardRule = {
    esi_wage_ceiling: 21000,
    esi_rate_percentage: 0.75,
  };

  const expandedRule = {
    esi_wage_ceiling: 25000, // Expanded threshold
    esi_rate_percentage: 0.75,
  };

  // Employee with Gross ₹22,000:
  // Under standard ceiling (₹21,000): Ineligible -> ESI = 0
  const standardResult = computePayslip({
    rule: standardRule,
    baseSalary: 22000,
    scopedDays: 30,
    approvedCodes: Array(30).fill("P"),
    isEsiEligible: true,
  });
  assert.equal(standardResult.autoEsi, 0);

  // Under expanded ceiling (₹25,000): Eligible -> ESI = 0.75% of 22,000 = ₹165
  const expandedResult = computePayslip({
    rule: expandedRule,
    baseSalary: 22000,
    scopedDays: 30,
    approvedCodes: Array(30).fill("P"),
    isEsiEligible: true,
  });
  assert.equal(expandedResult.autoEsi, 165);
});
