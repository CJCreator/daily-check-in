import test from "node:test";
import assert from "node:assert/strict";

import {
  computePayslip,
  DEFAULT_RULE,
  type RuleParams,
  type Payslip,
} from "../../src/lib/payroll";
import { round2 } from "../../src/lib/fnf";
import { type WorkSession } from "../../src/lib/worktime";
import { renderPayslipPdf } from "../../src/lib/payroll.server";
import { extractPdfText } from "../../src/lib/pdf.server";
import { buildPayrollRegisterGrid } from "../../src/features/payroll/helpers";

test("Ticket 03: Overtime rate calculation using industrial hourly rate formula (Base / 208) * multiplier * hours", () => {
  const baseSalary = 52000;
  // 52,000 / 208 = 250 / hr
  // default multiplier = 2.0 -> 500 / hr
  // 10 approved OT hours -> 5,000 allowance

  const result = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    overtimeHours: 10,
  });

  assert.equal(result.overtime_hours, 10);
  assert.equal(result.overtime_allowance, 5000);
  assert.equal(result.gross_pay, 57000); // 52000 base + 5000 overtime

  // Custom multiplier (e.g., 1.5x)
  const customRule: RuleParams = {
    ...DEFAULT_RULE,
    ot_multiplier: 1.5,
  };
  const resultCustom = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: customRule,
    fullPeriod: true,
    overtimeHours: 10,
  });
  // 250 * 1.5 * 10 = 3,750
  assert.equal(resultCustom.overtime_allowance, 3750);
  assert.equal(resultCustom.gross_pay, 55750);

  // Fractional hours and 2-decimal paise rounding
  // Base 35,000 / 208 = 168.26923...
  // 168.26923... * 2.0 * 7.5 hrs = 2524.03846... -> round2 = 2524.04
  const resultFractional = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: 35000,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    overtimeHours: 7.5,
  });
  assert.equal(resultFractional.overtime_hours, 7.5);
  assert.equal(resultFractional.overtime_allowance, 2524.04);
  assert.equal(resultFractional.gross_pay, 37524.04);
});

test("Ticket 03: computePayslip extracts approved overtime hours from period work sessions", () => {
  const baseSalary = 52000;
  // Daily threshold is 9.0 hours.
  // 5 days of 11-hour shifts (660 mins net) = 2.0 hours OT per day = 10.0 hours OT total
  const sessions: WorkSession[] = [
    {
      id: "s1",
      employee_id: "e1",
      date: "2026-04-06",
      check_in_at: "2026-04-06T09:00:00.000Z",
      check_out_at: "2026-04-06T20:00:00.000Z",
      auto_checked_out: false,
      worked_minutes: 660,
      break_minutes: 0,
      note: null,
    },
    {
      id: "s2",
      employee_id: "e1",
      date: "2026-04-07",
      check_in_at: "2026-04-07T09:00:00.000Z",
      check_out_at: "2026-04-07T20:00:00.000Z",
      auto_checked_out: false,
      worked_minutes: 660,
      break_minutes: 0,
      note: null,
    },
    {
      id: "s3",
      employee_id: "e1",
      date: "2026-04-08",
      check_in_at: "2026-04-08T09:00:00.000Z",
      check_out_at: "2026-04-08T20:00:00.000Z",
      auto_checked_out: false,
      worked_minutes: 660,
      break_minutes: 0,
      note: null,
    },
    {
      id: "s4",
      employee_id: "e1",
      date: "2026-04-09",
      check_in_at: "2026-04-09T09:00:00.000Z",
      check_out_at: "2026-04-09T20:00:00.000Z",
      auto_checked_out: false,
      worked_minutes: 660,
      break_minutes: 0,
      note: null,
    },
    {
      id: "s5",
      employee_id: "e1",
      date: "2026-04-10",
      check_in_at: "2026-04-10T09:00:00.000Z",
      check_out_at: "2026-04-10T20:00:00.000Z",
      auto_checked_out: false,
      worked_minutes: 660,
      break_minutes: 0,
      note: null,
    },
  ];

  const result = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    workSessions: sessions,
  });

  assert.equal(result.overtime_hours, 10);
  assert.equal(result.overtime_allowance, 5000);
  assert.equal(result.gross_pay, 57000);
});

test("Ticket 03: Statutory EPF exemption - Overtime Allowance is statutorily excluded from Basic Wages for EPF calculations", () => {
  const baseSalary = 52000;
  // Without overtime:
  const withoutOt = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isPfEligible: true,
    pfCapped: false, // Uncapped PF to observe exact wage basis
  });

  // Basic Wage = 50% of base salary = 26,000
  assert.equal(withoutOt.gross_pay, 52000);
  assert.equal(withoutOt.basic_wage, 26000);
  assert.equal(withoutOt.deduction_pf, round2(26000 * 0.12)); // 3,120

  // With 10 approved OT hours -> 5,000 allowance:
  const withOt = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isPfEligible: true,
    pfCapped: false,
    overtimeHours: 10,
  });

  // Gross Pay includes Overtime Allowance (52,000 + 5,000 = 57,000)
  assert.equal(withOt.gross_pay, 57000);
  assert.equal(withOt.overtime_allowance, 5000);

  // CRITICAL STATUTORY REQUIREMENT: Basic Wage must EXCLUDE Overtime Allowance.
  // If Overtime were wrongly included, basic wage would be 50% of 57,000 = 28,500.
  // Instead, Basic Wage remains exactly 26,000!
  assert.equal(withOt.basic_wage, 26000);

  // Consequently, PF deduction remains exactly 12% of 26,000 = 3,120 (NOT 12% of 28,500 = 3,420)
  assert.equal(withOt.deduction_pf, 3120);
  assert.equal(withOt.deduction_pf, withoutOt.deduction_pf);

  // Capped PF scenario (ceiling 15,000)
  const cappedPf = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isPfEligible: true,
    pfCapped: true,
    overtimeHours: 10,
  });
  assert.equal(cappedPf.deduction_pf, 1800); // 12% of 15,000
});

test("Ticket 03: Statutory ESIC inclusion - Overtime Allowance is included in Gross Pay for ESIC withholdings", () => {
  // Scenario A: Gross Pay remains within ESIC threshold of ₹21,000
  const baseSalary = 18000;

  // Without overtime: Gross = 18,000
  const withoutOt = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isEsiEligible: true,
  });
  assert.equal(withoutOt.gross_pay, 18000);
  assert.equal(withoutOt.deduction_esi, round2(18000 * 0.0075)); // 135.00

  // With 10h overtime: OT allowance = (18000 / 208) * 2 * 10 = 1,730.77
  // Gross = 18000 + 1730.77 = 19,730.77 (still <= 21,000)
  const withOt = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isEsiEligible: true,
    overtimeHours: 10,
  });
  assert.equal(withOt.gross_pay, 19730.77);
  assert.equal(withOt.overtime_allowance, 1730.77);
  // CRITICAL STATUTORY REQUIREMENT: ESIC is computed on the entire Gross Pay (19,730.77 * 0.75% = 147.98, rounded up to 148)
  assert.equal(withOt.deduction_esi, 148);
  assert.ok(withOt.deduction_esi > withoutOt.deduction_esi);

  // Scenario B: Overtime pushes Gross Pay above ESIC statutory ceiling of ₹21,000
  const nearCeilingBase = 20000;
  const noOtCeiling = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: nearCeilingBase,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isEsiEligible: true,
  });
  // 20,000 <= 21,000 -> eligible for ESI
  assert.equal(noOtCeiling.gross_pay, 20000);
  assert.equal(noOtCeiling.deduction_esi, 150.0);

  // With 15h overtime: OT allowance = (20000 / 208) * 2 * 15 = 2,884.62
  // Gross = 22,884.62 > 21,000 threshold
  const pushedOverCeiling = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary: nearCeilingBase,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    isEsiEligible: true,
    overtimeHours: 15,
  });
  assert.equal(pushedOverCeiling.gross_pay, 22884.62);
  // Exceeds ceiling -> ESI deduction is 0
  assert.equal(pushedOverCeiling.deduction_esi, 0);
});

test("Ticket 03: Itemizes Overtime Allowance on payslip breakdown and balances earnings components", () => {
  const baseSalary = 50000;
  const res = computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    overtimeHours: 10.4, // 50,000 / 208 * 2.0 * 10.4 = 5,000
  });

  assert.equal(res.overtime_hours, 10.4);
  assert.equal(res.overtime_allowance, 5000);
  assert.equal(res.base_salary, 50000);
  assert.equal(res.gross_pay, 55000);
  assert.equal(res.basic_wage, 25000); // 50% of 50,000
  assert.equal(res.hra, 10000); // 40% of 25,000
  assert.equal(res.special_allowance, 15000); // 50,000 - 25,000 - 10,000

  // Total earnings components sum up to gross_pay
  assert.equal(
    res.basic_wage + res.hra + res.special_allowance + res.overtime_allowance,
    res.gross_pay,
  );

  // Net pay = gross_pay - total_deductions
  assert.equal(res.net_pay, round2(res.gross_pay - res.total_deductions));
});

test("Ticket 03: PDF generation itemizes Overtime Allowance under Earnings", async () => {
  const samplePayslip: Payslip = {
    id: "p1",
    payroll_run_id: "r1",
    employee_id: "e1",
    employee_name: "Rahul Verma",
    period_start: "2026-04-01",
    period_end: "2026-04-30",
    pan: "ABCDE1234F",
    uan: "100200300400",
    esi_number: null,
    pdf_url: null,
    created_at: "2026-05-01T00:00:00Z",
    present_days: 22,
    paid_holidays: 2,
    week_offs: 6,
    on_duty_wfh_days: 0,
    comp_off_days: 0,
    casual_leave_days: 0,
    late_arrivals: 0,
    loss_of_pay_days: 0,
    payable_days: 30,
    base_salary: 52000,
    gross_pay: 57000,
    basic_wage: 26000,
    hra: 10400,
    special_allowance: 15600,
    overtime_hours: 10,
    overtime_allowance: 5000,
    deduction_pf: 1800,
    deduction_esi: 0,
    deduction_pt: 200,
    deduction_tds: 3000,
    deduction_other: 0,
    total_deductions: 5000,
    deductions: 5000,
    net_pay: 52000,
  };

  const pdfBytes = await renderPayslipPdf(
    samplePayslip,
    "Engineering",
    null,
    DEFAULT_RULE,
  );
  assert.ok(pdfBytes.byteLength > 0);

  const text = extractPdfText(pdfBytes);
  assert.ok(text.includes("Earnings"));
  assert.ok(text.includes("Overtime Allowance"));
  assert.ok(text.includes("5,000.00"));
});

test("Ticket 03: Payroll register export itemizes Overtime Hours and Overtime Allowance columns", () => {
  const samplePayslip: Payslip = {
    id: "p1",
    payroll_run_id: "r1",
    employee_id: "e1",
    employee_name: "Anita Desai",
    period_start: "2026-04-01",
    period_end: "2026-04-30",
    pan: "XYZAB5678C",
    uan: "100999888777",
    esi_number: "31009988776655443",
    pdf_url: null,
    created_at: "2026-05-01T00:00:00Z",
    present_days: 22,
    paid_holidays: 2,
    week_offs: 6,
    on_duty_wfh_days: 0,
    comp_off_days: 0,
    casual_leave_days: 0,
    late_arrivals: 0,
    loss_of_pay_days: 0,
    payable_days: 30,
    base_salary: 41600,
    gross_pay: 45600,
    basic_wage: 20800,
    hra: 8320,
    special_allowance: 12480,
    overtime_hours: 10,
    overtime_allowance: 4000,
    deduction_pf: 1800,
    deduction_esi: 0,
    deduction_pt: 200,
    deduction_tds: 2000,
    deduction_other: 0,
    total_deductions: 4000,
    deductions: 4000,
    net_pay: 41600,
  };

  const { header, dataRows } = buildPayrollRegisterGrid([samplePayslip]);

  // Assert headers include Overtime Hours and Overtime Allowance
  const otHoursColIdx = header.indexOf("Overtime Hours");
  const otAllowanceColIdx = header.indexOf("Overtime Allowance");

  assert.ok(
    otHoursColIdx !== -1,
    "Overtime Hours column must be present in payroll register export",
  );
  assert.ok(
    otAllowanceColIdx !== -1,
    "Overtime Allowance column must be present in payroll register export",
  );

  // Assert row data matches
  const row = dataRows[0]!;
  assert.equal(row[otHoursColIdx], 10);
  assert.equal(row[otAllowanceColIdx], 4000);
});
