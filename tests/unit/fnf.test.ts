import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  computeCompletedYears,
  computeGratuity,
  computeLeaveEncashment,
  computeNoticeShortfall,
  computeNoticeRecovery,
  computeFnfSettlement,
  isAlumniAccessActive,
  resolveDivisor,
  round2,
} from "../../src/lib/fnf";
import { buildSnapshot, ruleFor } from "../../src/lib/payroll";

test("F&F: Gratuity calculation at exactly 5 years, just under, and just over", () => {
  const basicWage = 30000;

  // Exactly 5.0 years: (15 * 30000 * 5) / 26 = 86,538.46
  const exactly5 = computeGratuity({
    basicWage,
    completedYears: 5,
    roundedYears: 5,
    minYears: 5.0,
    statutoryCap: 2000000,
  });
  assert.equal(exactly5, 86538.46);

  // Just under 5.0 years (e.g. 4 completed years): 0
  const justUnder = computeGratuity({
    basicWage,
    completedYears: 4,
    roundedYears: 4,
    minYears: 5.0,
    statutoryCap: 2000000,
  });
  assert.equal(justUnder, 0);

  // Statutory cap enforcement at ₹20,00,000
  const highEarnerGratuity = computeGratuity({
    basicWage: 250000,
    completedYears: 30,
    roundedYears: 30, // unconstrained = (15 * 250000 * 30) / 26 = 4,326,923.08
    minYears: 5.0,
    statutoryCap: 2000000,
  });
  assert.equal(highEarnerGratuity, 2000000);

  // Force waive tenure flag overrides 5-year requirement
  const waivedTenure = computeGratuity({
    basicWage,
    completedYears: 3,
    roundedYears: 3,
    minYears: 5.0,
    forceWaiveTenure: true,
  });
  assert.equal(waivedTenure, round2((15 * 30000 * 3) / 26));
});

test("F32/D11: 4 years 7 months is NOT treated as 5 years for eligibility, only for the amount", () => {
  const basicWage = 30000;

  // 4 full years + ~226 days (> 180) is exactly the case D11 answers:
  // roundedYears rounds up to 5 (used only if eligible), but the exact
  // completedYears (~4.62) stays under the 5.0-year threshold, so this
  // person is NOT eligible for gratuity at all.
  const { completedYears, roundedYears } = computeCompletedYears(
    "2021-01-01",
    "2025-08-15",
  );
  assert.ok(completedYears > 4 && completedYears < 5);
  assert.equal(roundedYears, 5);

  const gratuity = computeGratuity({
    basicWage,
    completedYears,
    roundedYears,
    minYears: 5.0,
  });
  assert.equal(gratuity, 0);

  // Someone who has actually completed 5+ years gets the amount computed
  // from the rounded years, not the fractional exact years.
  const fiveYearsPlus = computeCompletedYears("2019-01-01", "2025-08-15");
  assert.ok(fiveYearsPlus.completedYears >= 5);
  const gratuityAtFivePlus = computeGratuity({
    basicWage,
    completedYears: fiveYearsPlus.completedYears,
    roundedYears: fiveYearsPlus.roundedYears,
    minYears: 5.0,
  });
  assert.equal(
    gratuityAtFivePlus,
    round2((15 * basicWage * fiveYearsPlus.roundedYears) / 26),
  );
});

test("F&F: Leave encashment calculation across wage basis and divisors", () => {
  const basicWage = 30000;
  const grossSalary = 60000;
  const unusedDays = 10;

  // Basic only with standard 30 days divisor
  const div30 = resolveDivisor({
    divisorType: "fixed_30_days",
    standardDays: 30,
    calendarDaysInMonth: 31,
  });
  const encashBasic30 = computeLeaveEncashment({
    encashedDays: unusedDays,
    wageBasisAmount: basicWage,
    divisor: div30,
  });
  assert.equal(encashBasic30, 10000); // (30000 / 30) * 10

  // Gross salary with calendar days divisor (31 days)
  const divCal = resolveDivisor({
    divisorType: "calendar_days",
    standardDays: 30,
    calendarDaysInMonth: 31,
  });
  const encashGrossCal = computeLeaveEncashment({
    encashedDays: unusedDays,
    wageBasisAmount: grossSalary,
    divisor: divCal,
  });
  assert.equal(encashGrossCal, round2((60000 / 31) * 10));
});

test("F&F: Notice period shortfall recovery and waiver toggle", () => {
  const grossSalary = 60000;
  const divisor = 30;

  // 60 days required, 45 served -> 15 shortfall days
  const shortfallDays = computeNoticeShortfall(60, 45);
  assert.equal(shortfallDays, 15);

  const recoveryAmount = computeNoticeRecovery({
    grossSalary,
    shortfallDays,
    divisor,
    waived: false,
  });
  assert.equal(recoveryAmount, 30000); // (60000 / 30) * 15

  // Waived notice recovery
  const waivedAmount = computeNoticeRecovery({
    grossSalary,
    shortfallDays,
    divisor,
    waived: true,
  });
  assert.equal(waivedAmount, 0); // Waived
});

test("F&F: Deficit handling floors net settlement at 0 and issues recovery demand", () => {
  const settlement = computeFnfSettlement({
    proratedSalary: 10000,
    leaveEncashment: 5000,
    gratuity: 0,
    noticeRecovery: 30000, // Recoveries exceed earnings (30000 > 15000)
    assetRecovery: 5000,
    settlementTds: 0,
  });

  assert.equal(settlement.totalEarnings, 15000);
  assert.equal(settlement.totalRecoveries, 35000);
  assert.equal(settlement.netSettlement, 0);
  assert.equal(settlement.recoveryDemandAmount, 20000); // 35000 - 15000
});

test("F&F Property 4: Mutual exclusivity and conservation invariants (fast-check)", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 100000 }), // proratedSalary
      fc.integer({ min: 0, max: 50000 }), // leaveEncashment
      fc.integer({ min: 0, max: 500000 }), // gratuity
      fc.integer({ min: 0, max: 100000 }), // noticeRecovery
      fc.integer({ min: 0, max: 50000 }), // assetRecovery
      (salary, leave, gratuity, notice, asset) => {
        const result = computeFnfSettlement({
          proratedSalary: salary,
          leaveEncashment: leave,
          gratuity,
          noticeRecovery: notice,
          assetRecovery: asset,
          settlementTds: 0, // Invariant test for financial balance
        });

        // Invariant 1: Non-negativity
        assert.ok(
          result.netSettlement >= 0,
          `netSettlement was negative: ${result.netSettlement}`,
        );
        assert.ok(
          result.recoveryDemandAmount >= 0,
          `recoveryDemandAmount was negative: ${result.recoveryDemandAmount}`,
        );

        // Invariant 2: Mutual Exclusivity (Property 4)
        // netSettlement and recoveryDemandAmount are never both positive simultaneously
        assert.equal(
          Math.min(result.netSettlement, result.recoveryDemandAmount),
          0,
          `Mutual exclusivity violated: net=${result.netSettlement}, recovery=${result.recoveryDemandAmount}`,
        );

        // Invariant 3: Conservation Equation
        // netSettlement - recoveryDemandAmount === round2(totalEarnings - totalRecoveries)
        const expectedBalance = round2(
          result.totalEarnings - result.totalRecoveries,
        );
        const actualBalance = round2(
          result.netSettlement - result.recoveryDemandAmount,
        );
        assert.equal(
          actualBalance,
          expectedBalance,
          `Conservation failed: ${actualBalance} != ${expectedBalance}`,
        );

        return true;
      },
    ),
    { numRuns: 100 },
  );
});

test("F&F: isAlumniAccessActive window enforcement (Day 89 vs Day 91)", () => {
  const lwd = "2026-06-01";
  const lwdMs = new Date(lwd + "T00:00:00Z").getTime();
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Day 0 (LWD itself): active
  assert.equal(isAlumniAccessActive(lwd, 90, lwdMs), true);

  // Day 89: within 90-day window -> active
  const day89Ms = lwdMs + 89 * DAY_MS;
  assert.equal(isAlumniAccessActive(lwd, 90, day89Ms), true);

  // Day 90: last day of window -> active
  const day90Ms = lwdMs + 90 * DAY_MS;
  assert.equal(isAlumniAccessActive(lwd, 90, day90Ms), true);

  // Day 91: beyond 90-day window -> expired
  const day91Ms = lwdMs + 91 * DAY_MS;
  assert.equal(isAlumniAccessActive(lwd, 90, day91Ms), false);

  // Missing or null LWD -> false
  assert.equal(isAlumniAccessActive(null, 90), false);
  assert.equal(isAlumniAccessActive(undefined, 90), false);
  assert.equal(isAlumniAccessActive("invalid-date", 90), false);
});

test("F&F: Salary rules sparse inheritance resolves team basic percentage and standard days", () => {
  const rules = [
    {
      id: "org-rule",
      team_id: null,
      basic_percentage: 50,
      standard_days_per_period: 30,
    },
    {
      id: "eng-rule",
      team_id: "team-eng",
      basic_percentage: 60, // Custom basic wage structure
      standard_days_per_period: 26, // Custom standard days
    },
  ];

  const snapshot = buildSnapshot(rules as any);

  // General team employee uses org default
  const generalRule = ruleFor(snapshot, null);
  assert.equal(generalRule.basic_percentage, 50);
  assert.equal(generalRule.standard_days_per_period, 30);

  // Engineering employee inherits team override
  const engRule = ruleFor(snapshot, "team-eng");
  assert.equal(engRule.basic_percentage, 60);
  assert.equal(engRule.standard_days_per_period, 26);

  // Using team rule for F&F basic wage calculation
  const baseSalary = 100000;
  const engBasicWage = round2((baseSalary * engRule.basic_percentage) / 100);
  assert.equal(engBasicWage, 60000);

  // Standard days divisor from team rule
  const divisor = resolveDivisor({
    divisorType: "standard_days",
    standardDays: engRule.standard_days_per_period,
    calendarDaysInMonth: 30,
  });
  assert.equal(divisor, 26);
});
