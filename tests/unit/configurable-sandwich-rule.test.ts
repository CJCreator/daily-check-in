import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";
import { submitLeaveRequestRangeCore } from "../../src/lib/approvals.functions";
import { resolveLeaveRule } from "../../src/lib/leave-balance.server";
import {
  calculateLeaveWorkingDays,
  validateLeaveApplication,
} from "../../src/lib/leave-application";
import { computePayslip, type RuleParams } from "../../src/lib/payroll";

test("Sandwich Rule: pure helper calculateLeaveWorkingDays and validateLeaveApplication", () => {
  // Friday (2026-01-23) to Monday (2026-01-26) with Sat/Sun week-off
  const isWeekOff5Day = (iso: string) => {
    const day = new Date(iso + "T00:00:00Z").getUTCDay();
    return day === 0 || day === 6; // Sun = 0, Sat = 6
  };

  // Disabled: only Fri (23) and Mon (26) -> 2 days
  assert.equal(
    calculateLeaveWorkingDays(
      "2026-01-23",
      "2026-01-26",
      [],
      isWeekOff5Day,
      false,
    ),
    2,
  );

  // Enabled: Fri (23), Sat (24), Sun (25), Mon (26) -> 4 days
  assert.equal(
    calculateLeaveWorkingDays(
      "2026-01-23",
      "2026-01-26",
      [],
      isWeekOff5Day,
      true,
    ),
    4,
  );

  // validateLeaveApplication reflects sandwich working days count
  const validDisabled = validateLeaveApplication({
    startDate: "2026-01-23",
    endDate: "2026-01-26",
    codeId: "code-cl",
    holidays: [],
    isWeekOffDay: isWeekOff5Day,
    sandwichRuleEnabled: false,
  });
  assert.equal(validDisabled.workingDays, 2);

  const validEnabled = validateLeaveApplication({
    startDate: "2026-01-23",
    endDate: "2026-01-26",
    codeId: "code-cl",
    holidays: [],
    isWeekOffDay: isWeekOff5Day,
    sandwichRuleEnabled: true,
  });
  assert.equal(validEnabled.workingDays, 4);
});

test("Sandwich Rule: resolveLeaveRule extracts sandwich_rule_enabled with team override", () => {
  const rules = [
    {
      id: "rule-org",
      code_id: "code-cl",
      team_id: null,
      monthly_allowance: 1.5,
      annual_quota: 18,
      max_carry_forward: 3,
      requires_balance_check: true,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
    {
      id: "rule-team-eng",
      code_id: "code-cl",
      team_id: "team-eng",
      monthly_allowance: 1.5,
      annual_quota: 18,
      max_carry_forward: 3,
      requires_balance_check: true,
      policy_warning_threshold: null,
      sandwich_rule_enabled: true,
    },
  ];

  // Org default has sandwich disabled
  const orgResolved = resolveLeaveRule(rules, "code-cl", null);
  assert.equal(orgResolved?.sandwich_rule_enabled, false);

  // Team Eng has sandwich enabled
  const teamResolved = resolveLeaveRule(rules, "code-cl", "team-eng");
  assert.equal(teamResolved?.sandwich_rule_enabled, true);

  // Team Sales falls back to org default (disabled)
  const salesResolved = resolveLeaveRule(rules, "code-cl", "team-sales");
  assert.equal(salesResolved?.sandwich_rule_enabled, false);
});

test("Sandwich Rule: 5-day week pattern (Friday to Monday leave)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // Clear holidays so Monday Jan 26 is a standard working day for this 5-day test
  db.tables.company_holidays = [];

  // 1. Without sandwich rule (default)
  db.tables.leave_rules = [
    {
      id: "rule-cl",
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: null,
      monthly_allowance: 10,
      annual_quota: 30,
      max_carry_forward: 5,
      requires_balance_check: false,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
  ];

  // 2026-01-23 (Fri) to 2026-01-26 (Mon). Sat Jan 24 and Sun Jan 25 are week-offs.
  const resDisabled = await submitLeaveRequestRangeCore({
    startDate: "2026-01-23",
    endDate: "2026-01-26",
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Friday to Monday leave without sandwich",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });

  // Only Fri and Mon are generated (2 days)
  assert.equal(resDisabled.count, 2);
  const reqsDisabled = db.tables.leave_requests.filter((r) =>
    resDisabled.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsDisabled.map((r) => r.date).sort(), [
    "2026-01-23",
    "2026-01-26",
  ]);

  // Clean up requests and entries
  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];
  db.tables.leave_request_events = [];

  // 2. With sandwich rule enabled
  db.tables.leave_rules[0]!.sandwich_rule_enabled = true;

  const resEnabled = await submitLeaveRequestRangeCore({
    startDate: "2026-01-23",
    endDate: "2026-01-26",
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Friday to Monday leave with sandwich rule",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });

  // Intervening Sat and Sun are included -> 4 days
  assert.equal(resEnabled.count, 4);
  const reqsEnabled = db.tables.leave_requests.filter((r) =>
    resEnabled.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsEnabled.map((r) => r.date).sort(), [
    "2026-01-23",
    "2026-01-24",
    "2026-01-25",
    "2026-01-26",
  ]);

  // Verify attendance_entries are also created for all 4 dates
  const entries = db.tables.attendance_entries.filter(
    (e) => e.employee_id === TEST_IDS.employees.employee,
  );
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map((e) => e.date).sort(), [
    "2026-01-23",
    "2026-01-24",
    "2026-01-25",
    "2026-01-26",
  ]);

  // 3. Leading / Trailing week-offs are NOT deducted even when sandwich is enabled
  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];
  db.tables.leave_request_events = [];

  // Thu (2026-01-22) to Sun (2026-01-25): Trailing Sat/Sun are not sandwiched by another working leave day
  const resTrailing = await submitLeaveRequestRangeCore({
    startDate: "2026-01-22",
    endDate: "2026-01-25",
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Thu to Sun leave",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  // Only Thu (22) and Fri (23) deducted (2 days)
  assert.equal(resTrailing.count, 2);
  const reqsTrailing = db.tables.leave_requests.filter((r) =>
    resTrailing.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsTrailing.map((r) => r.date).sort(), [
    "2026-01-22",
    "2026-01-23",
  ]);
});

test("Sandwich Rule: 6-day week pattern (Saturday to Monday leave)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // Configure 6-day week for the employee's team (Sunday only week-off)
  const emp = db.tables.employees.find(
    (e) => e.id === TEST_IDS.employees.employee,
  )!;
  db.tables.salary_rules = [
    {
      id: "sr-6day",
      team_id: emp.team_id,
      week_off_pattern: "custom",
      custom_week_off_days: [0], // Sunday only
      standard_days_per_period: 26,
      cl_monthly_allowance: 10,
      late_arrivals_per_lop: 3,
      basic_percentage: 50,
      pt_amount: 200,
      pt_threshold_gross: 15000,
      max_cl_carry_forward: 5,
      pf_rate_percentage: 12,
      pf_wage_ceiling: 15000,
      esi_rate_percentage: 0.75,
      esi_wage_ceiling: 21000,
    },
  ];

  // 1. Without sandwich rule
  db.tables.leave_rules = [
    {
      id: "rule-cl",
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: null,
      monthly_allowance: 10,
      annual_quota: 30,
      max_carry_forward: 5,
      requires_balance_check: false,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
  ];

  // Saturday 2026-01-24 (working in 6-day week) to Monday 2026-01-26
  db.tables.company_holidays = [];

  const resDisabled = await submitLeaveRequestRangeCore({
    startDate: "2026-01-24", // Sat (working)
    endDate: "2026-01-26", // Mon (working)
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Sat to Mon 6-day week without sandwich",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  // Sunday excluded -> 2 days (Sat, Mon)
  assert.equal(resDisabled.count, 2);
  const reqsDisabled = db.tables.leave_requests.filter((r) =>
    resDisabled.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsDisabled.map((r) => r.date).sort(), [
    "2026-01-24",
    "2026-01-26",
  ]);

  // 2. With sandwich rule enabled
  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];
  db.tables.leave_request_events = [];
  db.tables.leave_rules[0]!.sandwich_rule_enabled = true;

  const resEnabled = await submitLeaveRequestRangeCore({
    startDate: "2026-01-24", // Sat (working)
    endDate: "2026-01-26", // Mon (working)
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Sat to Mon 6-day week with sandwich",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  // Intervening Sunday included -> 3 days (Sat, Sun, Mon)
  assert.equal(resEnabled.count, 3);
  const reqsEnabled = db.tables.leave_requests.filter((r) =>
    resEnabled.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsEnabled.map((r) => r.date).sort(), [
    "2026-01-24",
    "2026-01-25",
    "2026-01-26",
  ]);
});

test("Sandwich Rule: Company holiday pattern (mid-week and long weekend)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // Add Thursday 2026-02-12 as a company holiday
  db.tables.company_holidays = [
    {
      id: "hol-thu",
      date: "2026-02-12", // Thursday
      name: "Festival Holiday",
      is_optional: false,
      location_id: null,
    },
  ];

  // 1. Mid-week holiday: Wednesday (2026-02-11) to Friday (2026-02-13)
  // Disabled:
  db.tables.leave_rules = [
    {
      id: "rule-cl",
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: null,
      monthly_allowance: 10,
      annual_quota: 30,
      max_carry_forward: 5,
      requires_balance_check: false,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
  ];

  const resMidDisabled = await submitLeaveRequestRangeCore({
    startDate: "2026-02-11", // Wed (working)
    endDate: "2026-02-13", // Fri (working)
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Wed to Fri leave without sandwich",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  // Thursday holiday excluded -> 2 days (Wed, Fri)
  assert.equal(resMidDisabled.count, 2);

  // Enabled:
  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];
  db.tables.leave_request_events = [];
  db.tables.leave_rules[0]!.sandwich_rule_enabled = true;

  const resMidEnabled = await submitLeaveRequestRangeCore({
    startDate: "2026-02-11",
    endDate: "2026-02-13",
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Wed to Fri leave with sandwich",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  // Thursday holiday included -> 3 days (Wed, Thu, Fri)
  assert.equal(resMidEnabled.count, 3);
  const reqsMid = db.tables.leave_requests.filter((r) =>
    resMidEnabled.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsMid.map((r) => r.date).sort(), [
    "2026-02-11",
    "2026-02-12",
    "2026-02-13",
  ]);

  // 2. Long weekend: Friday (2026-01-23) to Tuesday (2026-01-27)
  // Sat Jan 24 (WO), Sun Jan 25 (WO), Mon Jan 26 (Republic Day holiday)
  db.tables.company_holidays = [
    {
      id: "hol-rep-day",
      date: "2026-01-26",
      name: "Republic Day",
      is_optional: false,
      location_id: null,
    },
  ];
  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];
  db.tables.leave_request_events = [];

  const resLongWeekend = await submitLeaveRequestRangeCore({
    startDate: "2026-01-23", // Fri (working)
    endDate: "2026-01-27", // Tue (working)
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Long weekend leave with sandwich rule",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  // Intervening Sat, Sun, Mon all included -> 5 days
  assert.equal(resLongWeekend.count, 5);
  const reqsLong = db.tables.leave_requests.filter((r) =>
    resLongWeekend.requestIds.includes(r.id),
  );
  assert.deepEqual(reqsLong.map((r) => r.date).sort(), [
    "2026-01-23",
    "2026-01-24",
    "2026-01-25",
    "2026-01-26",
    "2026-01-27",
  ]);
});

test("Sandwich Rule: Sparse team override behavior in application", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);
  const client = db.createClient();

  // Clear holidays so Monday Jan 26 is a standard working day
  db.tables.company_holidays = [];

  const emp = db.tables.employees.find(
    (e) => e.id === TEST_IDS.employees.employee,
  )!;

  // Org default has sandwich_rule_enabled = false
  // Team override for emp.team_id has sandwich_rule_enabled = true
  db.tables.leave_rules = [
    {
      id: "rule-org",
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: null,
      monthly_allowance: 10,
      annual_quota: 30,
      max_carry_forward: 5,
      requires_balance_check: false,
      policy_warning_threshold: null,
      sandwich_rule_enabled: false,
    },
    {
      id: "rule-team",
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: emp.team_id,
      monthly_allowance: 10,
      annual_quota: 30,
      max_carry_forward: 5,
      requires_balance_check: false,
      policy_warning_threshold: null,
      sandwich_rule_enabled: true,
    },
  ];

  // Employee in team gets sandwich rule (4 days)
  const resTeam = await submitLeaveRequestRangeCore({
    startDate: "2026-01-23", // Fri
    endDate: "2026-01-26", // Mon
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Team override test",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  assert.equal(resTeam.count, 4);

  // If we change employee team_id to another team or null, falls back to org (2 days)
  db.tables.leave_requests = [];
  db.tables.attendance_entries = [];
  db.tables.leave_request_events = [];
  emp.team_id = null;

  const resOrg = await submitLeaveRequestRangeCore({
    startDate: "2026-01-23", // Fri
    endDate: "2026-01-26", // Mon
    codeId: TEST_IDS.codes.requiresApproval,
    note: "Org fallback test",
    context: { supabase: client, userId: TEST_IDS.users.employee },
  });
  assert.equal(resOrg.count, 2);
});

test("Sandwich Rule: computePayslip balance evaluation and LOP conversion", () => {
  const rule = {
    standard_days_per_period: 30,
    cl_monthly_allowance: 1.5,
    late_arrivals_per_lop: 3,
  } as RuleParams;

  // Employee had 4 sandwich leave days approved in a 31-day month
  // 27 Present days + 4 Casual Leave days (Fri, Sat, Sun, Mon)
  const approvedCodesWithSandwich = [
    ...Array(27).fill("P"),
    "CL",
    "CL",
    "CL",
    "CL",
  ];

  // Scenario 1: Sufficient balance (available = 5 days) -> 0 Loss of Pay
  const slipFullBalance = computePayslip({
    approvedCodes: approvedCodesWithSandwich,
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    availableLeaveBalance: 5,
  });
  assert.equal(slipFullBalance.summary.casual_leave, 4);
  assert.equal(slipFullBalance.loss_of_pay_days, 0);
  assert.equal(slipFullBalance.payable_days, 31);
  assert.equal(slipFullBalance.gross_pay, 62000);

  // Scenario 2: Partial balance (available = 2 days) -> 2 days excess converts to LOP
  const slipPartialBalance = computePayslip({
    approvedCodes: approvedCodesWithSandwich,
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    availableLeaveBalance: 2,
  });
  assert.equal(slipPartialBalance.summary.casual_leave, 4);
  assert.equal(slipPartialBalance.loss_of_pay_days, 2);
  assert.equal(slipPartialBalance.payable_days, 29);

  // Scenario 3: Zero balance (available = 0 days) -> all 4 sandwich days convert to LOP
  const slipZeroBalance = computePayslip({
    approvedCodes: approvedCodesWithSandwich,
    scopedDays: 31,
    baseSalary: 62000,
    rule,
    availableLeaveBalance: 0,
  });
  assert.equal(slipZeroBalance.summary.casual_leave, 4);
  assert.equal(slipZeroBalance.loss_of_pay_days, 4);
  assert.equal(slipZeroBalance.payable_days, 27);
});
