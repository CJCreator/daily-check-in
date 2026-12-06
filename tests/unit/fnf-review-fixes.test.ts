import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildSeparationPayslip,
  calculateFnfDraftCore,
  DRAFT_FIGURES,
  finalizeAndSettleFnfCore,
  FNF_OWN_SETTLEMENT_REFUSED,
  FNF_PREPARED_BY_LEAVER,
} from "@/lib/fnf.server";
import { buildSnapshot, computePayslip, ruleFor } from "@/lib/payroll";

/** What the settlement functions take as their database client. */
type FnfClient = Parameters<typeof calculateFnfDraftCore>[0];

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
      is_pf_eligible: false,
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
      payroll_treatment: "leave_deduction",
      is_encashable: true,
    },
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
  let client: FnfClient;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as FnfClient;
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

describe("Nobody settles their own exit (finding 3)", () => {
  const LEAVER = TEST_IDS.users.employee;
  let db: InMemoryTestDatabase;
  let client: FnfClient;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as FnfClient;
    seed(db);
    // The leaver is an HR user themselves, and the designated payroll owner.
    db.tables.user_roles.push({
      id: "ur-leaver",
      user_id: LEAVER,
      role: "hr_admin",
    });
    db.tables.payroll_owners = [{ user_id: LEAVER }];
  });

  async function storeDraft() {
    const draft = await calculateFnfDraftCore(client, SET);
    const row = db.tables.fnf_settlements[0];
    for (const { column, computed } of DRAFT_FIGURES)
      row[column] = Reflect.get(draft, computed);
  }

  it("the leaver cannot prepare their own settlement", async () => {
    await storeDraft();
    await expect(finalizeAndSettleFnfCore(client, SET, LEAVER)).rejects.toThrow(
      FNF_OWN_SETTLEMENT_REFUSED,
    );
    expect(db.tables.fnf_settlements[0].prepared_by_user_id).toBeNull();
  });

  it("the leaver cannot confirm it, not even as the payroll owner", async () => {
    await storeDraft();
    await finalizeAndSettleFnfCore(client, SET, HR);
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    Object.assign(client, {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return {
          data: { settled_at: "2026-06-20T10:00:00.000Z" },
          error: null,
        };
      },
    });
    await expect(finalizeAndSettleFnfCore(client, SET, LEAVER)).rejects.toThrow(
      FNF_OWN_SETTLEMENT_REFUSED,
    );
    expect(calls).toHaveLength(0);
    expect(db.tables.fnf_settlements[0].status).toBe("draft");
  });

  it("a settlement the leaver prepared cannot be confirmed by anyone", async () => {
    await storeDraft();
    db.tables.fnf_settlements[0].prepared_by_user_id = LEAVER;
    await expect(finalizeAndSettleFnfCore(client, SET, HR2)).rejects.toThrow(
      FNF_PREPARED_BY_LEAVER,
    );
    expect(db.tables.fnf_settlements[0].status).toBe("draft");
  });

  it("a different HR user still prepares and confirms as before", async () => {
    await storeDraft();
    expect((await finalizeAndSettleFnfCore(client, SET, HR)).stage).toBe(
      "prepared",
    );
    expect((await finalizeAndSettleFnfCore(client, SET, HR2)).stage).toBe(
      "settled",
    );
  });

  it("every settlement write in fnf.functions.ts refuses the leaver", () => {
    const src = readFileSync(
      join(import.meta.dir, "..", "..", "src", "lib", "fnf.functions.ts"),
      "utf8",
    );
    const handler = (name: string) => {
      const start = src.indexOf(`export const ${name} = createServerFn`);
      const next = src.indexOf("export const ", start + 1);
      return src.slice(start, next === -1 ? undefined : next);
    };
    for (const name of ["updateClearanceCheckpoint", "approveNoticeBuyout"]) {
      expect(handler(name)).toContain(
        "refuseOwnSettlement(db, data.settlement_id, context.userId)",
      );
    }
    expect(handler("initiateOffboarding")).toContain(
      "assertNotOwnSettlement(db, data.employee_id, context.userId)",
    );
    for (const name of ["saveFnfDraft", "finalizeAndSettleFnf"]) {
      expect(handler(name)).toContain(
        "assertNotOwnSettlement(db, current.employee_id, context.userId)",
      );
    }
    // In finalizeAndSettleFnf the check comes before the owner's reason is stored.
    const fin = handler("finalizeAndSettleFnf");
    expect(fin.indexOf("assertNotOwnSettlement")).toBeLessThan(
      fin.indexOf("owner_confirm_reason"),
    );
  });

  it("migration 0140 adds the same refusal to the database function, and nothing else", () => {
    const dir = join(import.meta.dir, "..", "..", "drizzle", "migrations");
    const m0127 = readFileSync(
      join(dir, "0127_fnf_finalize_atomic.sql"),
      "utf8",
    );
    const m0140 = readFileSync(
      join(dir, "0140_fnf_no_self_settle.sql"),
      "utf8",
    );
    const fnBody = (sql: string) =>
      sql.slice(
        sql.indexOf(
          "CREATE OR REPLACE FUNCTION public.finalize_fnf_settlement(",
        ),
        sql.indexOf("TO service_role;") + "TO service_role;".length,
      );
    const added = [
      "    -- 0140: nobody prepares or confirms their own exit, the Owner Override included.",
      "    IF v_emp.user_id IS NOT NULL AND _actor_user_id = v_emp.user_id THEN",
      "      RAISE EXCEPTION 'You cannot prepare or confirm your own full and final settlement. A different HR or Admin user must do it.';",
      "    END IF;",
      "    IF v_emp.user_id IS NOT NULL AND v_s.prepared_by_user_id = v_emp.user_id THEN",
      "      RAISE EXCEPTION 'This settlement was prepared by the employee who is leaving. Save the draft again, then a different HR user must prepare it before it can be confirmed.';",
      "    END IF;",
      "",
    ].join("\n");
    const overtimeCols = "      overtime_hours, overtime_allowance,\n";
    const overtimeVals =
      "      coalesce(p.overtime_hours, 0), coalesce(p.overtime_allowance, 0),\n";
    const body0140 = fnBody(m0140).replace(/\r\n/g, "\n");
    expect(body0140).toContain(added);
    expect(body0140).toContain(overtimeCols);
    expect(body0140).toContain(overtimeVals);
    // Apart from the check and the two overtime columns, the 0127 body unchanged.
    expect(
      body0140
        .replace(added + "\n", "")
        .replace(overtimeCols, "")
        .replace(overtimeVals, ""),
    ).toBe(fnBody(m0127).replace(/\r\n/g, "\n"));
    // The server messages match the database's.
    expect(m0140).toContain(FNF_OWN_SETTLEMENT_REFUSED);
    expect(m0140).toContain(FNF_PREPARED_BY_LEAVER);
    expect(m0140).toContain("SECURITY DEFINER");
    expect(m0140).toContain(
      "REVOKE ALL ON FUNCTION public.finalize_fnf_settlement(uuid, uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;",
    );
  });
});

describe("computePayslip: a configured leave code with dated attendance", () => {
  it("is not Loss of Pay just because the built-in code table does not list it", () => {
    const rule = ruleFor(
      buildSnapshot([
        {
          id: "r",
          team_id: null,
          basic_percentage: 50,
          standard_days_per_period: 26,
        },
      ] as Parameters<typeof buildSnapshot>[0]),
      null,
    );
    const codes = ["P", "P", "PL", "SL", "P"];
    const datedAttendance = codes.map((code, i) => ({
      date: `2026-06-0${i + 1}`,
      code,
      slot: "full_day" as const,
    }));
    const map: Parameters<typeof computePayslip>[0]["codeTreatmentMap"] = {
      P: { treatment: "paid_working" },
      PL: { treatment: "leave_deduction" },
      SL: { treatment: "leave_deduction" },
      LWP: { treatment: "unpaid_loss_of_pay" },
    };
    const input: Parameters<typeof computePayslip>[0] = {
      approvedCodes: codes,
      scopedDays: 5,
      baseSalary: 30000,
      rule,
      codeTreatmentMap: map,
      fullPeriod: false,
      leaveAvailableByCode: { PL: 5, SL: 5 },
    };
    expect(computePayslip(input).loss_of_pay_days).toBe(0);
    expect(computePayslip({ ...input, datedAttendance }).loss_of_pay_days).toBe(
      0,
    );
    // A configured unpaid code still is Loss of Pay.
    const lwp = [...codes.slice(0, 4), "LWP"];
    expect(
      computePayslip({
        ...input,
        approvedCodes: lwp,
        datedAttendance: lwp.map((code, i) => ({
          date: `2026-06-0${i + 1}`,
          code,
        })),
      }).loss_of_pay_days,
    ).toBe(1);
  });
});

describe("Exit-month payslip gets the same inputs as a payroll run (finding 1)", () => {
  let db: InMemoryTestDatabase;
  let client: FnfClient;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as FnfClient;
    seed(db);
    // Approved Paid Leave on 10 and 11 June instead of Present.
    for (const e of db.tables.attendance_entries) {
      if (e.date === "2026-06-10" || e.date === "2026-06-11")
        e.code_id = "code-pl";
    }
    db.tables.leave_requests = [
      {
        id: "lr-1",
        employee_id: EMP,
        code_id: "code-pl",
        date: "2026-06-10",
        status: "approved",
      },
      {
        id: "lr-2",
        employee_id: EMP,
        code_id: "code-pl",
        date: "2026-06-11",
        status: "approved",
      },
    ];
    db.tables.leave_balances = [
      {
        id: "lb-pl",
        employee_id: EMP,
        code_id: "code-pl",
        year: 2026,
        accrued_days: 10,
        used_days: 2,
        carried_forward_days: 0,
      },
    ];
    db.tables.overtime_requests = [];
    db.tables.work_sessions = [];
  });

  it("approved leave the person had balance for is paid, not Loss of Pay", async () => {
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.exit_month_payslip.loss_of_pay_days).toBe(0);
    // Only one day of balance left going in: the second day is Loss of Pay.
    db.tables.leave_balances[0].accrued_days = 1;
    const short = await calculateFnfDraftCore(client, SET);
    expect(short.exit_month_payslip.loss_of_pay_days).toBe(1);
  });

  it("a half day counts as half, not a full day", async () => {
    const full = await calculateFnfDraftCore(client, SET);
    const day = db.tables.attendance_entries.find(
      (e) => e.date === "2026-06-03",
    );
    day.slot = "first_half";
    const half = await calculateFnfDraftCore(client, SET);
    expect(half.exit_month_payslip.loss_of_pay_days).toBe(
      full.exit_month_payslip.loss_of_pay_days + 0.5,
    );
    expect(half.prorated_salary_amount).toBeLessThan(
      full.prorated_salary_amount,
    );
  });

  it("approved exit-month overtime is paid; pending overtime is reported", async () => {
    const base = await calculateFnfDraftCore(client, SET);
    expect(base.approved_overtime_hours).toBe(0);
    db.tables.work_sessions = [
      {
        id: "ws-1",
        employee_id: EMP,
        date: "2026-06-09",
        check_in_at: "2026-06-09T03:30:00Z",
        check_out_at: "2026-06-09T15:30:00Z",
        auto_checked_out: false,
        worked_minutes: 720,
        break_minutes: 0,
        note: null,
      },
    ];
    // The in-memory table has no column defaults, so the row the sync would add is seeded here.
    db.tables.overtime_requests = [
      {
        id: "ot-1",
        employee_id: EMP,
        work_date: "2026-06-09",
        hours: 3,
        worked_minutes: 720,
        status: "pending",
        approved_hours: null,
      },
    ];
    const pending = await calculateFnfDraftCore(client, SET);
    expect(pending.pending_overtime_hours).toBe(3);
    expect(pending.prorated_salary_amount).toBe(base.prorated_salary_amount);

    const row = db.tables.overtime_requests[0];
    row.status = "approved";
    row.approved_hours = 2;
    const approved = await calculateFnfDraftCore(client, SET);
    expect(approved.approved_overtime_hours).toBe(2);
    expect(approved.exit_month_payslip.overtime_allowance).toBeGreaterThan(0);
    expect(approved.prorated_salary_amount).toBeGreaterThan(
      base.prorated_salary_amount,
    );

    // The separation payslip shows it on its own line, so its lines add up to its gross.
    const slip = buildSeparationPayslip({
      settlementId: SET,
      employeeId: EMP,
      employeeName: "Leaving Person",
      baseSalary: 40000,
      draft: approved,
    });
    expect(slip.overtime_hours).toBe(2);
    expect(slip.overtime_allowance).toBe(
      approved.exit_month_payslip.overtime_allowance,
    );
    expect(
      Math.round(
        (slip.basic_wage +
          slip.hra +
          slip.special_allowance +
          slip.overtime_allowance) *
          100,
      ) / 100,
    ).toBe(slip.gross_pay);
  });
});

describe("Exit month already paid by a locked run: its one-time credits (finding 11)", () => {
  let db: InMemoryTestDatabase;
  let client: FnfClient;
  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createClient() as unknown as FnfClient;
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
      {
        id: "lb-pl",
        employee_id: EMP,
        code_id: "code-pl",
        year: 2026,
        accrued_days: 400,
        used_days: 0,
        carried_forward_days: 0,
      },
    ];
    db.tables.payroll_runs = [
      {
        id: "run-june",
        status: "finalized",
        period_start: "2026-06-01",
        period_end: "2026-06-30",
      },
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
    expect(Reflect.get(withCredit.tds_basis, "ytdGross") as number).toBe(
      (Reflect.get(without.tds_basis, "ytdGross") as number) + 500000,
    );
    expect(withCredit.computed_tds).toBeGreaterThan(without.computed_tds);
  });

  it("counts a taxable reimbursement claim paid by the locked run, but not a non-taxable one", async () => {
    db.tables.reimbursement_claims = [];
    const without = await calculateFnfDraftCore(client, SET);
    db.tables.reimbursement_claims = [
      {
        id: "rc-1",
        employee_id: EMP,
        payroll_run_id: "run-june",
        status: "paid",
        taxable: true,
        amount: 30000,
      },
      {
        id: "rc-2",
        employee_id: EMP,
        payroll_run_id: "run-june",
        status: "paid",
        taxable: false,
        amount: 9000,
      },
    ];
    const withClaim = await calculateFnfDraftCore(client, SET);
    expect(Reflect.get(withClaim.tds_basis, "ytdGross") as number).toBe(
      (Reflect.get(without.tds_basis, "ytdGross") as number) + 30000,
    );
  });

  it("a locked run ending before the month end (payroll cutoff) is counted once", async () => {
    db.tables.payroll_runs[0].period_start = "2026-05-26";
    db.tables.payroll_runs[0].period_end = "2026-06-25";
    db.tables.payslips[0].period_start = "2026-05-26";
    db.tables.payslips[0].period_end = "2026-06-25";
    const draft = await calculateFnfDraftCore(client, SET);
    expect(draft.exit_month_already_paid).toBe(true);
    // Previous employer 18,00,000 + the locked slip 2,00,000, once.
    expect(Reflect.get(draft.tds_basis, "ytdGross") as number).toBe(2000000);
  });

  async function storeAndPrepare() {
    const draft = await calculateFnfDraftCore(client, SET);
    const row = db.tables.fnf_settlements[0];
    for (const { column, computed } of DRAFT_FIGURES)
      row[column] = Reflect.get(draft, computed);
    await finalizeAndSettleFnfCore(client, SET, HR);
    return draft;
  }

  it("still writes a separation payslip with the encashment, gratuity and TDS (finding 5)", async () => {
    const draft = await storeAndPrepare();
    expect(draft.leave_encashment_amount).toBeGreaterThan(0);
    expect(draft.settlement_tds).toBeGreaterThan(0);
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    Object.assign(client, {
      rpc: async (name: string, args: Record<string, unknown>) => {
        calls.push({ name, args });
        return {
          data: { settled_at: "2026-06-20T10:00:00.000Z" },
          error: null,
        };
      },
    });
    const result = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(result.stage).toBe("settled");
    const slip = calls[0].args._payslip as Record<string, unknown>;
    expect(slip).not.toBeNull();
    expect(slip.disbursement_channel).toBe("off_cycle_settlement");
    expect(slip.fnf_settlement_id).toBe(SET);
    expect(slip.period_start).toBe("2026-06-01");
    expect(slip.period_end).toBe("2026-06-30");
    // The wages were paid by the locked run: none on this slip.
    expect(slip.gross_pay).toBe(0);
    expect(slip.leave_encashment).toBe(draft.leave_encashment_amount);
    expect(slip.gratuity).toBe(draft.gratuity_amount);
    expect(slip.deduction_tds).toBe(draft.settlement_tds);
    expect(slip.net_pay).toBe(draft.net_settlement);
  });

  it("before 0127 an already-paid exit month keeps the old behaviour (no slip)", async () => {
    await storeAndPrepare();
    // The in-memory client has no finalize function, as before 0127.
    const before = db.tables.payslips.length;
    const result = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(result.stage).toBe("settled");
    expect(db.tables.payslips.length).toBe(before);
  });
});
