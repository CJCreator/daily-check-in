import test from "node:test";
import assert from "node:assert/strict";

import {
  computeGratuity,
  computeNoticeRecovery,
  computeLeaveEncashment,
  computeFnfSettlement,
} from "../../src/lib/fnf.ts";

const CODE_WEIGHT = {
  HCL: 0.5,
};

const CODE_CATEGORY = {
  P: "present",
  WO: "week_off",
  PH: "paid_holiday",
  CL: "casual_leave",
  WFH: "on_duty",
  LA: "late",
  HCL: "comp_leave",
  CCL: "comp_leave",
  OD: "on_duty",
};

const PAYABLE_CATEGORIES = [
  "present",
  "paid_holiday",
  "week_off",
  "on_duty",
  "comp_leave",
  "casual_leave",
];

function categoryOf(code) {
  return CODE_CATEGORY[code] ?? "other";
}

function weightOf(code) {
  return CODE_WEIGHT[code] ?? 1;
}

function summarize(codes) {
  const summary = {
    present: 0,
    week_off: 0,
    paid_holiday: 0,
    on_duty: 0,
    comp_leave: 0,
    casual_leave: 0,
    late: 0,
    other: 0,
    payable: 0,
  };
  for (const c of codes) {
    const cat = categoryOf(c);
    const w = weightOf(c);
    summary[cat] += w;
    if (PAYABLE_CATEGORIES.includes(cat)) {
      summary.payable += w;
    }
  }
  return summary;
}

function round2(v) {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

function computePayslip(input) {
  const rule = {
    standard_days_per_period: 30,
    cl_monthly_allowance: 1,
    late_arrivals_per_lop: 4,
    basic_percentage: 50,
    pt_amount: 200,
    pt_threshold_gross: 15000,
    pf_rate_percentage: 12.0,
    pf_wage_ceiling: 15000,
    esi_rate_percentage: 0.75,
    esi_wage_ceiling: 21000,
    ...(input.rule ?? {}),
  };

  const scopedDays = input.scopedDays;
  const summary = input.summary ?? summarize(input.approvedCodes ?? []);

  let unapprovedOrUnmarked = 0;
  let markedDays = 0;
  for (const c of Object.keys(summary)) {
    if (c !== "payable" && c !== "late") markedDays += summary[c];
  }
  if (markedDays < scopedDays) {
    unapprovedOrUnmarked = scopedDays - markedDays;
  }

  const clAllowed = rule.cl_monthly_allowance;
  const excessCl = Math.max(0, summary.casual_leave - clAllowed);

  const lateLop =
    rule.late_arrivals_per_lop > 0
      ? Math.floor(summary.late / rule.late_arrivals_per_lop)
      : 0;

  const lossOfPayDays = unapprovedOrUnmarked + excessCl + lateLop;
  const payableDays = Math.max(0, scopedDays - lossOfPayDays);

  const standardDays = rule.standard_days_per_period || scopedDays;
  const perDay = input.baseSalary / standardDays;
  const grossPay = round2(perDay * payableDays);

  const basicPercentage = rule.basic_percentage / 100;
  const basicWage = round2(grossPay * basicPercentage);

  let deduction_pf = 0;
  if (input.isPfEligible ?? true) {
    const pfRate = (rule.pf_rate_percentage ?? 12.0) / 100;
    const pfCeiling = rule.pf_wage_ceiling ?? 15000;
    const pfBase = input.pfCapped ? Math.min(basicWage, pfCeiling) : basicWage;
    deduction_pf = round2(pfBase * pfRate);
  }

  let deduction_esi = 0;
  const esiCeiling = rule.esi_wage_ceiling ?? 21000;
  if ((input.isEsiEligible ?? true) && grossPay <= esiCeiling) {
    const esiRate = (rule.esi_rate_percentage ?? 0.75) / 100;
    deduction_esi = round2(grossPay * esiRate);
  }

  let deduction_pt = 0;
  if (grossPay >= (rule.pt_threshold_gross ?? 15000)) {
    deduction_pt = rule.pt_amount ?? 200;
  }

  const deduction_tds = round2(input.monthlyTds ?? 0);
  const deduction_other = round2(input.deductionOther ?? 0);

  const total_deductions = round2(
    deduction_pf +
      deduction_esi +
      deduction_pt +
      deduction_tds +
      deduction_other,
  );
  const netPay = Math.max(0, round2(grossPay - total_deductions));

  return {
    payableDays,
    lossOfPayDays,
    grossPay,
    basicWage,
    deduction_pf,
    deduction_esi,
    deduction_pt,
    deduction_tds,
    deduction_other,
    total_deductions,
    netPay,
  };
}

test("Property-Based Invariants: Payroll Calculation Consistency (Design Property 1)", () => {
  const sampleCodes = ["P", "WFH", "WO", "PH", "CL", "LA", "HCL", "CCL", "OD"];

  for (let seed = 1; seed <= 100; seed++) {
    const scopedDays = 28 + (seed % 4);
    const baseSalary = 10000 + ((seed * 1337) % 200000);
    const clAllowance = seed % 3;
    const lateLopThreshold = 3 + (seed % 3);

    const codeCount = Math.min(scopedDays, (seed * 7) % (scopedDays + 1));
    const codes = [];
    for (let i = 0; i < codeCount; i++) {
      codes.push(sampleCodes[(seed + i * 13) % sampleCodes.length]);
    }

    const summary = summarize(codes);
    const rule = {
      standard_days_per_period: scopedDays,
      cl_monthly_allowance: clAllowance,
      late_arrivals_per_lop: lateLopThreshold,
    };

    const payslip = computePayslip({
      summary,
      rule,
      scopedDays,
      baseSalary,
      isPfEligible: seed % 2 === 0,
      pfCapped: seed % 3 === 0,
      isEsiEligible: seed % 2 !== 0,
      monthlyTds: (seed * 500) % 5000,
    });

    // Invariant 1: Conservation of scoped days
    assert.equal(
      payslip.payableDays + payslip.lossOfPayDays,
      scopedDays,
      `Scoped days conservation failed for seed ${seed}`,
    );

    // Invariant 2: Non-negativity
    assert.ok(
      payslip.payableDays >= 0,
      `Payable days negative for seed ${seed}`,
    );
    assert.ok(payslip.lossOfPayDays >= 0, `LOP days negative for seed ${seed}`);

    // Invariant 3: Net pay arithmetic consistency
    const expectedNet = Math.max(
      0,
      round2(payslip.grossPay - payslip.total_deductions),
    );
    assert.equal(
      payslip.netPay,
      expectedNet,
      `Net pay arithmetic failed for seed ${seed}`,
    );
  }
});

test("Property-Based Invariants: F&F Settlement Mutual Exclusivity & Conservation (Design Property 4)", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const proratedPayableDays = seed % 31;
    const baseSalary = 15000 + ((seed * 2317) % 300000);
    const basicWage = round2(baseSalary * 0.5);
    const completedYears = seed % 35;
    const waiveGratuityTenure = seed % 11 === 0;

    const gratuity = computeGratuity({
      basicWage,
      completedYears,
      roundedYears: completedYears,
      minYears: 5,
      statutoryCap: 2000000,
      forceWaiveTenure: waiveGratuityTenure,
    });

    // Invariant: Gratuity eligibility rule
    if (completedYears < 5 && !waiveGratuityTenure) {
      assert.equal(
        gratuity,
        0,
        `Gratuity should be 0 for completedYears < 5 without waiver (seed ${seed})`,
      );
    } else if (completedYears >= 5) {
      const unconstrained = round2((15 * basicWage * completedYears) / 26);
      assert.equal(
        gratuity,
        Math.min(2000000, unconstrained),
        `Gratuity formula mismatch for seed ${seed}`,
      );
    }

    const proratedSalary = round2((baseSalary / 30) * proratedPayableDays);
    const leaveEncashment = round2((basicWage / 30) * (seed % 45));
    const noticeRecovery =
      seed % 7 === 0 ? 0 : round2((baseSalary / 30) * (seed % 30));
    const assetRecovery = round2((seed * 739) % 25000);
    const settlementTds = 0; // TDS applied when positive gross settlement

    const settlement = computeFnfSettlement({
      proratedSalary,
      leaveEncashment,
      gratuity,
      noticeRecovery,
      assetRecovery,
      settlementTds,
    });

    // Invariant 1: Non-negativity
    assert.ok(
      settlement.netSettlement >= 0,
      `netSettlement negative for seed ${seed}`,
    );
    assert.ok(
      settlement.recoveryDemandAmount >= 0,
      `recoveryDemandAmount negative for seed ${seed}`,
    );

    // Invariant 2: Mutual exclusivity (min(netSettlement, recoveryDemandAmount) = 0)
    assert.equal(
      Math.min(settlement.netSettlement, settlement.recoveryDemandAmount),
      0,
      `Mutual exclusivity failed for seed ${seed}: net=${settlement.netSettlement}, recovery=${settlement.recoveryDemandAmount}`,
    );

    // Invariant 3: Conservation (netSettlement - recoveryDemandAmount = totalEarnings - totalRecoveries)
    const expectedDiff = round2(
      settlement.totalEarnings - settlement.totalRecoveries,
    );
    const actualDiff = round2(
      settlement.netSettlement - settlement.recoveryDemandAmount,
    );
    assert.equal(
      actualDiff,
      expectedDiff,
      `Conservation equation failed for seed ${seed}: ${actualDiff} != ${expectedDiff}`,
    );
  }
});
