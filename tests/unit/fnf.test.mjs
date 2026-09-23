import test from "node:test";
import assert from "node:assert/strict";

import {
  computeCompletedYears,
  computeGratuity,
  resolveDivisor,
  computeLeaveEncashment,
  computeNoticeShortfall,
  computeNoticeRecovery,
  computeFnfSettlement,
} from "../../src/lib/fnf.ts";

test("Completed years calculation: honors statutory rounding for > 6 months in final year (F32/D11: roundedYears only, never eligibility)", () => {
  // Join: 2020-01-01, Exit: 2025-01-01 (exact 5.0 years) -> 5 years
  assert.equal(
    computeCompletedYears("2020-01-01", "2025-01-01").roundedYears,
    5,
  );

  // Join: 2020-01-01, Exit: 2024-04-01 (4 years, 3 months -> <180 days) -> 4 years
  assert.equal(
    computeCompletedYears("2020-01-01", "2024-04-01").roundedYears,
    4,
  );

  // Join: 2020-01-01, Exit: 2024-09-01 (4 years, 8 months -> >180 days) -> rounds up to 5 years,
  // but D11 says that rounding is for the amount only: the exact completedYears stays < 5.
  const r = computeCompletedYears("2020-01-01", "2024-09-01");
  assert.equal(r.roundedYears, 5);
  assert.ok(r.completedYears > 4 && r.completedYears < 5);
});

test("Statutory gratuity: enforces 5-year tenure threshold, 15/26 formula, and statutory cap", () => {
  const basic = 40000;

  // Tenure 4 years (< 5 years) without waiver -> ₹0
  assert.equal(
    computeGratuity({
      basicWage: basic,
      completedYears: 4,
      roundedYears: 4,
      minYears: 5,
    }),
    0,
  );

  // Tenure 4 years with explicit HR waiver -> (15 * 40000 * 4) / 26 = 92,307.69
  const waivedGratuity = computeGratuity({
    basicWage: basic,
    completedYears: 4,
    roundedYears: 4,
    minYears: 5,
    forceWaiveTenure: true,
  });
  assert.equal(waivedGratuity, 92307.69);

  // Tenure 6 years (>= 5 years) -> (15 * 40000 * 6) / 26 = 138,461.54
  const standardGratuity = computeGratuity({
    basicWage: basic,
    completedYears: 6,
    roundedYears: 6,
    minYears: 5,
  });
  assert.equal(standardGratuity, 138461.54);

  // Executive high earner: Basic = ₹5,00,000, 30 years -> (15 * 500000 * 30)/26 = ₹86,53,846.15 -> Capped at ₹20,00,000
  const cappedGratuity = computeGratuity({
    basicWage: 500000,
    completedYears: 30,
    roundedYears: 30,
    minYears: 5,
    statutoryCap: 2000000,
  });
  assert.equal(cappedGratuity, 2000000);
});

test("Leave encashment: computes daily rate from selected wage basis and divisor", () => {
  // 15 days unavailed leave, Basic = ₹30,000, Divisor = 30 -> 15 * (30000/30) = ₹15,000
  const encashment = computeLeaveEncashment({
    encashedDays: 15,
    wageBasisAmount: 30000,
    divisor: 30,
  });
  assert.equal(encashment, 15000);

  // 10 days unavailed leave, Gross = ₹52,000, Divisor = 26 -> 10 * (52000/26) = ₹20,000
  const encashment26 = computeLeaveEncashment({
    encashedDays: 10,
    wageBasisAmount: 52000,
    divisor: 26,
  });
  assert.equal(encashment26, 20000);
});

test("Notice period shortfall and recovery: calculation and waiver toggle", () => {
  // Required: 60 days, Served: 20 days -> Shortfall = 40 days
  assert.equal(computeNoticeShortfall(60, 20), 40);

  // Shortfall 40 days, Gross = ₹60,000, Divisor = 30 -> 40 * (60000/30) = ₹80,000
  const recovery = computeNoticeRecovery({
    grossSalary: 60000,
    shortfallDays: 40,
    divisor: 30,
    waived: false,
  });
  assert.equal(recovery, 80000);

  // With HR waiver enabled -> ₹0
  const waivedRecovery = computeNoticeRecovery({
    grossSalary: 60000,
    shortfallDays: 40,
    divisor: 30,
    waived: true,
  });
  assert.equal(waivedRecovery, 0);
});

test("F&F settlement deficit handling: negative balance floors at ₹0.00 and generates formal recovery demand", () => {
  // Scenario A: Standard positive payout
  // Prorated Salary: ₹25,000, Encashment: ₹10,000, Gratuity: ₹50,000 -> Total Earnings: ₹85,000
  // Notice Recovery: ₹15,000, Asset Recovery: ₹5,000 -> Total Recoveries: ₹20,000
  // Gross: ₹65,000, TDS: ₹5,000 -> Net: ₹60,000
  const normalResult = computeFnfSettlement({
    proratedSalary: 25000,
    leaveEncashment: 10000,
    gratuity: 50000,
    noticeRecovery: 15000,
    assetRecovery: 5000,
    settlementTds: 5000,
  });
  assert.equal(normalResult.totalEarnings, 85000);
  assert.equal(normalResult.totalRecoveries, 20000);
  assert.equal(normalResult.grossSettlement, 65000);
  assert.equal(normalResult.netSettlement, 60000);
  assert.equal(normalResult.recoveryDemandAmount, 0);

  // Scenario B: Deficit where recoveries exceed earnings
  // Prorated Salary: ₹15,000, Encashment: ₹5,000, Gratuity: ₹0 -> Total Earnings: ₹20,000
  // Notice Recovery: ₹45,000, Asset Recovery: ₹10,000 -> Total Recoveries: ₹55,000
  // Deficit = ₹35,000 -> Net settlement must be ₹0.00, Recovery Demand = ₹35,000
  const deficitResult = computeFnfSettlement({
    proratedSalary: 15000,
    leaveEncashment: 5000,
    gratuity: 0,
    noticeRecovery: 45000,
    assetRecovery: 10000,
    settlementTds: 0,
  });
  assert.equal(deficitResult.totalEarnings, 20000);
  assert.equal(deficitResult.totalRecoveries, 55000);
  assert.equal(deficitResult.grossSettlement, 0);
  assert.equal(deficitResult.netSettlement, 0);
  assert.equal(deficitResult.recoveryDemandAmount, 35000);
});
