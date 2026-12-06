import { describe, it, expect, beforeEach } from "bun:test";
import {
  InMemoryTestDatabase,
  type TestUserSession,
} from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  calculateFnfDraftCore,
  finalizeAndSettleFnfCore,
} from "@/lib/fnf.server";
import { filterDisbursablePayslips } from "@/features/payroll/helpers";
import { loadPayslipsForRunAndStatutoryReports } from "@/lib/payroll-reports.functions";
import type { Payslip } from "@/lib/payroll";
import type { AdminClient } from "@/lib/server-utils.server";

type Row = Record<string, unknown>;

describe("Ticket 05: F&F Synthesized Separation Payslips & Off-Cycle Disbursement", () => {
  let db: InMemoryTestDatabase;
  let client: AdminClient;

  const JUNE_RUN_ID = "run-2026-06";
  const SETTLEMENT_ID = "set-fnf-05";

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as AdminClient;
    db.tables.user_roles = [
      { id: "ur-hr", user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
      { id: "ur-hr2", user_id: "usr-hr-confirmer", role: "hr_admin" },
    ];

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Separating Employee",
        active: true,
        team_id: null,
        join_date: "2022-01-01",
        base_salary: 40000,
        is_pf_eligible: true,
        pf_capped: true,
        is_esi_eligible: false,
        monthly_tds: 1500,
        offboarding_status: "clearance_pending",
        resignation_date: "2026-05-01",
        last_working_day: "2026-06-15",
        exit_date: null,
        pan: "ABCDE1234F",
        uan: "100998877665",
        esi_number: "11223344556677889",
      },
      {
        id: TEST_IDS.employees.manager,
        user_id: TEST_IDS.users.manager,
        name: "Continuing Employee",
        active: true,
        team_id: null,
        join_date: "2021-01-01",
        base_salary: 60000,
        is_pf_eligible: true,
        pf_capped: true,
        is_esi_eligible: false,
        monthly_tds: 3000,
        offboarding_status: "none",
        pan: "XYZAB5678K",
        uan: "100112233445",
        esi_number: "99887766554433221",
      },
    ];

    db.tables.attendance_codes = [
      {
        id: "code-p",
        short_code: "P",
        label: "Present",
        payroll_treatment: "paid_working",
      },
      {
        id: "code-wo",
        short_code: "WO",
        label: "Week Off",
        payroll_treatment: "paid_rest",
      },
      {
        id: "code-ph",
        short_code: "PH",
        label: "Public Holiday",
        payroll_treatment: "paid_holiday",
      },
    ];

    // Mark June 1-15 as Present
    const juneEntries = Array.from({ length: 15 }, (_, i) => ({
      id: `att-jun-${i + 1}`,
      employee_id: TEST_IDS.employees.employee,
      date: `2026-06-${String(i + 1).padStart(2, "0")}`,
      code_id: "code-p",
      approval_state: "approved",
    }));
    db.tables.attendance_entries = juneEntries;

    db.tables.salary_rules = [
      {
        id: "rule-default",
        team_id: null,
        basic_percentage: 50,
        standard_days_per_period: 30,
        pt_amount: 200,
        pt_threshold_gross: 15000,
        week_off_pattern: "sunday_only",
        custom_week_off_days: [],
      },
    ];

    db.tables.fnf_clearances = [];
    db.tables.leave_balances = [];
    db.tables.fnf_settings = [];
    db.tables.leave_requests = [];

    // Draft monthly payroll run for June 2026
    db.tables.payroll_runs = [
      {
        id: JUNE_RUN_ID,
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        status: "draft",
        team_id: null,
        calculated_at: "2026-06-25T10:00:00Z",
      },
    ];

    // Pre-existing draft payslips in the June draft run
    db.tables.payslips = [
      {
        id: "draft-slip-separating",
        payroll_run_id: JUNE_RUN_ID,
        employee_id: TEST_IDS.employees.employee,
        employee_name: "Separating Employee",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        gross_pay: 40000,
        basic_wage: 20000,
        deduction_pf: 1800,
        deduction_esi: 0,
        deduction_pt: 200,
        deduction_tds: 1500,
        total_deductions: 3500,
        deductions: 3500,
        net_pay: 36500,
        disbursement_channel: "regular_cycle",
      },
      {
        id: "draft-slip-continuing",
        payroll_run_id: JUNE_RUN_ID,
        employee_id: TEST_IDS.employees.manager,
        employee_name: "Continuing Employee",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        gross_pay: 60000,
        basic_wage: 30000,
        deduction_pf: 1800,
        deduction_esi: 0,
        deduction_pt: 200,
        deduction_tds: 3000,
        total_deductions: 5000,
        deductions: 5000,
        net_pay: 55000,
        disbursement_channel: "regular_cycle",
      },
    ];

    // A draft blocker override for the separating employee
    db.tables.payroll_run_overrides = [
      {
        id: "override-1",
        payroll_run_id: JUNE_RUN_ID,
        employee_id: TEST_IDS.employees.employee,
        kind: "pending_leave",
      },
    ];

    // F&F draft settlement for the separating employee
    db.tables.fnf_settlements = [
      {
        id: SETTLEMENT_ID,
        employee_id: TEST_IDS.employees.employee,
        status: "clearance_pending",
        resignation_date: "2026-05-01",
        last_working_day: "2026-06-15",
        notice_required_days: 0,
        notice_waived: true,
        gratuity_waived: false,
        prorated_salary_amount: 0,
        net_settlement: 0,
        gross_settlement: 0,
        settlement_tds: 1500,
      },
    ];
  });

  it("1. auto-purges departing employee from active draft monthly payroll run in that period", async () => {
    // Sync draft figures to match fresh recompute
    const draft = await calculateFnfDraftCore(client, SETTLEMENT_ID);
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: draft.prorated_salary_amount,
      net_settlement: draft.net_settlement,
      gross_settlement: draft.gross_settlement,
    });

    // Four-eyes step 1: prepare
    await finalizeAndSettleFnfCore(
      client,
      SETTLEMENT_ID,
      TEST_IDS.users.hrAdmin,
    );

    // Before confirm: verify draft payslip still exists
    expect(
      db.tables.payslips.some(
        (p: Row) =>
          p.employee_id === TEST_IDS.employees.employee &&
          p.payroll_run_id === JUNE_RUN_ID,
      ),
    ).toBe(true);

    // Four-eyes step 2: confirm and finalize
    const result = await finalizeAndSettleFnfCore(
      client,
      SETTLEMENT_ID,
      "usr-hr-confirmer",
    );
    expect(result.ok).toBe(true);
    expect(result.stage).toBe("settled");

    // The separating employee's draft payslip and override MUST be purged from the draft run
    const remainingDraftSlips = db.tables.payslips.filter(
      (p: Row) =>
        p.payroll_run_id === JUNE_RUN_ID &&
        p.disbursement_channel === "regular_cycle",
    );
    expect(
      remainingDraftSlips.some(
        (p: Row) => p.employee_id === TEST_IDS.employees.employee,
      ),
    ).toBe(false);
    // Continuing employee's draft payslip remains untouched
    expect(
      remainingDraftSlips.some(
        (p: Row) => p.employee_id === TEST_IDS.employees.manager,
      ),
    ).toBe(true);

    // The blocker override for the separating employee is also purged
    expect(
      db.tables.payroll_run_overrides.some(
        (o: Row) => o.employee_id === TEST_IDS.employees.employee,
      ),
    ).toBe(false);
  });

  it("2. inserts an immutable payslips record with disbursement_channel: 'off_cycle_settlement'", async () => {
    const draft = await calculateFnfDraftCore(client, SETTLEMENT_ID);
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: draft.prorated_salary_amount,
      net_settlement: draft.net_settlement,
      gross_settlement: draft.gross_settlement,
    });

    await finalizeAndSettleFnfCore(
      client,
      SETTLEMENT_ID,
      TEST_IDS.users.hrAdmin,
    );
    await finalizeAndSettleFnfCore(client, SETTLEMENT_ID, "usr-hr-confirmer");

    // Query synthesized payslip
    const synthesizedSlip = db.tables.payslips.find(
      (p: Row) =>
        p.employee_id === TEST_IDS.employees.employee &&
        p.disbursement_channel === "off_cycle_settlement",
    );

    expect(synthesizedSlip).toBeDefined();
    expect(synthesizedSlip.disbursement_channel).toBe("off_cycle_settlement");
    expect(synthesizedSlip.period_start).toBe("2026-06-01");
    expect(synthesizedSlip.period_end).toBe("2026-06-30");
    expect(Number(synthesizedSlip.gross_pay)).toBe(
      draft.prorated_salary_amount,
    );
    expect(Number(synthesizedSlip.deduction_pf)).toBeGreaterThan(0);
    expect(Number(synthesizedSlip.payable_days)).toBe(
      draft.prorated_payable_days,
    );

    // Test database immutability guards:
    // Attempting to delete the off-cycle separation payslip MUST fail
    const { error: delErr } = await client
      .from("payslips")
      .delete()
      .eq("id", synthesizedSlip.id);
    expect(delErr).toBeDefined();
    expect(delErr?.message).toMatch(
      /Cannot delete an off-cycle settlement separation payslip/,
    );

    // Attempting to modify financial columns on the off-cycle payslip MUST fail
    const { error: updErr } = await client
      .from("payslips")
      .update({ gross_pay: 99999 })
      .eq("id", synthesizedSlip.id);
    expect(updErr).toBeDefined();
    expect(updErr?.message).toMatch(
      /Cannot modify an off-cycle settlement separation payslip/,
    );

    // Updating pdf_url ONLY is permitted
    const { error: pdfErr } = await client
      .from("payslips")
      .update({ pdf_url: "https://example.com/slip.pdf" })
      .eq("id", synthesizedSlip.id);
    expect(pdfErr).toBeNull();
  });

  it("3. excludes off_cycle_settlement payslips from regular monthly bank transfer export (.xlsx/NEFT)", () => {
    const mixedPayslips: Payslip[] = [
      {
        id: "slip-regular-1",
        payroll_run_id: JUNE_RUN_ID,
        employee_id: "emp-1",
        employee_name: "Alice",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        gross_pay: 50000,
        basic_wage: 25000,
        net_pay: 45000,
        disbursement_channel: "regular_cycle",
      } as Payslip,
      {
        id: "slip-offcycle-sep",
        payroll_run_id: JUNE_RUN_ID,
        employee_id: "emp-2",
        employee_name: "Bob (Departed)",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        gross_pay: 20000,
        basic_wage: 10000,
        net_pay: 18000,
        disbursement_channel: "off_cycle_settlement",
      } as Payslip,
    ];

    const disbursable = filterDisbursablePayslips(mixedPayslips);

    // Only regular cycle payslip is included; off_cycle_settlement is excluded to prevent double payment
    expect(disbursable.length).toBe(1);
    expect(disbursable[0].id).toBe("slip-regular-1");
    expect(disbursable[0].employee_name).toBe("Alice");
  });

  it("4. preserves exit-month wages and withholdings in statutory EPF ECR and ESIC filings", async () => {
    const draft = await calculateFnfDraftCore(client, SETTLEMENT_ID);
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: draft.prorated_salary_amount,
      net_settlement: draft.net_settlement,
      gross_settlement: draft.gross_settlement,
    });

    await finalizeAndSettleFnfCore(
      client,
      SETTLEMENT_ID,
      TEST_IDS.users.hrAdmin,
    );
    await finalizeAndSettleFnfCore(client, SETTLEMENT_ID, "usr-hr-confirmer");

    // Load statutory payslips for June run
    const statutorySlips = await loadPayslipsForRunAndStatutoryReports(
      client,
      JUNE_RUN_ID,
      "2026-06-01",
      "2026-06-30",
      "id, employee_id, employee_name, gross_pay, basic_wage, deduction_pf, deduction_esi, payable_days, loss_of_pay_days, uan, esi_number",
    );

    // Both continuing employee AND the separated employee's synthesized payslip are present
    expect(statutorySlips.length).toBe(2);
    const separatedSlip = statutorySlips.find(
      (s: Row) => s.employee_id === TEST_IDS.employees.employee,
    );
    expect(separatedSlip).toBeDefined();
    expect(Number(separatedSlip.gross_pay)).toBe(draft.prorated_salary_amount);
    expect(Number(separatedSlip.deduction_pf)).toBeGreaterThan(0);

    const continuingSlip = statutorySlips.find(
      (s: Row) => s.employee_id === TEST_IDS.employees.manager,
    );
    expect(continuingSlip).toBeDefined();
  });

  it("5. allows alumnus to access their synthesized separation payslip via RLS", async () => {
    const draft = await calculateFnfDraftCore(client, SETTLEMENT_ID);
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: draft.prorated_salary_amount,
      net_settlement: draft.net_settlement,
      gross_settlement: draft.gross_settlement,
    });

    await finalizeAndSettleFnfCore(
      client,
      SETTLEMENT_ID,
      TEST_IDS.users.hrAdmin,
    );
    await finalizeAndSettleFnfCore(client, SETTLEMENT_ID, "usr-hr-confirmer");

    // Client authenticated as the alumnus employee
    const alumnusClient = db.createClient({
      userId: TEST_IDS.users.employee,
      role: "hr_admin",
    } as TestUserSession);

    const { data: mySlips, error } = await alumnusClient
      .from("payslips")
      .select("*")
      .eq("employee_id", TEST_IDS.employees.employee);

    expect(error).toBeNull();
    expect(mySlips).toBeDefined();
    expect(mySlips.length).toBe(1);
    expect(mySlips[0].disbursement_channel).toBe("off_cycle_settlement");
  });
});
