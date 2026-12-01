import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import { calculateFnfDraftCore } from "@/lib/fnf.server";

/**
 * Fixes from the independent review of the final-settlement code: the exit cause on a first save,
 * the exit-month payslip inputs, credits of a locked exit-month run, self-settlement and the
 * separation payslip when the exit month was already paid.
 */

const EMP = TEST_IDS.employees.employee;
const HR = TEST_IDS.users.hrAdmin;
const HR2 = "usr-hr-confirmer";
const SET = "set-review";

function juneDays(until: number) {
  return Array.from(
    { length: until },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );
}

function seed(db: InMemoryTestDatabase, employee: Record<string, unknown> = {}) {
  db.tables.user_roles = [
    { id: "ur-hr", user_id: HR, role: "hr_admin" },
    { id: "ur-hr2", user_id: HR2, role: "hr_admin" },
  ];
  db.tables.employees = [
    {
      id: EMP,
      user_id: TEST_IDS.users.employee,
      name: "Leaving Person",
      active: true,
      team_id: null,
      location_id: null,
      join_date: "2019-01-01",
      base_salary: 40000,
      is_pf_eligible: false,
      pf_capped: true,
      is_esi_eligible: false,
      monthly_tds: 0,
      offboarding_status: "clearance_pending",
      ...employee,
    },
  ];
  db.tables.attendance_codes = [
    { id: "code-p", short_code: "P", payroll_treatment: "paid_working", is_encashable: false },
    { id: "code-pl", short_code: "PL", payroll_treatment: "paid_leave", is_encashable: true },
  ];
  db.tables.attendance_entries = juneDays(15).map((date, i) => ({
    id: `att-${i}`,
    employee_id: EMP,
    date,
    code_id: "code-p",
    approval_state: "approved",
    slot: "full_day",
  }));
  db.tables.salary_rules = [
    {
      id: "rule-default",
      team_id: null,
      basic_percentage: 50,
      standard_days_per_period: 26,
      pt_amount: 200,
      pt_threshold_gross: 15000,
      week_off_pattern: "sunday_only",
      custom_week_off_days: [],
    },
  ];
  db.tables.leave_balances = [];
  db.tables.fnf_settings = [];
  db.tables.fnf_clearances = [];
  db.tables.leave_requests = [];
  db.tables.company_holidays = [];
  db.tables.payroll_runs = [];
  db.tables.payslips = [];
  db.tables.fnf_settlements = [
    {
      id: SET,
      employee_id: EMP,
      status: "draft",
      resignation_date: "2026-05-17",
      last_working_day: "2026-06-15",
      notice_required_days: 30,
      notice_waived: false,
      gratuity_waived: false,
      exit_cause: null,
      settlement_tds: 0,
      gross_settlement: 0,
      net_settlement: 0,
      prepared_by_user_id: null,
    },
  ];
}

describe("Death or disability gratuity on the first save (finding 4)", () => {
  let db: InMemoryTestDatabase;
  let client: any;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient();
    // Two and a half years of service, high pay so the gratuity is taxed if not under the Act.
    seed(db, { join_date: "2024-01-01", base_salary: 300000 });
    // Earlier income this year (Form 12B), so the settlement sits in a taxed slab.
    db.tables.employee_previous_employer_income = [
      {
        employee_id: EMP,
        financial_year: "2026-27",
        previous_gross: 1800000,
        previous_tds: 100000,
        employer_name: "Earlier Co",
      },
    ];
  });

  it("uses the exit cause entered on the form, not the stored one", async () => {
    const before = await calculateFnfDraftCore(client, SET, {
      gratuityWaived: true,
    });
    const death = await calculateFnfDraftCore(client, SET, {
      gratuityWaived: true,
      exitCause: "death",
    });
    expect(death.gratuity_amount).toBe(before.gratuity_amount);
    expect(death.gratuity_amount).toBeGreaterThan(0);
    // Waived only: taxed in full. Death: under the Act, so (up to the limit) tax-free.
    expect(death.computed_tds).toBeLessThan(before.computed_tds);
  });

  it("null on the form clears a stored cause; undefined keeps it", async () => {
    db.tables.fnf_settlements[0].exit_cause = "disability";
    const stored = await calculateFnfDraftCore(client, SET, {
      gratuityWaived: true,
    });
    const cleared = await calculateFnfDraftCore(client, SET, {
      gratuityWaived: true,
      exitCause: null,
    });
    expect(cleared.computed_tds).toBeGreaterThan(stored.computed_tds);
  });
});

describe("Exit month already paid by a locked run: its one-time credits (finding 11)", () => {
  let db: InMemoryTestDatabase;
  let client: any;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient();
    seed(db, { base_salary: 200000 });
    db.tables.employee_previous_employer_income = [
      {
        employee_id: EMP,
        financial_year: "2026-27",
        previous_gross: 1800000,
        previous_tds: 100000,
        employer_name: "Earlier Co",
      },
    ];
    db.tables.leave_balances = [
      { id: "lb-pl", employee_id: EMP, code_id: "code-pl", year: 2026, accrued_days: 400, used_days: 0, carried_forward_days: 0 },
    ];
    db.tables.payroll_runs = [
      { id: "run-june", status: "finalized", period_start: "2026-06-01", period_end: "2026-06-30" },
    ];
    db.tables.payslips = [
      {
        id: "slip-june",
        payroll_run_id: "run-june",
        employee_id: EMP,
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        gross_pay: 200000,
        basic_wage: 100000,
        hra: 40000,
        deduction_pt: 200,
        deduction_tds: 0,
        disbursement_channel: "regular_cycle",
      },
    ];
    db.tables.payroll_one_time_lines = [];
  });

  it("counts the locked run's credits as income already paid", async () => {
    const without = await calculateFnfDraftCore(client, SET);
    expect(without.exit_month_already_paid).toBe(true);
    db.tables.payroll_one_time_lines = [
      {
        id: "otl-1",
        employee_id: EMP,
        payroll_run_id: "run-june",
        kind: "bonus",
        direction: "credit",
        amount: 500000,
        reason: "Joining bonus",
        source_run_id: null,
      },
    ];
    const withCredit = await calculateFnfDraftCore(client, SET);
    expect((withCredit.tds_basis as any).ytdGross).toBe(
      (without.tds_basis as any).ytdGross + 500000,
    );
    expect(withCredit.computed_tds).toBeGreaterThan(without.computed_tds);
  });

  it("a locked run ending before the month end (payroll cutoff) is counted once", async () => {
    db.tables.payroll_runs[0].period_start = "2026-05-26";
    db.tables.payroll_runs[0].period_end = "2026-06-25";
    db.tables.payslips[0].period_start = "2026-05-26";
    db.tables.payslips[0].period_end = "2026-06-25";
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.exit_month_already_paid).toBe(true);
    // Previous employer 18,00,000 + the locked slip 2,00,000, once.
    expect((draft.tds_basis as any).ytdGross).toBe(2000000);
  });
});
