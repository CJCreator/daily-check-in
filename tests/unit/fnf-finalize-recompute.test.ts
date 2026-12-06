import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  normalizeFnfSettingsInput,
  normalizeInitiateOffboardingInput,
} from "@/lib/fnf.functions";
import {
  calculateFnfDraftCore,
  finalizeAndSettleFnfCore,
  previewFnfDraftCore,
  upsertOffboardingSettlementCore,
} from "@/lib/fnf.server";

/** The in-memory fixture stands in for the service-role client these cores take. */
type TestClient = Parameters<typeof calculateFnfDraftCore>[0];

/**
 * F46: editing an fnf_clearances row after the draft was saved used to have
 * no effect on finalize — the stored draft numbers were trusted as-is, so a
 * stale net could be settled. finalizeAndSettleFnfCore now recomputes from
 * current inputs and refuses to finalize if that disagrees with what's
 * stored, forcing an explicit re-draft.
 */
describe("F46: finalize recomputes and refuses a stale settlement", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;

  const JUNE_DAYS = Array.from(
    { length: 15 },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as TestClient;
    db.tables.user_roles = [
      { id: "ur-hr", user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
      { id: "ur-hr2", user_id: "usr-hr-confirmer", role: "hr_admin" },
    ];

    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: null,
        join_date: "2020-01-01",
        base_salary: 30000,
        is_pf_eligible: false,
        is_esi_eligible: false,
        monthly_tds: 0,
        offboarding_status: "clearance_pending",
        resignation_date: "2026-04-01",
        last_working_day: "2026-06-15",
        exit_date: null,
      },
    ];

    db.tables.attendance_codes = [
      {
        id: "code-p",
        short_code: "P",
        label: "Present",
        payroll_treatment: "paid_working",
      },
    ];

    db.tables.attendance_entries = JUNE_DAYS.map((date, i) => ({
      id: `entry-${i}`,
      employee_id: TEST_IDS.employees.employee,
      date,
      code_id: "code-p",
      approval_state: "approved",
    }));

    db.tables.fnf_clearances = [
      {
        id: "clear-1",
        settlement_id: "set-1",
        status: "cleared",
        checkpoint_name: "IT Asset Return",
        recovery_amount: 0,
      },
    ];

    db.tables.leave_balances = [];
    db.tables.fnf_settings = [];
    db.tables.payroll_runs = [];
    db.tables.payslips = [];
    db.tables.leave_requests = [];

    db.tables.fnf_settlements = [
      {
        id: "set-1",
        employee_id: TEST_IDS.employees.employee,
        status: "clearance_pending",
        resignation_date: "2026-04-01",
        last_working_day: "2026-06-15",
        notice_required_days: 0,
        notice_waived: true,
        gratuity_waived: false,
        prorated_salary_amount: 0,
        net_settlement: 0,
        gross_settlement: 0,
      },
    ];
  });

  it("finalizes cleanly when the stored draft matches a fresh recompute", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    // D11: the preparer's call only records the preparer.
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).resolves.toEqual(expect.objectContaining({ stage: "prepared" }));
    expect(db.tables.fnf_settlements.find((s) => s.id === "set-1").status).toBe(
      "clearance_pending",
    );

    // A different HR or Admin user confirms and settles.
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", "usr-hr-confirmer"),
    ).resolves.toEqual(expect.objectContaining({ ok: true, stage: "settled" }));

    expect(db.tables.fnf_settlements.find((s) => s.id === "set-1").status).toBe(
      "settled",
    );
    // D6: settling opens the alumni window; the login is banned later by the
    // alumni-expiry job, not here.
    expect(db.bannedUserIds?.has(TEST_IDS.users.employee)).toBeFalsy();
    const emp = db.tables.employees.find(
      (e) => e.id === TEST_IDS.employees.employee,
    );
    expect(emp.offboarding_status).toBe("alumni");
    expect(Date.parse(emp.alumni_access_until)).toBeGreaterThan(Date.now());
  });

  it("refuses to finalize once a clearance changes after the draft was saved", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    // A clearance's recovery amount is edited (e.g. a damaged laptop found
    // during handover) without re-drafting the settlement.
    db.tables.fnf_clearances[0].recovery_amount = 5000;

    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/no longer matches what current inputs compute/);

    // Refused, so nothing was locked or archived.
    expect(db.tables.fnf_settlements.find((s) => s.id === "set-1").status).toBe(
      "clearance_pending",
    );
  });

  it("refuses to confirm by the same user who prepared it", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    await finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin);
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/cannot confirm it. A different HR or Admin user/);
    expect(db.tables.fnf_settlements.find((s) => s.id === "set-1").status).toBe(
      "clearance_pending",
    );
  });

  it("refuses to prepare without a signed-in user", async () => {
    const calculated = await calculateFnfDraftCore(client, "set-1");
    Object.assign(db.tables.fnf_settlements[0], {
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
    });

    await expect(finalizeAndSettleFnfCore(client, "set-1")).rejects.toThrow(
      /Sign in to finalize/,
    );
  });
});

/**
 * REM-019: F&F money defects found while extracting the settlement logic.
 * Each block below names the finding it covers (SRV-xx).
 */
describe("REM-019: F&F money fixes", () => {
  const EMP = TEST_IDS.employees.employee;
  let db: InMemoryTestDatabase;
  let client: TestClient;

  // Exit month June 2026, last working day Monday 15 June. Weekends 6-7 and 13-14.
  const JUNE_WEEKDAYS_TO_LWD = [
    "2026-06-01",
    "2026-06-02",
    "2026-06-03",
    "2026-06-04",
    "2026-06-05",
    "2026-06-08",
    "2026-06-09",
    "2026-06-10",
    "2026-06-11",
    "2026-06-12",
    "2026-06-15",
  ];

  function seedSettlement(
    settlementOverrides: Record<string, unknown> = {},
    employeeOverrides: Record<string, unknown> = {},
  ) {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as TestClient;
    db.tables.user_roles = [
      { id: "ur-hr", user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
      { id: "ur-hr2", user_id: "usr-hr-confirmer", role: "hr_admin" },
    ];

    db.tables.employees = [
      {
        id: EMP,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: null,
        location_id: null,
        join_date: "2020-01-01",
        base_salary: 30000,
        is_pf_eligible: false,
        is_esi_eligible: false,
        monthly_tds: 0,
        offboarding_status: "clearance_pending",
        resignation_date: "2026-06-01",
        last_working_day: "2026-06-15",
        exit_date: null,
        ...employeeOverrides,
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
        label: "Week off",
        payroll_treatment: "paid_non_working",
      },
      {
        id: "code-ph",
        short_code: "PH",
        label: "Holiday",
        payroll_treatment: "paid_non_working",
      },
    ];
    db.tables.attendance_entries = [];
    db.tables.company_holidays = [];
    db.tables.fnf_clearances = [
      {
        id: "clear-1",
        settlement_id: "set-1",
        status: "cleared",
        checkpoint_name: "IT Asset Return",
        recovery_amount: 0,
      },
    ];
    db.tables.leave_balances = [];
    db.tables.fnf_settings = [];
    db.tables.payroll_runs = [];
    db.tables.payslips = [];
    db.tables.leave_requests = [];
    db.tables.fnf_settlements = [
      {
        id: "set-1",
        employee_id: EMP,
        status: "clearance_pending",
        resignation_date: "2026-06-01",
        last_working_day: "2026-06-15",
        notice_required_days: 60,
        notice_waived: false,
        gratuity_waived: false,
        prorated_salary_amount: 0,
        net_settlement: 0,
        gross_settlement: 0,
        ...settlementOverrides,
      },
    ];
  }

  function storeDraft(figures: Record<string, unknown>) {
    Object.assign(db.tables.fnf_settlements[0], figures);
  }

  it("SRV-01: a first draft that waives notice prices the recovery at zero", async () => {
    seedSettlement();
    const notWaived = await calculateFnfDraftCore(client, "set-1");
    expect(notWaived.notice_recovery_amount).toBeGreaterThan(0);

    const waived = await calculateFnfDraftCore(client, "set-1", {
      noticeWaived: true,
    });
    expect(waived.notice_waived).toBe(true);
    expect(waived.notice_recovery_amount).toBe(0);
    expect(waived.net_settlement).toBeGreaterThan(notWaived.net_settlement);
  });

  it("SRV-01: a gratuity tenure waiver entered on the form is priced in the same save", async () => {
    // Joined about one year before the last working day: under the 5-year minimum.
    seedSettlement({}, { join_date: "2025-06-01" });
    const notWaived = await calculateFnfDraftCore(client, "set-1");
    expect(notWaived.gratuity_amount).toBe(0);

    const waived = await calculateFnfDraftCore(client, "set-1", {
      gratuityWaived: true,
    });
    expect(waived.gratuity_waived).toBe(true);
    expect(waived.gratuity_amount).toBeGreaterThan(0);
  });

  it("SRV-02: an explicit settlement_tds override is subtracted from net_settlement", async () => {
    seedSettlement({ notice_required_days: 0 }, { monthly_tds: 500 });
    const base = await calculateFnfDraftCore(client, "set-1");
    expect(base.settlement_tds).toBe(500);

    const withOverride = await calculateFnfDraftCore(client, "set-1", {
      settlementTds: 1000,
    });
    expect(withOverride.settlement_tds).toBe(1000);
    expect(withOverride.gross_settlement).toBe(base.gross_settlement);
    expect(withOverride.net_settlement).toBe(
      Math.max(0, base.gross_settlement - 1000),
    );
  });

  it("SRV-02: finalize refuses a draft whose stored TDS is not reflected in its net", async () => {
    seedSettlement();
    const calculated = await calculateFnfDraftCore(client, "set-1");
    storeDraft({
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
      // HR stored a TDS override, but the stored net was computed without it.
      settlement_tds: 1000,
    });

    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/no longer matches what current inputs compute/);
  });

  it("SRV-02: finalize accepts a draft whose net already reflects the stored TDS", async () => {
    seedSettlement();
    const calculated = await calculateFnfDraftCore(client, "set-1", {
      settlementTds: 1000,
    });
    storeDraft({
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
      settlement_tds: calculated.settlement_tds,
    });

    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).resolves.toEqual(expect.objectContaining({ stage: "prepared" }));
  });

  it("SRV-03: unmarked weekends in the exit month are week-offs, not Loss of Pay", async () => {
    seedSettlement();
    db.tables.attendance_entries = JUNE_WEEKDAYS_TO_LWD.map((date, i) => ({
      id: `entry-${i}`,
      employee_id: EMP,
      date,
      code_id: "code-p",
      approval_state: "approved",
    }));

    const calculated = await calculateFnfDraftCore(client, "set-1");
    // 11 marked weekdays plus 4 unmarked weekend days (implicit WO), all payable.
    expect(calculated.prorated_payable_days).toBe(15);
  });

  it("SRV-03: a company holiday in the exit month is paid, as in payroll", async () => {
    seedSettlement();
    db.tables.company_holidays = [
      { date: "2026-06-10", location_id: null, is_optional: false },
    ];
    db.tables.attendance_entries = JUNE_WEEKDAYS_TO_LWD.filter(
      (d) => d !== "2026-06-10",
    ).map((date, i) => ({
      id: `entry-${i}`,
      employee_id: EMP,
      date,
      code_id: "code-p",
      approval_state: "approved",
    }));

    const calculated = await calculateFnfDraftCore(client, "set-1");
    expect(calculated.prorated_payable_days).toBe(15);
  });

  it("SRV-07: an explicit 0-day contractual notice is kept, not replaced by the default", async () => {
    seedSettlement({ notice_required_days: 0, notice_waived: false });
    const calculated = await calculateFnfDraftCore(client, "set-1");
    expect(calculated.required_notice_days).toBe(0);
    expect(calculated.notice_recovery_amount).toBe(0);
  });

  it("SRV-07: initiateOffboarding accepts a 0-day notice period", () => {
    const out = normalizeInitiateOffboardingInput({
      employee_id: EMP,
      resignation_date: "2026-06-01",
      last_working_day: "2026-06-15",
      notice_period_days: 0,
    });
    expect(out.notice_period_days).toBe(0);
  });

  it("SRV-07: the default notice days setting may be saved as 0, and defaults to 60 when absent", () => {
    expect(
      normalizeFnfSettingsInput({ default_notice_days: 0 }).default_notice_days,
    ).toBe(0);
    expect(normalizeFnfSettingsInput({}).default_notice_days).toBe(60);
  });

  it("SRV-28: re-running initiateOffboarding clears prepared_by_user_id", async () => {
    seedSettlement({ prepared_by_user_id: "usr-preparer" });
    await upsertOffboardingSettlementCore(client, {
      employee_id: EMP,
      resignation_date: "2026-06-01",
      last_working_day: "2026-06-20",
      exit_reason: null,
      notice_period_days: 60,
    });
    const row = db.tables.fnf_settlements.find((s) => s.employee_id === EMP);
    expect(row.last_working_day).toBe("2026-06-20");
    expect(row.prepared_by_user_id).toBeNull();
  });

  /** Every exit-month weekday up to the LWD is marked present, so the gross is well above any TDS used here. */
  function markExitMonthPresent() {
    db.tables.attendance_entries = JUNE_WEEKDAYS_TO_LWD.map((date, i) => ({
      id: `entry-${i}`,
      employee_id: EMP,
      date,
      code_id: "code-p",
      approval_state: "approved",
    }));
  }

  it("REM-019 review 3: the preview after a saved TDS override shows the override, not the monthly TDS", async () => {
    seedSettlement({ notice_required_days: 0 }, { monthly_tds: 500 });
    markExitMonthPresent();
    // What the draft save stores when HR enters a TDS override of 1000.
    const saved = await calculateFnfDraftCore(client, "set-1", {
      settlementTds: 1000,
    });
    storeDraft({
      prorated_salary_amount: saved.prorated_salary_amount,
      net_settlement: saved.net_settlement,
      gross_settlement: saved.gross_settlement,
      settlement_tds: 1000,
    });

    const preview = await previewFnfDraftCore(client, "set-1");
    expect(preview.settlement_tds).toBe(1000);
    // Wave 4 item 2: the exit month's employee PF, ESI and PT are withheld as well as TDS.
    const statutory = preview.statutory_deductions;
    expect(preview.net_settlement).toBe(
      Math.max(
        0,
        Math.round((preview.gross_settlement - statutory - 1000) * 100) / 100,
      ),
    );
    expect(preview.net_settlement).not.toBe(
      Math.max(
        0,
        Math.round((preview.gross_settlement - statutory - 500) * 100) / 100,
      ),
    );
  });

  it("REM-019 review 4: finalize refuses when the stored gross settlement no longer matches", async () => {
    seedSettlement({ notice_required_days: 0 });
    markExitMonthPresent();
    const calculated = await calculateFnfDraftCore(client, "set-1");
    storeDraft({
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement + 1,
    });
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/gross settlement no longer matches/);
  });

  it("REM-019 review 4: finalize refuses when the stored gratuity no longer matches", async () => {
    // Joined 2020: eligible for gratuity, so the gratuity figure is non-zero.
    seedSettlement({ notice_required_days: 0 });
    markExitMonthPresent();
    const calculated = await calculateFnfDraftCore(client, "set-1");
    expect(calculated.gratuity_amount).toBeGreaterThan(0);
    storeDraft({
      prorated_salary_amount: calculated.prorated_salary_amount,
      net_settlement: calculated.net_settlement,
      gross_settlement: calculated.gross_settlement,
      gratuity_amount: 0,
    });
    await expect(
      finalizeAndSettleFnfCore(client, "set-1", TEST_IDS.users.hrAdmin),
    ).rejects.toThrow(/gratuity no longer matches/);
  });

  it("REM-019 review 2: blank or invalid default notice days become the 60-day default, and an explicit 0 is kept", () => {
    const blank = "" as unknown as number;
    const invalid = "abc" as unknown as number;
    expect(
      normalizeFnfSettingsInput({ default_notice_days: blank })
        .default_notice_days,
    ).toBe(60);
    expect(
      normalizeFnfSettingsInput({ default_notice_days: invalid })
        .default_notice_days,
    ).toBe(60);
    expect(
      normalizeFnfSettingsInput({ default_notice_days: 0 }).default_notice_days,
    ).toBe(0);
  });

  it("REM-019 review 2: blank or invalid notice period on initiate becomes 60 days, and an explicit 0 is kept", () => {
    const base = {
      employee_id: EMP,
      resignation_date: "2026-06-01",
      last_working_day: "2026-06-15",
    };
    const blank = "" as unknown as number;
    const invalid = "abc" as unknown as number;
    expect(
      normalizeInitiateOffboardingInput({ ...base, notice_period_days: blank })
        .notice_period_days,
    ).toBe(60);
    expect(
      normalizeInitiateOffboardingInput({
        ...base,
        notice_period_days: invalid,
      }).notice_period_days,
    ).toBe(60);
    expect(
      normalizeInitiateOffboardingInput({ ...base, notice_period_days: 0 })
        .notice_period_days,
    ).toBe(0);
  });
});
