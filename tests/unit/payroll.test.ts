import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  computePayslip,
  computeAvailableLeaveBalance,
  computePeriodForMonth,
  DEFAULT_RULE,
  ruleFor,
  isWeekOff,
  formatMoney,
  buildSnapshot,
  buildCodeTreatmentsSnapshot,
  buildLeaveRulesSnapshot,
  buildCompanyProfileSnapshot,
  type RuleParams,
  type PtSlab,
  type CustomDeductionItem,
} from "../../src/lib/payroll";
import { round2 } from "../../src/lib/fnf";

test("Payroll: Full attendance with 22P, 4WO, 2PH, 2CL (with 2 allowance)", () => {
  const codes = [
    ...Array(22).fill("P"),
    ...Array(4).fill("WO"),
    ...Array(2).fill("PH"),
    ...Array(2).fill("CL"),
  ];
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    standard_days_per_period: 30,
    cl_monthly_allowance: 2,
  };

  const result = computePayslip({
    approvedCodes: codes,
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });

  assert.equal(result.payable_days, 30);
  assert.equal(result.loss_of_pay_days, 0);
  assert.equal(result.gross_pay, 30000);
});

test("Payroll: Mixed codes (P, WFH, OD, HCL, CCL, WO, PH)", () => {
  // HCL is 0.5 comp-off, CCL is 1.0, WFH is 1.0 on-duty, OD is 1.0 on-duty
  const codes = [
    ...Array(15).fill("P"),
    ...Array(5).fill("WFH"),
    ...Array(2).fill("OD"),
    ...Array(2).fill("HCL"), // 2 * 0.5 = 1.0
    ...Array(1).fill("CCL"), // 1.0
    ...Array(4).fill("WO"),
    ...Array(1).fill("PH"),
  ]; // Total = 15 + 5 + 2 + 1 + 1 + 4 + 1 = 29 days

  const result = computePayslip({
    approvedCodes: codes,
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
  });

  assert.equal(result.payable_days, 29);
  assert.equal(result.loss_of_pay_days, 1);
});

test("Payroll: Casual leave within allowance vs beyond allowance", () => {
  const rule: RuleParams = { ...DEFAULT_RULE, cl_monthly_allowance: 1 };

  // Within allowance: 1 CL
  const within = computePayslip({
    approvedCodes: [...Array(29).fill("P"), "CL"],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(within.casual_leave_days, 1);
  assert.equal(within.loss_of_pay_days, 0);
  assert.equal(within.payable_days, 30);

  // Beyond allowance: 3 CL with allowance 1 => 2 excess CL
  const beyond = computePayslip({
    approvedCodes: [...Array(27).fill("P"), "CL", "CL", "CL"],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(beyond.casual_leave_days, 3);
  assert.equal(beyond.loss_of_pay_days, 2);
  assert.equal(beyond.payable_days, 28);
});

test("Payroll: Late arrival to LOP conversion at and around threshold (threshold = 4)", () => {
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    late_arrivals_per_lop: 4,
  };

  // 0 late arrivals
  const res0 = computePayslip({
    approvedCodes: [...Array(30).fill("P")],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(res0.late_arrivals, 0);
  assert.equal(res0.loss_of_pay_days, 0);

  // 3 late arrivals: below threshold (floor(3/4) = 0)
  const res3 = computePayslip({
    approvedCodes: [...Array(27).fill("P"), "LA", "LA", "LA"],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(res3.late_arrivals, 3);
  assert.equal(res3.loss_of_pay_days, 0);

  // 4 late arrivals: exactly at threshold (floor(4/4) = 1)
  const res4 = computePayslip({
    approvedCodes: [...Array(26).fill("P"), "LA", "LA", "LA", "LA"],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(res4.late_arrivals, 4);
  assert.equal(res4.loss_of_pay_days, 1);

  // 7 late arrivals: just under 2nd threshold (floor(7/4) = 1)
  const res7 = computePayslip({
    approvedCodes: [...Array(23).fill("P"), ...Array(7).fill("LA")],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(res7.late_arrivals, 7);
  assert.equal(res7.loss_of_pay_days, 1);

  // 8 late arrivals: exactly at 2nd threshold (floor(8/4) = 2)
  const res8 = computePayslip({
    approvedCodes: [...Array(22).fill("P"), ...Array(8).fill("LA")],
    scopedDays: 30,
    baseSalary: 30000,
    rule,
  });
  assert.equal(res8.late_arrivals, 8);
  assert.equal(res8.loss_of_pay_days, 2);
});

test("Payroll: Mid-period join (join_date mid-month)", () => {
  // Scoped days = 16 (e.g. Sept 15 to Sept 30)
  const res = computePayslip({
    approvedCodes: Array(16).fill("P"),
    scopedDays: 16,
    baseSalary: 30000, // per day = 1000
    rule: DEFAULT_RULE,
  });
  assert.equal(res.payable_days, 16);
  assert.equal(res.loss_of_pay_days, 0);
  assert.equal(res.gross_pay, 16000);
});

test("Payroll: Mid-period exit (exit_date mid-month)", () => {
  // Scoped days = 18 (e.g. Sept 1 to Sept 18)
  const res = computePayslip({
    approvedCodes: Array(18).fill("P"),
    scopedDays: 18,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
  });
  assert.equal(res.payable_days, 18);
  assert.equal(res.loss_of_pay_days, 0);
  assert.equal(res.gross_pay, 18000);
});

test("Payroll: Join and exit in the same period (e.g. joined 5th, exited 20th => 16 days)", () => {
  const res = computePayslip({
    approvedCodes: Array(14).fill("P"), // 2 days absent
    scopedDays: 16,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
  });
  assert.equal(res.payable_days, 14);
  assert.equal(res.loss_of_pay_days, 2);
  assert.equal(res.gross_pay, 14000);
});

test("Payroll: PF calculation (eligible uncapped, eligible capped at ₹15,000, ineligible)", () => {
  const baseInput = {
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    rule: DEFAULT_RULE, // 50% basic, 12% PF rate, 15000 ceiling
  };

  // 1. High earner with PF capped at 15000: gross 60000, basic 30000 -> PF = 12% of 15000 = 1800
  const capped = computePayslip({
    ...baseInput,
    baseSalary: 60000,
    isPfEligible: true,
    pfCapped: true,
  });
  assert.equal(capped.basic_wage, 30000);
  assert.equal(capped.deduction_pf, 1800);

  // 2. High earner with PF uncapped: gross 60000, basic 30000 -> PF = 12% of 30000 = 3600
  const uncapped = computePayslip({
    ...baseInput,
    baseSalary: 60000,
    isPfEligible: true,
    pfCapped: false,
  });
  assert.equal(uncapped.deduction_pf, 3600);

  // 3. Ineligible employee: PF = 0
  const ineligible = computePayslip({
    ...baseInput,
    baseSalary: 60000,
    isPfEligible: false,
  });
  assert.equal(ineligible.deduction_pf, 0);
});

test("Payroll: ESI calculation (at, below, and above ₹21,000 gross threshold)", () => {
  const baseInput = {
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    rule: DEFAULT_RULE, // 0.75% ESI, 21000 ceiling
    isEsiEligible: true,
  };

  // Below ₹21,000: gross = 18000 -> 0.75% = 135.00
  const below = computePayslip({ ...baseInput, baseSalary: 18000 });
  assert.equal(below.gross_pay, 18000);
  assert.equal(below.deduction_esi, 135);

  // Exactly at ₹21,000: gross = 21000 -> 0.75% = 157.50, rounded up to the rupee (ESIC)
  const exact = computePayslip({ ...baseInput, baseSalary: 21000 });
  assert.equal(exact.gross_pay, 21000);
  assert.equal(exact.deduction_esi, 158);

  // Above ₹21,000: gross = 21001 -> ESI = 0
  const above = computePayslip({ ...baseInput, baseSalary: 21001 });
  assert.equal(above.deduction_esi, 0);

  // Ineligible flag explicitly set to false
  const optedOut = computePayslip({
    ...baseInput,
    baseSalary: 18000,
    isEsiEligible: false,
  });
  assert.equal(optedOut.deduction_esi, 0);
});

test("Payroll: PT calculation (at and around configured threshold)", () => {
  const baseInput = {
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    rule: DEFAULT_RULE, // threshold = 15000, pt_amount = 200
  };

  // Below threshold (14,999) -> PT = 0
  const below = computePayslip({ ...baseInput, baseSalary: 14999 });
  assert.equal(below.deduction_pt, 0);

  // At threshold (15,000) -> PT = 200
  const at = computePayslip({ ...baseInput, baseSalary: 15000 });
  assert.equal(at.deduction_pt, 200);

  // Above threshold (35,000) -> PT = 200
  const above = computePayslip({ ...baseInput, baseSalary: 35000 });
  assert.equal(above.deduction_pt, 200);
});

test("Payroll Property 1: Invariants (fast-check: payable <= scoped, deductions, net pay non-negative)", () => {
  const codeOptions = ["P", "WFH", "WO", "PH", "CL", "LA", "HCL", "CCL", "OD"];

  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...codeOptions), {
        minLength: 0,
        maxLength: 31,
      }),
      fc.integer({ min: 1, max: 31 }),
      fc.integer({ min: 5000, max: 500000 }),
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 1, max: 10 }),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.integer({ min: 0, max: 10000 }),
      (
        codes,
        scopedDays,
        baseSalary,
        clAllowance,
        lateLop,
        isPf,
        pfCapped,
        isEsi,
        tds,
      ) => {
        const rule: RuleParams = {
          ...DEFAULT_RULE,
          standard_days_per_period: scopedDays,
          cl_monthly_allowance: clAllowance,
          late_arrivals_per_lop: lateLop,
        };

        const payslip = computePayslip({
          approvedCodes: codes.slice(0, scopedDays),
          scopedDays,
          baseSalary,
          rule,
          isPfEligible: isPf,
          pfCapped,
          isEsiEligible: isEsi,
          monthlyTds: tds,
        });

        // Invariant 1: Payable days never exceeds scoped days
        assert.ok(
          payslip.payable_days <= scopedDays,
          `Payable days ${payslip.payable_days} exceeded scoped days ${scopedDays}`,
        );

        // Invariant 2: Conservation of scoped days (payable + LOP = scoped)
        assert.equal(
          round2(payslip.payable_days + payslip.loss_of_pay_days),
          scopedDays,
          `Conservation failed: ${payslip.payable_days} + ${payslip.loss_of_pay_days} != ${scopedDays}`,
        );

        // Invariant 3: Total deductions is non-negative
        assert.ok(
          payslip.total_deductions >= 0,
          `Deductions was negative: ${payslip.total_deductions}`,
        );

        // Invariant 4: Net pay arithmetic consistency
        const expectedNet = round2(
          payslip.gross_pay - payslip.total_deductions,
        );
        assert.equal(
          payslip.net_pay,
          expectedNet,
          `Net pay mismatch: ${payslip.net_pay} != ${expectedNet}`,
        );

        return true;
      },
    ),
    { numRuns: 100 },
  );
});

test("Payroll: isWeekOff accurately calculates 5-day, 6-day, alternate Saturday, and custom patterns", () => {
  // 2026-09-12 is Saturday (2nd Saturday), 2026-09-13 is Sunday, 2026-09-14 is Monday
  // 5-day: Sat and Sun are week-offs
  assert.equal(isWeekOff("2026-09-12", "five_day"), true);
  assert.equal(isWeekOff("2026-09-13", "five_day"), true);
  assert.equal(isWeekOff("2026-09-14", "five_day"), false);

  // 6-day: Sun is week-off, Sat is working
  assert.equal(isWeekOff("2026-09-12", "six_day"), false);
  assert.equal(isWeekOff("2026-09-13", "six_day"), true);

  // Alternate Saturday: 2nd Saturday (Sep 12) is off, 1st Saturday (Sep 5) is working
  assert.equal(isWeekOff("2026-09-05", "alternate_saturday"), false);
  assert.equal(isWeekOff("2026-09-12", "alternate_saturday"), true);
  assert.equal(isWeekOff("2026-09-13", "alternate_saturday"), true);

  // Custom week off: Wednesday (3) and Thursday (4)
  assert.equal(isWeekOff("2026-09-16", "custom", [3, 4]), true); // Wednesday
  assert.equal(isWeekOff("2026-09-15", "custom", [3, 4]), false); // Tuesday

  // formatMoney check
  assert.equal(formatMoney(1234.56), "1,234.56");
  assert.equal(formatMoney(0), "0.00");

  // buildSnapshot & ruleFor check
  const rules = [
    {
      id: "r-org",
      team_id: null,
      cl_monthly_allowance: 1,
      basic_percentage: 50,
    },
    { id: "r-team", team_id: "t-1", cl_monthly_allowance: 2 },
  ];
  const snapshot = buildSnapshot(rules as Parameters<typeof buildSnapshot>[0]);
  assert.equal(snapshot.org.cl_monthly_allowance, 1);
  assert.equal(snapshot.teams["t-1"].cl_monthly_allowance, 2);
  assert.equal(snapshot.teams["t-1"].basic_percentage, 50); // Inherited from org!

  const resolvedTeam = ruleFor(snapshot, "t-1");
  assert.equal(resolvedTeam.cl_monthly_allowance, 2);
  const resolvedOrg = ruleFor(snapshot, null);
  assert.equal(resolvedOrg.cl_monthly_allowance, 1);
  const resolvedFallback = ruleFor(null, null);
  assert.equal(resolvedFallback.standard_days_per_period, 30);
});

test("Payroll: Manual deduction overrides and legacy flat deduction handling", () => {
  const payslipWithOverrides = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    manualDeductions: {
      pf: 1000,
      esi: 100,
      pt: 150,
      tds: 500,
      other: 250,
    },
  });

  assert.equal(payslipWithOverrides.deduction_pf, 1000);
  assert.equal(payslipWithOverrides.deduction_esi, 100);
  assert.equal(payslipWithOverrides.deduction_pt, 150);
  assert.equal(payslipWithOverrides.deduction_tds, 500);
  assert.equal(payslipWithOverrides.deduction_other, 250);
  assert.equal(payslipWithOverrides.total_deductions, 2000);

  // Legacy flat deduction parameter
  const payslipLegacy = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    deductions: 5000, // higher than standard deductions
  });
  assert.ok(payslipLegacy.deduction_other > 0);
  assert.equal(payslipLegacy.total_deductions, 5000);
});

test("F2/D1: full-attendance February (28 days) pays full base salary, no LOP", () => {
  // scopedDays (28) < standard_days_per_period (30) but the employee worked
  // the *entire* period — fullPeriod must drive the pay, not a comparison
  // against the standard-days divisor.
  const res = computePayslip({
    approvedCodes: Array(28).fill("P"),
    scopedDays: 28,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    fullPeriod: true,
  });
  assert.equal(res.payable_days, 28);
  assert.equal(res.loss_of_pay_days, 0);
  assert.equal(
    res.gross_pay,
    30000,
    "a full but short February must not be prorated down",
  );
});

test("F2/D1: leap-year February (29 days), 30-day and 31-day months all pay full base at full attendance", () => {
  for (const days of [29, 30, 31]) {
    const res = computePayslip({
      approvedCodes: Array(days).fill("P"),
      scopedDays: days,
      baseSalary: 30000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
    });
    assert.equal(res.gross_pay, 30000, `${days}-day month should pay 30000`);
    assert.equal(res.loss_of_pay_days, 0);
  }
});

test("F2/D1: a mid-period joiner/leaver is still prorated (fullPeriod: false)", () => {
  const res = computePayslip({
    approvedCodes: Array(16).fill("P"),
    scopedDays: 16,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    fullPeriod: false,
  });
  assert.equal(res.gross_pay, 16000);
});

test("F2/D1: a short February with one absence docks exactly one day, not a bigger prorated slice", () => {
  const res = computePayslip({
    approvedCodes: Array(27).fill("P"), // 1 day absent out of 28
    scopedDays: 28,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    fullPeriod: true,
  });
  assert.equal(res.loss_of_pay_days, 1);
  assert.equal(res.gross_pay, 29000); // 30000 - (30000/30)*1
});

test("F1/D2: an unclassified/custom code backfilled to unpaid_loss_of_pay docks pay (repro: 20P + 10 unpaid)", () => {
  const res = computePayslip({
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("CUSTOM")],
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    codeTreatmentMap: {
      CUSTOM: { treatment: "unpaid_loss_of_pay" },
    },
    fullPeriod: true,
  });
  assert.equal(res.loss_of_pay_days, 10, "unpaid days must dock LOP");
  assert.equal(res.payable_days, 20);
  assert.equal(res.gross_pay, 20000);
});

test("F1: renaming a code's short_code does not change pay, only its treatment does", () => {
  const paidAsOldName = computePayslip({
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("XYZ")],
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    codeTreatmentMap: { XYZ: { treatment: "paid_working" } },
    fullPeriod: true,
  });
  const renamedSameTreatment = computePayslip({
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("RENAMED")],
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    codeTreatmentMap: { RENAMED: { treatment: "paid_working" } },
    fullPeriod: true,
  });
  assert.equal(paidAsOldName.gross_pay, renamedSameTreatment.gross_pay);
  assert.equal(paidAsOldName.gross_pay, 30000);
});

test("F1: one test per Payroll Treatment proves the pay effect", () => {
  const base = {
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    fullPeriod: true,
  };

  const paidWorking = computePayslip({
    ...base,
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("X")],
    codeTreatmentMap: { X: { treatment: "paid_working" } },
  });
  assert.equal(paidWorking.gross_pay, 30000, "paid_working counts as worked");

  const paidNonWorking = computePayslip({
    ...base,
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("X")],
    codeTreatmentMap: { X: { treatment: "paid_non_working" } },
  });
  assert.equal(
    paidNonWorking.gross_pay,
    30000,
    "paid_non_working (e.g. holiday) still counts as payable",
  );

  const unpaidLop = computePayslip({
    ...base,
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("X")],
    codeTreatmentMap: { X: { treatment: "unpaid_loss_of_pay" } },
  });
  assert.equal(unpaidLop.gross_pay, 20000, "unpaid_loss_of_pay docks pay");

  const leaveDeduction = computePayslip({
    ...base,
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("X")],
    codeTreatmentMap: { X: { treatment: "leave_deduction" } },
    availableLeaveBalance: 10, // enough balance to cover all 10 days
  });
  assert.equal(
    leaveDeduction.gross_pay,
    30000,
    "leave_deduction within balance is fully paid",
  );
  const leaveDeductionExcess = computePayslip({
    ...base,
    approvedCodes: [...Array(20).fill("P"), ...Array(10).fill("X")],
    codeTreatmentMap: { X: { treatment: "leave_deduction" } },
    availableLeaveBalance: 4, // only 4 of the 10 days covered
  });
  assert.equal(
    leaveDeductionExcess.gross_pay,
    24000,
    "leave_deduction beyond balance docks the excess as LOP",
  );
});

test("F6: total deductions never push net pay below zero", () => {
  const res = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 10000,
    rule: DEFAULT_RULE,
    manualDeductions: { other: 50000 },
  });
  assert.ok(res.net_pay >= 0, `net pay must not be negative: ${res.net_pay}`);
  assert.equal(res.net_pay, 0);
  assert.equal(res.total_deductions, res.gross_pay);
});

test("Payroll: 31-day month full attendance clamps to base salary without inflation", () => {
  // In July / August (31 days), 31 approved codes with standard 30-day divisor
  const resFull31 = computePayslip({
    approvedCodes: Array(31).fill("P"),
    scopedDays: 31,
    baseSalary: 30000,
    rule: DEFAULT_RULE, // standard_days_per_period = 30
  });

  assert.equal(resFull31.payable_days, 31);
  assert.equal(resFull31.loss_of_pay_days, 0);
  assert.equal(
    resFull31.gross_pay,
    30000,
    "Gross pay must clamp to base salary and not inflate to 31000",
  );

  // 1 day absent in 31-day month docks exactly 1 day (30000 - 1000 = 29000)
  const resAbsent1 = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 31,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
  });

  assert.equal(resAbsent1.payable_days, 30);
  assert.equal(resAbsent1.loss_of_pay_days, 1);
  assert.equal(
    resAbsent1.gross_pay,
    29000,
    "1 day LOP in 31-day month must dock exactly 1 day",
  );
});

// F50: leave balance in payroll must be "balance as of the run's period
// end", not "whole-year balance minus year-to-date used" — leave approved
// for a later month must not lower this month's balance, and the caller
// (calculatePayrollRun) is responsible for scoping `usedAsOfPeriodEnd` to
// approved requests dated <= period_end (a [live]-only DB behaviour this
// unit test cannot exercise directly).
test("F50: computeAvailableLeaveBalance ignores leave used after the period end", () => {
  // Employee has 12 days earned. Of those, 1 was used inside *this* run's
  // period (September) and 2 more were approved in advance for December —
  // outside this run's period.
  const totalEarned = 12;
  const usedInSeptemberOnly = 1; // correctly date-scoped (<= period_end)
  const usedWholeYearIncludingDecember = 3; // the old, buggy aggregate

  const correct = computeAvailableLeaveBalance({
    totalEarned,
    usedAsOfPeriodEnd: usedInSeptemberOnly,
    currentPeriodUsed: usedInSeptemberOnly,
  });
  // Balance available going into September must be the full 12 — the
  // December leave hasn't happened "as of" September's period end.
  assert.equal(
    correct,
    12,
    "leave approved for a later month must not reduce this month's balance",
  );

  const buggy = computeAvailableLeaveBalance({
    totalEarned,
    usedAsOfPeriodEnd: usedWholeYearIncludingDecember,
    currentPeriodUsed: usedInSeptemberOnly,
  });
  // Demonstrate the bug this finding fixes: feeding the function the old
  // whole-year aggregate (as the pre-fix code did) wrongly shrinks the
  // available balance by leave dated after the period.
  assert.equal(
    buggy,
    10,
    "sanity check: the old whole-year aggregate produces the wrong (lower) balance",
  );
  assert.notEqual(
    correct,
    buggy,
    "date-scoped consumption must differ from the whole-year aggregate when future leave exists",
  );
});

test("F50: computeAvailableLeaveBalance never goes negative and clamps prior usage", () => {
  assert.equal(
    computeAvailableLeaveBalance({
      totalEarned: 2,
      usedAsOfPeriodEnd: 5,
      currentPeriodUsed: 1,
    }),
    0,
    "prior overuse must clamp available balance to zero, not go negative",
  );
  assert.equal(
    computeAvailableLeaveBalance({
      totalEarned: 5,
      usedAsOfPeriodEnd: 0,
      currentPeriodUsed: 0,
    }),
    5,
    "no consumption at all leaves the full earned balance available",
  );
});

// F23: rule_snapshot previously held only salary_rules (org/team pay params
// and week-off patterns). It must also freeze attendance-code treatments,
// leave rules and the company-profile fields the payslip PDF renders, at
// run creation time, so a later Settings/Codes/Leave-Rules edit never
// changes an already-created run.
test("F23: buildCodeTreatmentsSnapshot captures treatment and weight per code", () => {
  const snapshot = buildCodeTreatmentsSnapshot([
    {
      id: "c1",
      short_code: "P",
      payroll_treatment: "paid_working",
      day_weight: 1,
    },
    { id: "c2", short_code: "XX", payroll_treatment: null, day_weight: null },
  ]);
  assert.deepEqual(snapshot, [
    { codeId: "c1", shortCode: "P", treatment: "paid_working", weight: 1 },
    // D2: an unclassified code backfills to unpaid_loss_of_pay in the snapshot too.
    {
      codeId: "c2",
      shortCode: "XX",
      treatment: "unpaid_loss_of_pay",
      weight: null,
    },
  ]);
});

test("F23: buildLeaveRulesSnapshot captures per-code/team leave rules", () => {
  const snapshot = buildLeaveRulesSnapshot([
    {
      code_id: "cl",
      team_id: null,
      monthly_allowance: "1.5",
      annual_quota: "18",
      max_carry_forward: "3",
    },
  ]);
  assert.deepEqual(snapshot, [
    {
      codeId: "cl",
      teamId: null,
      monthlyAllowance: 1.5,
      annualQuota: 18,
      maxCarryForward: 3,
    },
  ]);
});

test("F23: buildCompanyProfileSnapshot captures the fields the payslip PDF reads, and null stays null", () => {
  assert.equal(buildCompanyProfileSnapshot(null), null);
  assert.equal(buildCompanyProfileSnapshot(undefined), null);

  const snapshot = buildCompanyProfileSnapshot({
    legal_name: "Kiro Technologies Pvt Ltd",
    other_deductions_label: "Other Deductions",
    payslip_disclaimer: "Computer generated payslip.",
  });
  assert.equal(snapshot?.legal_name, "Kiro Technologies Pvt Ltd");
  assert.equal(snapshot?.other_deductions_label, "Other Deductions");
  // Every documented key must be present (even if null) so a run created
  // today can be told apart from one created before this snapshot field
  // existed (undefined vs. an object with null fields).
  const expectedKeys = [
    "legal_name",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "pincode",
    "cin",
    "gstin",
    "pan",
    "payslip_title",
    "show_late_arrivals",
    "show_comp_off",
    "other_deductions_label",
    "signatory_name",
    "signatory_designation",
    "payslip_disclaimer",
  ];
  for (const key of expectedKeys) {
    assert.ok(
      snapshot && Object.prototype.hasOwnProperty.call(snapshot, key),
      `snapshot is missing key "${key}"`,
    );
  }
});

test("F23: a Settings edit after snapshot capture does not retroactively change it (frozen at creation)", () => {
  const liveProfileAtCreation = {
    other_deductions_label: "Other Deductions",
  };
  const snapshotAtCreation = buildCompanyProfileSnapshot(liveProfileAtCreation);

  // HR later relabels the deduction in Settings — the *live* row changes...
  liveProfileAtCreation.other_deductions_label = "Miscellaneous";

  // ...but the run's own snapshot, captured before the edit, is unaffected.
  assert.equal(snapshotAtCreation?.other_deductions_label, "Other Deductions");
});

test("Customization: pay_divisor_strategy (fixed_standard_days, actual_calendar_days, actual_working_days)", () => {
  // 1. fixed_standard_days (default)
  const fixedRule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "fixed_standard_days",
    standard_days_per_period: 30,
  };
  const fixedResult = computePayslip({
    approvedCodes: Array(15).fill("P"),
    scopedDays: 31,
    calendarDaysInPeriod: 31,
    workingDaysInPeriod: 22,
    baseSalary: 30000,
    rule: fixedRule,
    fullPeriod: false,
  });
  // 30000 * 15 / 30 = 15000
  assert.equal(fixedResult.payable_days, 15);
  assert.equal(fixedResult.gross_pay, 15000);

  // 2. actual_calendar_days
  const calRule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_calendar_days",
    standard_days_per_period: 30,
  };
  const calResult = computePayslip({
    approvedCodes: Array(15).fill("P"),
    scopedDays: 31,
    calendarDaysInPeriod: 31,
    workingDaysInPeriod: 22,
    baseSalary: 31000,
    rule: calRule,
    fullPeriod: false,
  });
  // 31000 * 15 / 31 = 15000
  assert.equal(calResult.payable_days, 15);
  assert.equal(calResult.gross_pay, 15000);

  // 3. actual_working_days
  const workRule: RuleParams = {
    ...DEFAULT_RULE,
    pay_divisor_strategy: "actual_working_days",
    standard_days_per_period: 30,
  };
  const workResult = computePayslip({
    approvedCodes: Array(11).fill("P"),
    scopedDays: 31,
    calendarDaysInPeriod: 31,
    workingDaysInPeriod: 22,
    baseSalary: 22000,
    rule: workRule,
    fullPeriod: false,
  });
  // 22000 * 11 / 22 = 11000
  assert.equal(workResult.payable_days, 11);
  assert.equal(workResult.gross_pay, 11000);

  // Full attendance fullPeriod pays full base salary regardless of strategy
  const fullResult = computePayslip({
    approvedCodes: [...Array(22).fill("P"), ...Array(8).fill("WO"), "PH"],
    scopedDays: 31,
    calendarDaysInPeriod: 31,
    workingDaysInPeriod: 22,
    baseSalary: 30000,
    rule: calRule,
    fullPeriod: true,
  });
  assert.equal(fullResult.gross_pay, 30000);
});

test("Customization: hra_percentage and special_allowance breakdown", () => {
  // Default: basic 50%, hra 40% of basic
  const rule: RuleParams = {
    ...DEFAULT_RULE,
    basic_percentage: 50,
    hra_percentage: 40,
  };
  const res = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 50000,
    rule,
    fullPeriod: true,
  });
  assert.equal(res.gross_pay, 50000);
  assert.equal(res.basic_wage, 25000); // 50% of 50000
  assert.equal(res.hra, 10000); // 40% of 25000
  assert.equal(res.special_allowance, 15000); // 50000 - 25000 - 10000

  // Custom percentages: basic 40%, hra 50% of basic
  const customRule: RuleParams = {
    ...DEFAULT_RULE,
    basic_percentage: 40,
    hra_percentage: 50,
  };
  const res2 = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 40000,
    rule: customRule,
    fullPeriod: true,
  });
  assert.equal(res2.gross_pay, 40000);
  assert.equal(res2.basic_wage, 16000); // 40% of 40000
  assert.equal(res2.hra, 8000); // 50% of 16000
  assert.equal(res2.special_allowance, 16000); // 40000 - 16000 - 8000
});

test("Customization: pt_slabs tiered calculation and fallback", () => {
  const slabs: PtSlab[] = [
    { min_gross: 0, max_gross: 10000, amount: 0 },
    { min_gross: 10001, max_gross: 20000, amount: 150 },
    { min_gross: 20001, max_gross: null, amount: 200 },
  ];
  const slabRule: RuleParams = {
    ...DEFAULT_RULE,
    pt_slabs: slabs,
  };

  // Slab 1: gross 8000 -> PT = 0
  const res1 = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 8000,
    rule: slabRule,
    fullPeriod: true,
  });
  assert.equal(res1.deduction_pt, 0);

  // Slab 2: gross 15000 -> PT = 150
  const res2 = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 15000,
    rule: slabRule,
    fullPeriod: true,
  });
  assert.equal(res2.deduction_pt, 150);

  // Slab 3: gross 25000 -> PT = 200
  const res3 = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 25000,
    rule: slabRule,
    fullPeriod: true,
  });
  assert.equal(res3.deduction_pt, 200);

  // Fallback to legacy flat threshold when pt_slabs is null
  const fallbackRule: RuleParams = {
    ...DEFAULT_RULE,
    pt_slabs: null,
    pt_threshold_gross: 15000,
    pt_amount: 200,
  };
  const resFallbackBelow = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 14000,
    rule: fallbackRule,
    fullPeriod: true,
  });
  assert.equal(resFallbackBelow.deduction_pt, 0);

  const resFallbackAbove = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 16000,
    rule: fallbackRule,
    fullPeriod: true,
  });
  assert.equal(resFallbackAbove.deduction_pt, 200);
});

test("Customization: itemized_deductions aggregation into deduction_other and total_deductions", () => {
  const items: CustomDeductionItem[] = [
    { id: "1", name: "Salary Advance", amount: 1200 },
    { id: "2", name: "Laptop EMI", amount: 800 },
  ];
  const res = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 40000,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    manualDeductions: {
      itemized_deductions: items,
    },
  });

  assert.equal(res.deduction_other, 2000);
  assert.equal(
    res.total_deductions,
    res.deduction_pf +
      res.deduction_esi +
      res.deduction_pt +
      res.deduction_tds +
      2000,
  );
  assert.equal(res.net_pay, res.gross_pay - res.total_deductions);
});

test("Customization: computePeriodForMonth with payroll_cutoff_day", () => {
  // Calendar month when cutoff is 0 or null
  const cal1 = computePeriodForMonth("2026-03", 0);
  assert.equal(cal1.from, "2026-03-01");
  assert.equal(cal1.to, "2026-03-31");

  const cal2 = computePeriodForMonth("2026-03", null);
  assert.equal(cal2.from, "2026-03-01");
  assert.equal(cal2.to, "2026-03-31");

  // Mid-month cutoff day 25
  const mid = computePeriodForMonth("2026-03", 25);
  assert.equal(mid.from, "2026-02-26");
  assert.equal(mid.to, "2026-03-25");

  // Crossing year boundary (Jan cutoff day 20 -> prev month Dec)
  const jan = computePeriodForMonth("2026-01", 20);
  assert.equal(jan.from, "2025-12-21");
  assert.equal(jan.to, "2026-01-20");
});
