import test from "node:test";
import assert from "node:assert/strict";

import {
  computePayslip,
  resolveSalarySubPeriods,
  DEFAULT_RULE,
  round2,
  type RuleParams,
} from "../../src/lib/payroll";

test("resolveSalarySubPeriods: single period fallback when no history records", () => {
  const result = resolveSalarySubPeriods({
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    defaultBaseSalary: 40000,
  });

  assert.equal(result.length, 1);
  assert.deepEqual(result[0], {
    startDate: "2026-05-01",
    endDate: "2026-05-31",
    baseSalary: 40000,
  });
});

test("resolveSalarySubPeriods: single period when salary revision took effect prior to period", () => {
  const result = resolveSalarySubPeriods({
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    defaultBaseSalary: 30000,
    salaryHistory: [
      {
        effective_from: "2026-01-01",
        effective_to: null,
        base_salary: 50000,
      },
    ],
  });

  assert.equal(result.length, 1);
  assert.deepEqual(result[0], {
    startDate: "2026-05-01",
    endDate: "2026-05-31",
    baseSalary: 50000,
  });
});

test("resolveSalarySubPeriods: splits period into 2 sub-periods on mid-month salary hike", () => {
  const result = resolveSalarySubPeriods({
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    defaultBaseSalary: 30000,
    salaryHistory: [
      {
        effective_from: "2026-01-01",
        effective_to: "2026-05-16",
        base_salary: 30000,
      },
      {
        effective_from: "2026-05-16",
        effective_to: null,
        base_salary: 60000,
      },
    ],
  });

  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    startDate: "2026-05-01",
    endDate: "2026-05-15",
    baseSalary: 30000,
  });
  assert.deepEqual(result[1], {
    startDate: "2026-05-16",
    endDate: "2026-05-31",
    baseSalary: 60000,
  });
});

test("resolveSalarySubPeriods: splits period into 3 sub-periods on multi-hike month", () => {
  const result = resolveSalarySubPeriods({
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    defaultBaseSalary: 30000,
    salaryHistory: [
      {
        effective_from: "2026-01-01",
        effective_to: "2026-05-11",
        base_salary: 30000,
      },
      {
        effective_from: "2026-05-11",
        effective_to: "2026-05-21",
        base_salary: 45000,
      },
      {
        effective_from: "2026-05-21",
        effective_to: null,
        base_salary: 60000,
      },
    ],
  });

  assert.equal(result.length, 3);
  assert.deepEqual(result[0], {
    startDate: "2026-05-01",
    endDate: "2026-05-10",
    baseSalary: 30000,
  });
  assert.deepEqual(result[1], {
    startDate: "2026-05-11",
    endDate: "2026-05-20",
    baseSalary: 45000,
  });
  assert.deepEqual(result[2], {
    startDate: "2026-05-21",
    endDate: "2026-05-31",
    baseSalary: 60000,
  });
});

test("resolveSalarySubPeriods: revision effective on 1st of month applies to full month", () => {
  const result = resolveSalarySubPeriods({
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    defaultBaseSalary: 30000,
    salaryHistory: [
      {
        effective_from: "2026-05-01",
        effective_to: null,
        base_salary: 55000,
      },
    ],
  });

  assert.equal(result.length, 1);
  assert.deepEqual(result[0], {
    startDate: "2026-05-01",
    endDate: "2026-05-31",
    baseSalary: 55000,
  });
});

test("Single-hike month with full attendance: gross pay matches day-weighted nominal salary", () => {
  // May (31 days): May 1-15 (15 days) @ 31,000, May 16-31 (16 days) @ 62,000
  // Divisor: actual_calendar_days (31 days) => Daily rates: ₹1,000/day and ₹2,000/day
  // Nominal: 15 * 1000 = 15,000, 16 * 2000 = 32,000 => Total = 47,000
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_calendar_days",
  };

  const datedAttendance: { date: string; code: string }[] = [];
  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    datedAttendance.push({ date: `2026-05-${dayStr}`, code: "P" });
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    calendarDaysInPeriod: 31,
    fullPeriod: true,
    salarySubPeriods: [
      { startDate: "2026-05-01", endDate: "2026-05-15", baseSalary: 31000 },
      { startDate: "2026-05-16", endDate: "2026-05-31", baseSalary: 62000 },
    ],
    datedAttendance,
    scopedPeriod: { start: "2026-05-01", end: "2026-05-31" },
  });

  assert.equal(result.loss_of_pay_days, 0);
  assert.equal(result.payable_days, 31);
  assert.equal(result.gross_pay, 47000);
  assert.equal(result.base_salary, 47000);
  assert.equal(result.sub_periods?.length, 2);
  assert.equal(result.sub_periods?.[0].nominalSalary, 15000);
  assert.equal(result.sub_periods?.[0].grossPay, 15000);
  assert.equal(result.sub_periods?.[0].dailyRate, 1000);
  assert.equal(result.sub_periods?.[1].nominalSalary, 32000);
  assert.equal(result.sub_periods?.[1].grossPay, 32000);
  assert.equal(result.sub_periods?.[1].dailyRate, 2000);
});

test("Date-anchored LOP: docking in pre-hike sub-period docks at pre-hike daily rate", () => {
  // Absence on May 5 (pre-hike, rate ₹1,000/day)
  // Expected deduction = ₹1,000 => Gross pay = 47,000 - 1,000 = 46,000
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_calendar_days",
  };

  const datedAttendance: { date: string; code: string }[] = [];
  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    if (d === 5) {
      datedAttendance.push({ date: `2026-05-${dayStr}`, code: "LOP" });
    } else {
      datedAttendance.push({ date: `2026-05-${dayStr}`, code: "P" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    calendarDaysInPeriod: 31,
    fullPeriod: true,
    salarySubPeriods: [
      { startDate: "2026-05-01", endDate: "2026-05-15", baseSalary: 31000 },
      { startDate: "2026-05-16", endDate: "2026-05-31", baseSalary: 62000 },
    ],
    datedAttendance,
    scopedPeriod: { start: "2026-05-01", end: "2026-05-31" },
  });

  assert.equal(result.loss_of_pay_days, 1);
  assert.equal(result.payable_days, 30);
  assert.equal(result.sub_periods?.[0].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[0].lopDeduction, 1000);
  assert.equal(result.sub_periods?.[0].grossPay, 14000); // 15000 - 1000
  assert.equal(result.sub_periods?.[1].lossOfPayDays, 0);
  assert.equal(result.sub_periods?.[1].lopDeduction, 0);
  assert.equal(result.sub_periods?.[1].grossPay, 32000);
  assert.equal(result.gross_pay, 46000);
});

test("Date-anchored LOP: docking in post-hike sub-period docks at post-hike daily rate", () => {
  // Absence on May 20 (post-hike, rate ₹2,000/day)
  // Expected deduction = ₹2,000 => Gross pay = 47,000 - 2,000 = 45,000
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_calendar_days",
  };

  const datedAttendance: { date: string; code: string }[] = [];
  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    if (d === 20) {
      datedAttendance.push({ date: `2026-05-${dayStr}`, code: "LOP" });
    } else {
      datedAttendance.push({ date: `2026-05-${dayStr}`, code: "P" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    calendarDaysInPeriod: 31,
    fullPeriod: true,
    salarySubPeriods: [
      { startDate: "2026-05-01", endDate: "2026-05-15", baseSalary: 31000 },
      { startDate: "2026-05-16", endDate: "2026-05-31", baseSalary: 62000 },
    ],
    datedAttendance,
    scopedPeriod: { start: "2026-05-01", end: "2026-05-31" },
  });

  assert.equal(result.loss_of_pay_days, 1);
  assert.equal(result.payable_days, 30);
  assert.equal(result.sub_periods?.[0].lossOfPayDays, 0);
  assert.equal(result.sub_periods?.[0].grossPay, 15000);
  assert.equal(result.sub_periods?.[1].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[1].lopDeduction, 2000);
  assert.equal(result.sub_periods?.[1].grossPay, 30000); // 32000 - 2000
  assert.equal(result.gross_pay, 45000);
});

test("Date-anchored LOP: absences in both sub-periods dock respective specific daily rates", () => {
  // Absences on May 5 (pre-hike ₹1,000) and May 20 (post-hike ₹2,000)
  // Total deduction = ₹3,000 => Gross pay = 47,000 - 3,000 = 44,000
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_calendar_days",
  };

  const datedAttendance: { date: string; code: string }[] = [];
  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    if (d === 5 || d === 20) {
      datedAttendance.push({ date: `2026-05-${dayStr}`, code: "LOP" });
    } else {
      datedAttendance.push({ date: `2026-05-${dayStr}`, code: "P" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    calendarDaysInPeriod: 31,
    fullPeriod: true,
    salarySubPeriods: [
      { startDate: "2026-05-01", endDate: "2026-05-15", baseSalary: 31000 },
      { startDate: "2026-05-16", endDate: "2026-05-31", baseSalary: 62000 },
    ],
    datedAttendance,
    scopedPeriod: { start: "2026-05-01", end: "2026-05-31" },
  });

  assert.equal(result.loss_of_pay_days, 2);
  assert.equal(result.payable_days, 29);
  assert.equal(result.sub_periods?.[0].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[0].lopDeduction, 1000);
  assert.equal(result.sub_periods?.[0].grossPay, 14000);
  assert.equal(result.sub_periods?.[1].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[1].lopDeduction, 2000);
  assert.equal(result.sub_periods?.[1].grossPay, 30000);
  assert.equal(result.gross_pay, 44000);
});

test("Multi-hike month (3 sub-periods): correct proration and rate-anchored deductions", () => {
  // June (30 days):
  // Sub 1: June 1 - June 10 (10 days) @ 30,000 => daily rate 1,000, nominal 10,000
  // Sub 2: June 11 - June 20 (10 days) @ 60,000 => daily rate 2,000, nominal 20,000
  // Sub 3: June 21 - June 30 (10 days) @ 90,000 => daily rate 3,000, nominal 30,000
  // Total nominal base = 60,000
  // Absences: June 3 (LOP in sub 1), June 15 (LOP in sub 2), June 25 (LOP in sub 3)
  // Deductions: 1,000 + 2,000 + 3,000 = 6,000 => Gross pay = 54,000
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    standard_days_per_period: 30,
    pay_divisor_strategy: "fixed_standard_days",
  };

  const datedAttendance: { date: string; code: string }[] = [];
  for (let d = 1; d <= 30; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    if (d === 3 || d === 15 || d === 25) {
      datedAttendance.push({ date: `2026-06-${dayStr}`, code: "LOP" });
    } else {
      datedAttendance.push({ date: `2026-06-${dayStr}`, code: "P" });
    }
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    scopedDays: 30,
    baseSalary: 90000,
    rule,
    calendarDaysInPeriod: 30,
    fullPeriod: true,
    salarySubPeriods: [
      { startDate: "2026-06-01", endDate: "2026-06-10", baseSalary: 30000 },
      { startDate: "2026-06-11", endDate: "2026-06-20", baseSalary: 60000 },
      { startDate: "2026-06-21", endDate: "2026-06-30", baseSalary: 90000 },
    ],
    datedAttendance,
    scopedPeriod: { start: "2026-06-01", end: "2026-06-30" },
  });

  assert.equal(result.sub_periods?.length, 3);
  assert.equal(result.base_salary, 60000);
  assert.equal(result.loss_of_pay_days, 3);
  assert.equal(result.payable_days, 27);

  assert.equal(result.sub_periods?.[0].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[0].lopDeduction, 1000);
  assert.equal(result.sub_periods?.[0].grossPay, 9000); // 10000 - 1000

  assert.equal(result.sub_periods?.[1].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[1].lopDeduction, 2000);
  assert.equal(result.sub_periods?.[1].grossPay, 18000); // 20000 - 2000

  assert.equal(result.sub_periods?.[2].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[2].lopDeduction, 3000);
  assert.equal(result.sub_periods?.[2].grossPay, 27000); // 30000 - 3000

  assert.equal(result.gross_pay, 54000);
});

test("Statutory deductions evaluate on aggregate monthly gross and basic wages", () => {
  // Gross: 47,000 (Sub 1: 15,000, Sub 2: 32,000)
  // Basic percentage = 50% => Basic wage = 23,500
  // PF: 12% of basic capped at 15,000 => 12% of 15,000 = ₹1,800 (not evaluated per sub-period)
  // ESI: gross > 21,000 => ESI is ₹0
  // PT: gross >= 15,000 => ₹200
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    basic_percentage: 50,
    pf_rate_percentage: 12.0,
    pf_wage_ceiling: 15000,
    esi_wage_ceiling: 21000,
    pt_threshold_gross: 15000,
    pt_amount: 200,
    pay_divisor_strategy: "actual_calendar_days",
  };

  const datedAttendance: { date: string; code: string }[] = [];
  for (let d = 1; d <= 31; d++) {
    const dayStr = d < 10 ? `0${d}` : `${d}`;
    datedAttendance.push({ date: `2026-05-${dayStr}`, code: "P" });
  }

  const result = computePayslip({
    approvedCodes: datedAttendance.map((e) => e.code),
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    calendarDaysInPeriod: 31,
    fullPeriod: true,
    isPfEligible: true,
    pfCapped: true,
    isEsiEligible: true,
    salarySubPeriods: [
      { startDate: "2026-05-01", endDate: "2026-05-15", baseSalary: 31000 },
      { startDate: "2026-05-16", endDate: "2026-05-31", baseSalary: 62000 },
    ],
    datedAttendance,
    scopedPeriod: { start: "2026-05-01", end: "2026-05-31" },
  });

  assert.equal(result.gross_pay, 47000);
  assert.equal(result.basic_wage, 23500);
  assert.equal(result.deduction_pf, 1800); // 12% of 15,000 cap
  assert.equal(result.deduction_esi, 0); // gross 47,000 > 21,000 threshold
  assert.equal(result.deduction_pt, 200); // gross >= 15,000
});

test("subPeriodLop: allows direct LOP injection per sub-period", () => {
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_calendar_days",
  };

  const result = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    calendarDaysInPeriod: 31,
    fullPeriod: true,
    salarySubPeriods: [
      { startDate: "2026-05-01", endDate: "2026-05-15", baseSalary: 31000 },
      { startDate: "2026-05-16", endDate: "2026-05-31", baseSalary: 62000 },
    ],
    subPeriodLop: {
      0: 2, // 2 days in sub-period 1 => 2 * 1000 = 2000
      1: 1, // 1 day in sub-period 2 => 1 * 2000 = 2000
    },
  });

  assert.equal(result.loss_of_pay_days, 3);
  assert.equal(result.sub_periods?.[0].lossOfPayDays, 2);
  assert.equal(result.sub_periods?.[0].lopDeduction, 2000);
  assert.equal(result.sub_periods?.[0].grossPay, 13000); // 15000 - 2000

  assert.equal(result.sub_periods?.[1].lossOfPayDays, 1);
  assert.equal(result.sub_periods?.[1].lopDeduction, 2000);
  assert.equal(result.sub_periods?.[1].grossPay, 30000); // 32000 - 2000

  assert.equal(result.gross_pay, 43000);
});
