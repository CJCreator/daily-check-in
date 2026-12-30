import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  computeFnfSettlement,
  finalDuesDeadline,
  isEncashableCode,
  isFinalDuesOverdue,
  noticeDivisorType,
  round2,
  settlementTaxableLumpSums,
} from "@/lib/fnf";
import {
  alertOverdueFnfSettlementsCore,
  buildSeparationPayslip,
  calculateFnfDraftCore,
  DRAFT_FIGURES,
  finalizeAndSettleFnfCore,
  FNF_OVERDUE_NOTIFICATION,
  listOverdueFnfSettlementsCore,
  previewFnfDraftCore,
  upsertOffboardingSettlementCore,
} from "@/lib/fnf.server";

/** The client the F&F core functions take (the service-role client type). */
type AdminClient = Parameters<typeof finalizeAndSettleFnfCore>[0];

/**
 * Wave 4 item 2: settlement TDS from the tax engine, Encashable Leave Types, the notice-pay
 * divisor, exit-month attendance awaiting approval, the Final Dues Deadline, statutory withholding
 * (PF, ESI, PT), one-time lines and re-offboarding after a Rehire.
 */

const EMP = TEST_IDS.employees.employee;
const HR = TEST_IDS.users.hrAdmin;
const HR2 = "usr-hr-confirmer";
const SET = "set-w4-2";

function juneDays(until: number) {
  return Array.from(
    { length: until },
    (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
  );
}

function seed(
  db: InMemoryTestDatabase,
  employee: Record<string, unknown> = {},
) {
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
      is_pf_eligible: true,
      pf_capped: true,
      is_esi_eligible: false,
      monthly_tds: 0,
      offboarding_status: "clearance_pending",
      ...employee,
    },
  ];
  db.tables.attendance_codes = [
    {
      id: "code-p",
      short_code: "P",
      payroll_treatment: "paid_working",
      is_encashable: false,
    },
    {
      id: "code-pl",
      short_code: "PL",
      payroll_treatment: "paid_leave",
      is_encashable: true,
    },
    {
      id: "code-cl",
      short_code: "CL",
      payroll_treatment: "paid_leave",
      is_encashable: false,
    },
  ];
  db.tables.attendance_entries = juneDays(15).map((date, i) => ({
    id: `att-${i}`,
    employee_id: EMP,
    date,
    code_id: "code-p",
    approval_state: "approved",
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
  db.tables.leave_balances = [
    {
      id: "lb-pl",
      employee_id: EMP,
      code_id: "code-pl",
      year: 2026,
      accrued_days: 10,
      used_days: 0,
      carried_forward_days: 0,
    },
    {
      id: "lb-cl",
      employee_id: EMP,
      code_id: "code-cl",
      year: 2026,
      accrued_days: 6,
      used_days: 1,
      carried_forward_days: 0,
    },
  ];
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
      settlement_tds: 0,
      gross_settlement: 0,
      net_settlement: 0,
      prepared_by_user_id: null,
    },
  ];
}

async function storeDraft(client: AdminClient, db: InMemoryTestDatabase) {
  const draft = await calculateFnfDraftCore(client, SET);
  const row = db.tables.fnf_settlements.find((s) => s.id === SET);
  for (const { column, computed } of DRAFT_FIGURES)
    row[column] = (draft as Record<string, unknown>)[computed];
  return draft;
}

describe("Final Dues Deadline", () => {
  const weekend = (d: string) => {
    const day = new Date(`${d}T00:00:00Z`).getUTCDay();
    return day === 0 || day === 6;
  };

  it("is the Exit Date plus 2 working days, skipping week-offs and holidays", () => {
    // Thu 2026-06-11 -> Fri 12, (Sat, Sun skipped) Mon 15.
    expect(finalDuesDeadline("2026-06-11", weekend)).toBe("2026-06-15");
    // A holiday on Mon 15 pushes it to Tue 16.
    expect(
      finalDuesDeadline("2026-06-11", (d) => weekend(d) || d === "2026-06-15"),
    ).toBe("2026-06-16");
    // Plain weekdays: Mon -> Wed.
    expect(finalDuesDeadline("2026-06-01", weekend)).toBe("2026-06-03");
  });

  it("is overdue only after the deadline and only while not finalised", () => {
    expect(isFinalDuesOverdue("2026-06-17", "2026-06-17", "draft")).toBe(false);
    expect(isFinalDuesOverdue("2026-06-17", "2026-06-18", "draft")).toBe(true);
    expect(isFinalDuesOverdue("2026-06-17", "2026-06-18", "settled")).toBe(
      false,
    );
    expect(isFinalDuesOverdue(null, "2026-06-18", "draft")).toBe(false);
  });

  it("is computed for a settlement, skipping the employee's week-offs and location holidays", async () => {
    const db = new InMemoryTestDatabase();
    const client: AdminClient = db.createSupabaseClient();
    seed(db);
    // LWD Mon 2026-06-15; Tue 16 is a company holiday; Sunday-only week-off.
    db.tables.company_holidays = [
      { id: "h1", date: "2026-06-16", location_id: null, is_optional: false },
    ];
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.final_dues_deadline).toBe("2026-06-18");
  });

  it("is stored when the exit is recorded, and HR is alerted once a day when it is overdue", async () => {
    const db = new InMemoryTestDatabase();
    const client: AdminClient = db.createSupabaseClient();
    seed(db);
    db.tables.fnf_settlements = [];
    const { id } = await upsertOffboardingSettlementCore(client, {
      employee_id: EMP,
      resignation_date: "2026-05-17",
      last_working_day: "2026-06-13", // Saturday
      exit_reason: null,
      notice_period_days: 30,
    });
    const row = db.tables.fnf_settlements.find((s) => s.id === id);
    // Sat 13 -> Mon 15, Tue 16 (Sunday is the week-off).
    expect(row.final_dues_deadline).toBe("2026-06-16");

    expect(
      await listOverdueFnfSettlementsCore(client, "2026-06-16"),
    ).toHaveLength(0);
    const overdue = await listOverdueFnfSettlementsCore(client, "2026-06-17");
    expect(overdue.map((o) => o.settlementId)).toEqual([id]);

    db.tables.notifications = [];
    expect(await alertOverdueFnfSettlementsCore(client, "2026-06-17")).toBe(1);
    const sent = db.tables.notifications.filter(
      (n) => n.type === FNF_OVERDUE_NOTIFICATION,
    );
    expect(sent.map((n) => n.user_id).sort()).toEqual([HR, HR2].sort());
    expect(sent[0].message).toContain("16 Jun 2026");
  });
});

describe("Encashable Leave Types and the notice-pay divisor", () => {
  let db: InMemoryTestDatabase;
  let client: AdminClient;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db);
  });

  it("pays only encashable balances and lists the ones left out", async () => {
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.total_leave_balance).toBe(10);
    expect(draft.excluded_leave).toEqual([{ code: "CL", days: 5 }]);
    // 10 days of basic (20,000) over 26 standard days.
    expect(draft.leave_encashment_amount).toBe(round2((10 * 20000) / 26));
  });

  it("keeps the old rule (all but Comp-Off) for codes without the flag, before 0128", async () => {
    for (const c of db.tables.attendance_codes) delete c.is_encashable;
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.total_leave_balance).toBe(15);
    expect(isEncashableCode({ short_code: "CCL" })).toBe(false);
    expect(
      isEncashableCode({
        short_code: "PL",
        is_encashable: true,
        is_comp_off_credit_target: true,
      }),
    ).toBe(false);
  });

  it("uses its own divisor for notice pay, falling back to the encashment divisor", async () => {
    expect(noticeDivisorType({ encashment_divisor: "standard_days" })).toBe(
      "standard_days",
    );
    expect(
      noticeDivisorType({
        encashment_divisor: "standard_days",
        notice_divisor: null,
      }),
    ).toBe("standard_days");
    expect(
      noticeDivisorType({
        encashment_divisor: "standard_days",
        notice_divisor: "fixed_30_days",
      }),
    ).toBe("fixed_30_days");

    db.tables.fnf_settings = [
      {
        id: 1,
        encashment_wage_basis: "basic_only",
        encashment_divisor: "standard_days",
        notice_divisor: "fixed_30_days",
        default_notice_days: 60,
        gratuity_min_years: 5,
        gratuity_statutory_cap: 2000000,
        gratuity_days_multiplier: 15,
        gratuity_month_divisor: 26,
        alumni_portal_days: 90,
      },
    ];
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.shortfall_days).toBe(0);
    db.tables.fnf_settlements[0].notice_required_days = 60;
    const short = await calculateFnfDraftCore(client, SET);
    // Encashment still on 26 days; notice on 30.
    expect(short.encashment_divisor).toBe(26);
    expect(short.notice_divisor).toBe(30);
    expect(short.notice_recovery_amount).toBe(
      round2((40000 / 30) * short.shortfall_days),
    );
    expect(short.leave_encashment_amount).toBe(round2((10 * 20000) / 26));
  });
});

describe("Exit-month attendance awaiting approval", () => {
  it("is listed for HR, and finalising is refused until it is decided", async () => {
    const db = new InMemoryTestDatabase();
    const client: AdminClient = db.createSupabaseClient();
    seed(db);
    db.tables.attendance_entries[9].approval_state = "applied";
    db.tables.attendance_entries[9].code_id = "code-cl";
    const draft = await storeDraft(client, db);
    expect(draft.pending_attendance).toEqual([
      { date: "2026-06-10", code: "CL" },
    ]);
    await expect(finalizeAndSettleFnfCore(client, SET, HR)).rejects.toThrow(
      /awaiting approval: 10 Jun 2026 \(CL\)/,
    );
  });
});

describe("Statutory withholding: settlement net, separation payslip and ECR agree", () => {
  it("withholds the exit month's employee PF and PT, and the payslip net equals the settlement net", async () => {
    const db = new InMemoryTestDatabase();
    const client: AdminClient = db.createSupabaseClient();
    seed(db);
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.deduction_pf).toBeGreaterThan(0);
    expect(draft.deduction_pt).toBe(200);
    expect(draft.statutory_deductions).toBe(
      round2(draft.deduction_pf + draft.deduction_esi + draft.deduction_pt),
    );
    expect(draft.deduction_pf).toBe(draft.exit_month_payslip.deduction_pf);

    const expectedNet = round2(
      draft.total_earnings -
        draft.statutory_deductions -
        draft.settlement_tds -
        draft.total_recoveries,
    );
    expect(draft.net_settlement).toBe(expectedNet);

    const slip = buildSeparationPayslip({
      settlementId: SET,
      employeeId: EMP,
      employeeName: "Leaving Person",
      baseSalary: 40000,
      draft,
    });
    expect(slip.net_pay).toBe(draft.net_settlement);
    expect(slip.deduction_pf).toBe(draft.deduction_pf);
    expect(slip.deduction_pt).toBe(draft.deduction_pt);
    expect(
      round2(
        slip.gross_pay +
          slip.leave_encashment +
          slip.gratuity -
          slip.total_deductions,
      ),
    ).toBe(slip.net_pay);
  });

  it("never drops a TDS shortfall: what cannot be withheld is added to the recovery demand", () => {
    const t = computeFnfSettlement({
      proratedSalary: 10000,
      leaveEncashment: 0,
      gratuity: 0,
      noticeRecovery: 0,
      assetRecovery: 0,
      settlementTds: 12000,
      statutoryDeductions: 1000,
    });
    expect(t.tdsTaken).toBe(9000);
    expect(t.tdsShortfall).toBe(3000);
    expect(t.netSettlement).toBe(0);
    expect(t.recoveryDemandAmount).toBe(3000);

    // TDS is withheld before recoveries, so recoveries (not tax) become the demand.
    const r = computeFnfSettlement({
      proratedSalary: 10000,
      leaveEncashment: 0,
      gratuity: 0,
      noticeRecovery: 9000,
      assetRecovery: 0,
      settlementTds: 2000,
    });
    expect(r.tdsTaken).toBe(2000);
    expect(r.tdsShortfall).toBe(0);
    expect(r.recoveryDemandAmount).toBe(1000);
  });
});

describe("Settlement TDS from the full tax engine", () => {
  let db: InMemoryTestDatabase;
  let client: AdminClient;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db, { base_salary: 200000, is_pf_eligible: false });
    // Earlier employment this financial year (Form 12B).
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

  it("projects the year including the settlement and previous employer income", async () => {
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.tds_source).toBe("tax_engine");
    expect(draft.computed_tds).toBeGreaterThan(0);
    expect(draft.settlement_tds).toBe(draft.computed_tds);
    expect((draft.tds_basis as Record<string, unknown>).ytdGross).toBe(1800000);

    // More taxable lump sums mean more TDS.
    // Beyond the 10-months-of-basic exemption, so part of it is taxable.
    db.tables.leave_balances[0].accrued_days = 400;
    const more = await calculateFnfDraftCore(client, SET);
    expect(more.computed_tds).toBeGreaterThan(draft.computed_tds);

    // Without the previous employer the tax is lower.
    db.tables.employee_previous_employer_income = [];
    const alone = await calculateFnfDraftCore(client, SET);
    expect(alone.computed_tds).toBeLessThan(more.computed_tds);
  });

  it("counts only the rent for the months paid here towards the HRA exemption", async () => {
    const tdsWithRent = async (rent: number) => {
      db.tables.employee_tax_declarations = [
        {
          employee_id: EMP,
          financial_year: "2026-27",
          regime: "old",
          annual_rent_paid: rent,
          metro_city: true,
        },
      ];
      return (await calculateFnfDraftCore(client, SET)).computed_tds;
    };
    const noRent = await tdsWithRent(0);
    // One month paid here: 60,000 a year is 5,000 of rent, less than 10% of that month's basic.
    expect(await tdsWithRent(60000)).toBe(noRent);
    // 12,00,000 a year is 1,00,000 for the month, so some HRA is exempt.
    expect(await tdsWithRent(1200000)).toBeLessThan(noRent);
  });

  it("an unsaved draft previews the engine figure, a saved one keeps HR's figure", async () => {
    const preview = await previewFnfDraftCore(client, SET);
    expect(preview.settlement_tds).toBe(preview.computed_tds);
    const row = db.tables.fnf_settlements[0];
    row.settlement_tds = 1234;
    row.net_settlement = 1;
    const saved = await previewFnfDraftCore(client, SET);
    expect(saved.settlement_tds).toBe(1234);
    expect(saved.tds_source).toBe("hr_entered");
  });

  it("a flat monthly TDS covers the exit month; lump sums are still taxed at the margin", async () => {
    db.tables.employees[0].monthly_tds = 5000;
    db.tables.leave_balances[0].accrued_days = 400;
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.tds_source).toBe("flat_monthly_plus_engine");
    expect(draft.computed_tds).toBeGreaterThan(5000);
  });

  it("exempts statutory gratuity and capped leave encashment", () => {
    const x = settlementTaxableLumpSums({
      leaveEncashment: 300000,
      gratuity: 2500000,
      monthlyBasic: 20000,
      gratuityUnderAct: true,
    });
    expect(x.encashmentExempt).toBe(200000);
    expect(x.taxableEncashment).toBe(100000);
    expect(x.gratuityExempt).toBe(2000000);
    expect(x.taxableGratuity).toBe(500000);
    const waived = settlementTaxableLumpSums({
      leaveEncashment: 0,
      gratuity: 50000,
      monthlyBasic: 20000,
      gratuityUnderAct: false,
    });
    expect(waived.taxableGratuity).toBe(50000);
  });
});

describe("One-time lines of a leaver", () => {
  it("are paid in the settlement and removed from the draft run when it is finalised", async () => {
    const db = new InMemoryTestDatabase();
    const client: AdminClient = db.createSupabaseClient();
    seed(db);
    db.tables.payroll_runs = [
      {
        id: "run-jun",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
        status: "draft",
        team_id: null,
      },
    ];
    db.tables.payroll_one_time_lines = [
      {
        id: "otl-1",
        employee_id: EMP,
        kind: "bonus",
        direction: "credit",
        amount: 5000,
        reason: "Joining bonus",
        payroll_run_id: "run-jun",
        source_run_id: null,
        created_at: "2026-06-01T00:00:00Z",
      },
      {
        id: "otl-2",
        employee_id: EMP,
        kind: "adjustment",
        direction: "deduction",
        amount: 700,
        reason: "Canteen dues",
        payroll_run_id: "run-jun",
        source_run_id: null,
        created_at: "2026-06-01T00:00:00Z",
      },
      {
        id: "otl-3",
        employee_id: "someone-else",
        kind: "bonus",
        direction: "credit",
        amount: 900,
        reason: "Someone else",
        payroll_run_id: "run-jun",
        source_run_id: null,
        created_at: "2026-06-01T00:00:00Z",
      },
    ];
    const draft = await storeDraft(client, db);
    expect(draft.one_time_credits).toBe(5000);
    expect(draft.one_time_deductions).toBe(700);
    expect(draft.total_earnings).toBe(
      round2(
        draft.prorated_salary_amount +
          draft.leave_encashment_amount +
          draft.gratuity_amount +
          5000,
      ),
    );

    // Before migration 0127: the step-by-step path.
    Object.assign(client, {
      rpc: async () => ({
        data: null,
        error: {
          code: "PGRST202",
          message: "Could not find the function public.finalize_fnf_settlement",
        },
      }),
    });
    expect(await finalizeAndSettleFnfCore(client, SET, HR)).toMatchObject({
      stage: "prepared",
    });
    expect(await finalizeAndSettleFnfCore(client, SET, HR2)).toMatchObject({
      stage: "settled",
    });
    expect(db.tables.payroll_one_time_lines.map((l) => l.id)).toEqual([
      "otl-3",
    ]);
    const slip = db.tables.payslips.find(
      (p) => p.disbursement_channel === "off_cycle_settlement",
    );
    expect(slip).toBeDefined();
  });
});

describe("Re-offboarding after a Rehire", () => {
  it("adds a new settlement beside the finalised one, and gratuity counts from the new start", async () => {
    const db = new InMemoryTestDatabase();
    const client: AdminClient = db.createSupabaseClient();
    seed(db, { join_date: "2015-01-01", service_start_date: "2024-01-01" });
    db.tables.fnf_settlements[0].status = "settled";
    db.tables.fnf_settlements[0].last_working_day = "2022-06-30";

    const { id } = await upsertOffboardingSettlementCore(client, {
      employee_id: EMP,
      resignation_date: "2026-05-17",
      last_working_day: "2026-06-15",
      exit_reason: "Resigned",
      notice_period_days: 30,
    });
    expect(id).not.toBe(SET);
    expect(db.tables.fnf_settlements).toHaveLength(2);
    expect(db.tables.fnf_settlements.find((s) => s.id === SET).status).toBe(
      "settled",
    );

    // Running it again updates the same open settlement.
    const again = await upsertOffboardingSettlementCore(client, {
      employee_id: EMP,
      resignation_date: "2026-05-18",
      last_working_day: "2026-06-15",
      exit_reason: "Resigned",
      notice_period_days: 30,
    });
    expect(again.id).toBe(id);
    expect(db.tables.fnf_settlements).toHaveLength(2);

    const draft = await calculateFnfDraftCore(client, id);
    expect(draft.service_start_date).toBe("2024-01-01");
    // About 2.5 years since the rehire: below the 5-year rule, so no gratuity.
    expect(draft.gratuity_amount).toBe(0);
  });
});
