import test from "node:test";
import assert from "node:assert/strict";

// Mirroring the exact functions from src/lib/payroll.ts
const DEFAULT_RULE = {
  standard_days_per_period: 30,
  cl_monthly_allowance: 1.5,
  late_arrivals_per_lop: 4,
  basic_percentage: 50,
  pt_amount: 200,
  pt_threshold_gross: 15000,
  max_cl_carry_forward: 0,
  week_off_pattern: "five_day",
  pf_rate_percentage: 12.0,
  pf_wage_ceiling: 15000,
  esi_rate_percentage: 0.75,
  esi_wage_ceiling: 21000,
};

function toParams(row, fallback = DEFAULT_RULE) {
  if (!row) return { ...fallback };
  return {
    standard_days_per_period:
      row.standard_days_per_period !== null &&
      row.standard_days_per_period !== undefined
        ? Number(row.standard_days_per_period)
        : fallback.standard_days_per_period,
    cl_monthly_allowance:
      row.cl_monthly_allowance !== null &&
      row.cl_monthly_allowance !== undefined
        ? Number(row.cl_monthly_allowance)
        : fallback.cl_monthly_allowance,
    late_arrivals_per_lop:
      row.late_arrivals_per_lop !== null &&
      row.late_arrivals_per_lop !== undefined
        ? Number(row.late_arrivals_per_lop)
        : fallback.late_arrivals_per_lop,
    basic_percentage:
      row.basic_percentage !== null && row.basic_percentage !== undefined
        ? Number(row.basic_percentage)
        : fallback.basic_percentage,
    pt_amount:
      row.pt_amount !== null && row.pt_amount !== undefined
        ? Number(row.pt_amount)
        : fallback.pt_amount,
    pt_threshold_gross:
      row.pt_threshold_gross !== null && row.pt_threshold_gross !== undefined
        ? Number(row.pt_threshold_gross)
        : fallback.pt_threshold_gross,
    max_cl_carry_forward:
      row.max_cl_carry_forward !== null &&
      row.max_cl_carry_forward !== undefined
        ? Number(row.max_cl_carry_forward)
        : fallback.max_cl_carry_forward,
    week_off_pattern:
      row.week_off_pattern ?? fallback.week_off_pattern ?? "five_day",
    pf_rate_percentage:
      row.pf_rate_percentage !== null && row.pf_rate_percentage !== undefined
        ? Number(row.pf_rate_percentage)
        : (fallback.pf_rate_percentage ?? 12.0),
    pf_wage_ceiling:
      row.pf_wage_ceiling !== null && row.pf_wage_ceiling !== undefined
        ? Number(row.pf_wage_ceiling)
        : (fallback.pf_wage_ceiling ?? 15000),
    esi_rate_percentage:
      row.esi_rate_percentage !== null && row.esi_rate_percentage !== undefined
        ? Number(row.esi_rate_percentage)
        : (fallback.esi_rate_percentage ?? 0.75),
    esi_wage_ceiling:
      row.esi_wage_ceiling !== null && row.esi_wage_ceiling !== undefined
        ? Number(row.esi_wage_ceiling)
        : (fallback.esi_wage_ceiling ?? 21000),
  };
}

function isWeekOff(dateStr, pattern = "five_day") {
  const d = new Date(dateStr + "T00:00:00Z");
  const dayOfWeek = d.getUTCDay(); // 0 = Sunday, 6 = Saturday

  if (pattern === "six_day") {
    return dayOfWeek === 0;
  }

  if (pattern === "five_day") {
    return dayOfWeek === 0 || dayOfWeek === 6;
  }

  if (pattern === "alternate_saturday") {
    if (dayOfWeek === 0) return true;
    if (dayOfWeek === 6) {
      const dayOfMonth = d.getUTCDate();
      const saturdayIndex = Math.floor((dayOfMonth - 1) / 7) + 1;
      return saturdayIndex === 2 || saturdayIndex === 4;
    }
    return false;
  }

  return dayOfWeek === 0 || dayOfWeek === 6;
}

function round2(v) {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

function computePayslip(input) {
  const rule = toParams(input.rule, DEFAULT_RULE);
  const markedDays = input.approvedCodes.length;
  const absentDays = Math.max(0, round2(input.scopedDays - markedDays));
  const lossOfPay = absentDays;
  const payable = Math.max(0, round2(input.scopedDays - lossOfPay));
  const baseSalary = round2(input.baseSalary || 0);
  const perDay = baseSalary / Math.max(1, rule.standard_days_per_period);
  const gross = round2(perDay * payable);
  const basicWage = round2((gross * (rule.basic_percentage || 50)) / 100);

  let autoPf = 0;
  if (input.isPfEligible !== false) {
    const pfCeiling = rule.pf_wage_ceiling ?? 15000;
    const pfRate = (rule.pf_rate_percentage ?? 12) / 100;
    const pfWage =
      input.pfCapped !== false ? Math.min(basicWage, pfCeiling) : basicWage;
    autoPf = round2(pfWage * pfRate);
  }

  let autoEsi = 0;
  const esiCeiling = rule.esi_wage_ceiling ?? 21000;
  const esiRate = (rule.esi_rate_percentage ?? 0.75) / 100;
  if (input.isEsiEligible !== false && gross <= esiCeiling) {
    autoEsi = round2(gross * esiRate);
  }

  return {
    gross,
    basicWage,
    autoPf,
    autoEsi,
    payable,
  };
}

// ---------------------- TESTS ----------------------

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
