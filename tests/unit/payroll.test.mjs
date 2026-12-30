import test from "node:test";
import assert from "node:assert/strict";

import { computePayslip as compute, DEFAULT_RULE } from "@/lib/payroll";

/** The real calculation, with one casual leave a month unless the test sets its own rule. */
const computePayslip = (input) =>
  compute({
    ...input,
    rule: { ...DEFAULT_RULE, cl_monthly_allowance: 1, ...input.rule },
  });

test("Full attendance with 22P, 4WO, 2PH, 2CL (with 2 allowance)", () => {
  const codes = [
    ...Array(22).fill("P"),
    ...Array(4).fill("WO"),
    ...Array(2).fill("PH"),
    ...Array(2).fill("CL"),
  ];
  const res = computePayslip({
    approvedCodes: codes,
    scopedDays: 30,
    baseSalary: 60000,
    availableLeaveBalance: 2,
  });

  assert.equal(res.loss_of_pay_days, 0);
  assert.equal(res.payable_days, 30);
  assert.equal(res.gross_pay, 60000);
});

test("Casual leave exceeding allowance docks payable days via LOP", () => {
  // 20P, 4WO, 2PH, 4CL (allowance is 1 -> excess 3)
  const codes = [
    ...Array(20).fill("P"),
    ...Array(4).fill("WO"),
    ...Array(2).fill("PH"),
    ...Array(4).fill("CL"),
  ];
  const res = computePayslip({
    approvedCodes: codes,
    scopedDays: 30,
    baseSalary: 30000,
    availableLeaveBalance: 1,
  });

  // 3 excess CL => LOP = 3
  assert.equal(res.loss_of_pay_days, 3);
  assert.equal(res.payable_days, 27);
  assert.equal(res.gross_pay, 27000);
});

test("Unmarked absence automatically counts as Loss of Pay", () => {
  // 25 marked days in a 30-day period
  const codes = [
    ...Array(19).fill("P"),
    ...Array(4).fill("WO"),
    ...Array(2).fill("PH"),
  ];
  const res = computePayslip({
    approvedCodes: codes,
    scopedDays: 30,
    baseSalary: 30000,
  });

  // 5 unmarked => absentDays = 5 => LOP = 5
  assert.equal(res.loss_of_pay_days, 5);
  assert.equal(res.payable_days, 25);
  assert.equal(res.gross_pay, 25000);
});

test("Late arrivals penalty docks 1 LOP day per 4 late arrivals", () => {
  const codes = [
    ...Array(26).fill("P"),
    ...Array(4).fill("LA"), // 4 late
  ];
  const res = computePayslip({
    approvedCodes: codes,
    scopedDays: 30,
    baseSalary: 30000,
  });

  // 4 LA = 1 late LOP day
  assert.equal(res.loss_of_pay_days, 1);
  assert.equal(res.payable_days, 29);
});

test("Statutory deductions: PF ceiling at 15k, ESI <= 21k, PT >= 15k", () => {
  const res = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 50000,
    isPfEligible: true,
    pfCapped: true,
    isEsiEligible: true,
    monthlyTds: 1200,
  });

  assert.equal(res.gross_pay, 50000);
  assert.equal(res.basic_wage, 25000); // 50%
  assert.equal(res.deduction_pf, 1800); // 12% capped at 15,000 wage
  assert.equal(res.deduction_esi, 0); // gross > 21,000 => exempt
  assert.equal(res.deduction_pt, 200); // gross >= 15,000
  assert.equal(res.deduction_tds, 1200);
  assert.equal(res.total_deductions, 3200);
  assert.equal(res.net_pay, 46800);
});

test("Low-wage earner below 21k qualifies for ESI", () => {
  const res = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 18000,
    isPfEligible: true,
    pfCapped: true,
    isEsiEligible: true,
    monthlyTds: 0,
  });

  assert.equal(res.gross_pay, 18000);
  assert.equal(res.basic_wage, 9000);
  assert.equal(res.deduction_pf, 1080); // 12% of 9000
  assert.equal(res.deduction_esi, 135); // 0.75% of 18000
  assert.equal(res.deduction_pt, 200);
  assert.equal(res.total_deductions, 1415);
  assert.equal(res.net_pay, 16585);
});
