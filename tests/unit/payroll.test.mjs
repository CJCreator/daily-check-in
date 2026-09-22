import test from "node:test";
import assert from "node:assert/strict";

// Mirroring the exact functions from src/lib/attendance.ts and src/lib/payroll.ts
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
    max_cl_carry_forward: 3,
    ...input.rule,
  };

  const summary = summarize(input.approvedCodes);
  const markedDays = input.approvedCodes.reduce(
    (total, c) => total + weightOf(c),
    0,
  );
  const absentDays = Math.max(0, round2(input.scopedDays - markedDays));

  const clAllowance =
    input.availableLeaveBalance !== undefined
      ? input.availableLeaveBalance
      : rule.cl_monthly_allowance;
  const casualExcess = Math.max(0, round2(summary.casual_leave - clAllowance));
  const lateLop = Math.floor(
    summary.late / Math.max(1, rule.late_arrivals_per_lop),
  );

  const lossOfPay = round2(absentDays + casualExcess + lateLop);
  const payable = Math.max(0, round2(input.scopedDays - lossOfPay));

  const baseSalary = round2(input.baseSalary || 0);
  const perDay = baseSalary / Math.max(1, rule.standard_days_per_period);
  const gross = round2(perDay * payable);
  const basicWage = round2((gross * (rule.basic_percentage || 50)) / 100);

  let autoPf = 0;
  if (input.isPfEligible !== false) {
    const pfWage =
      input.pfCapped !== false ? Math.min(basicWage, 15000) : basicWage;
    autoPf = round2(pfWage * 0.12);
  }

  let autoEsi = 0;
  if (input.isEsiEligible !== false && gross <= 21000) {
    autoEsi = round2(gross * 0.0075);
  }

  let autoPt = 0;
  if (gross >= rule.pt_threshold_gross) {
    autoPt = round2(rule.pt_amount);
  }

  const autoTds = round2(input.monthlyTds ?? 0);
  const totalDeductions = round2(autoPf + autoEsi + autoPt + autoTds);
  const netPay = round2(gross - totalDeductions);

  return {
    summary,
    loss_of_pay_days: lossOfPay,
    payable_days: payable,
    gross_pay: gross,
    basic_wage: basicWage,
    deduction_pf: autoPf,
    deduction_esi: autoEsi,
    deduction_pt: autoPt,
    deduction_tds: autoTds,
    total_deductions: totalDeductions,
    net_pay: netPay,
  };
}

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
