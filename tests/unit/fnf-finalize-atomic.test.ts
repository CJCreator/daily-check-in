/**
 * Wave 4 item 1: settlement finalisation is all-or-nothing, and the Synthesized Separation
 * Payslip is complete.
 *
 * The in-memory client cannot run SQL, so these tests prove the wiring: with migration 0127 the
 * server makes exactly one call to finalize_fnf_settlement and writes nothing itself; a refusal
 * leaves everything as it was; before 0127 the step-by-step path runs and a retry never
 * duplicates. That the SQL function really rolls back on failure needs a real database run.
 */
import { describe, it, expect, beforeEach } from "bun:test";
import fc from "fast-check";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  buildSeparationPayslip,
  calculateFnfDraftCore,
  DRAFT_FIGURES,
  finalizeAndSettleFnfCore,
  FNF_PREPARE_HR_ONLY,
  FNF_SELF_CONFIRM_NEEDS_UPDATE,
  isFinalizeRpcMissing,
} from "@/lib/fnf.server";
import { computeFnfSettlement, round2 } from "@/lib/fnf";

/** A row of an in-memory table. */
type Row = Record<string, unknown>;
/** Arguments the faked finalize rpc receives; the tests read these named fields. */
type RpcArgs = {
  _settlement_id: string;
  _actor_user_id: string;
  _owner_override: boolean;
  _expected: Record<string, number>;
  _payslip: Record<string, number>;
  [key: string]: unknown;
};

/**
 * Replaces the fake client's rpc. The typed client view does not accept a plain function here, so
 * the fake is installed as a property, as the suite always did.
 */
function fakeRpc(
  client: TestClient,
  impl: (name: string, args: RpcArgs) => Promise<unknown>,
) {
  Object.assign(client, { rpc: impl });
}
type TestClient = ReturnType<InMemoryTestDatabase["createSupabaseClient"]>;

const EMP = TEST_IDS.employees.employee;
const HR = TEST_IDS.users.hrAdmin;
const HR2 = "usr-hr-confirmer";
const ADMIN = "usr-admin-only";
const SET = "set-atomic";

function seed(db: InMemoryTestDatabase) {
  db.tables.user_roles = [
    { id: "ur-hr", user_id: HR, role: "hr_admin" },
    { id: "ur-hr2", user_id: HR2, role: "hr_admin" },
    { id: "ur-admin", user_id: ADMIN, role: "admin" },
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
      monthly_tds: 1000,
      offboarding_status: "clearance_pending",
      pan: "ABCDE1234F",
      uan: "100998877665",
      esi_number: null,
    },
  ];
  db.tables.attendance_codes = [
    { id: "code-p", short_code: "P", payroll_treatment: "paid_working" },
    { id: "code-el", short_code: "EL", payroll_treatment: "paid_leave" },
  ];
  db.tables.attendance_entries = Array.from({ length: 15 }, (_, i) => ({
    id: `att-${i + 1}`,
    employee_id: EMP,
    date: `2026-06-${String(i + 1).padStart(2, "0")}`,
    code_id: "code-p",
    approval_state: "approved",
  }));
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
  db.tables.leave_balances = [
    {
      id: "lb-el",
      employee_id: EMP,
      code_id: "code-el",
      year: 2026,
      accrued_days: 10,
      used_days: 2,
      carried_forward_days: 0,
    },
  ];
  db.tables.fnf_settings = [];
  db.tables.fnf_clearances = [
    {
      id: "clr-1",
      settlement_id: SET,
      checkpoint_name: "Laptop",
      status: "cleared",
      recovery_amount: 1500,
    },
  ];
  db.tables.leave_requests = [
    {
      id: "lr-future",
      employee_id: EMP,
      date: "2026-06-25",
      status: "pending",
      visible_status: "applied",
    },
  ];
  db.tables.payroll_runs = [
    {
      id: "run-jun",
      period_start: "2026-06-01",
      period_end: "2026-06-30",
      status: "draft",
      team_id: null,
    },
  ];
  db.tables.payslips = [
    {
      id: "slip-draft",
      payroll_run_id: "run-jun",
      employee_id: EMP,
      employee_name: "Leaving Person",
      period_start: "2026-06-01",
      period_end: "2026-06-30",
      gross_pay: 40000,
      net_pay: 36000,
      disbursement_channel: "regular_cycle",
    },
  ];
  db.tables.payroll_run_overrides = [];
  db.tables.fnf_settlements = [
    {
      id: SET,
      employee_id: EMP,
      status: "draft",
      resignation_date: "2026-06-01",
      last_working_day: "2026-06-15",
      // 30 days required, 15 served: a notice recovery.
      notice_required_days: 30,
      notice_waived: false,
      gratuity_waived: false,
      settlement_tds: 1000,
      prepared_by_user_id: null,
    },
  ];
}

/** Store the recomputed figures on the draft, as saving the draft does. */
async function storeDraft(client: TestClient, db: InMemoryTestDatabase) {
  const draft = await calculateFnfDraftCore(client, SET, {
    settlementTds: 1000,
  });
  const row = db.tables.fnf_settlements.find((s: Row) => s.id === SET);
  for (const { column, computed } of DRAFT_FIGURES) {
    row[column] = (draft as Row)[computed];
  }
  return draft;
}

function snapshot(db: InMemoryTestDatabase) {
  return JSON.stringify({
    s: db.tables.fnf_settlements,
    p: db.tables.payslips,
    e: db.tables.employees,
    l: db.tables.leave_requests,
    o: db.tables.payroll_run_overrides,
  });
}

describe("Synthesized Separation Payslip is complete", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db);
  });

  it("carries leave encashment, gratuity and recoveries, and its net pay equals the settlement net", async () => {
    const draft = await storeDraft(client, db);
    // The scenario exercises every line.
    expect(draft.leave_encashment_amount).toBeGreaterThan(0);
    expect(draft.gratuity_amount).toBeGreaterThan(0);
    expect(draft.notice_recovery_amount).toBeGreaterThan(0);
    expect(draft.asset_recovery_amount).toBe(1500);

    const slip = buildSeparationPayslip({
      settlementId: SET,
      employeeId: EMP,
      employeeName: "Leaving Person",
      baseSalary: 40000,
      draft,
    });

    expect(slip.net_pay).toBe(draft.net_settlement);
    expect(slip.gross_pay).toBe(draft.prorated_salary_amount);
    expect(slip.leave_encashment).toBe(draft.leave_encashment_amount);
    expect(slip.gratuity).toBe(draft.gratuity_amount);
    expect(slip.notice_recovery).toBe(draft.notice_recovery_amount);
    expect(slip.asset_recovery).toBe(draft.asset_recovery_amount);
    expect(slip.deduction_tds).toBe(1000);
    expect(slip.fnf_settlement_id).toBe(SET);
    expect(slip.disbursement_channel).toBe("off_cycle_settlement");
    // The payout adds up on the face of the slip.
    expect(
      round2(
        slip.gross_pay +
          slip.leave_encashment +
          slip.gratuity -
          slip.total_deductions,
      ),
    ).toBe(slip.net_pay);
    // Exit-month statutory figures are kept for the PF and ESI returns.
    expect(slip.deduction_pf).toBeGreaterThan(0);
  });

  it("net pay equals the settlement net for any figures, including recovery demand and TDS above gross", () => {
    const money = fc.integer({ min: 0, max: 50_000_000 }).map((p) => p / 100);
    fc.assert(
      fc.property(
        money,
        money,
        money,
        money,
        money,
        money,
        (prorated, encash, gratuity, notice, asset, tds) => {
          const totals = computeFnfSettlement({
            proratedSalary: prorated,
            leaveEncashment: encash,
            gratuity,
            noticeRecovery: notice,
            assetRecovery: asset,
            settlementTds: tds,
          });
          const slip = buildSeparationPayslip({
            settlementId: SET,
            employeeId: EMP,
            employeeName: "X",
            baseSalary: 0,
            draft: {
              last_working_day: "2026-06-15",
              exit_month_payslip: null,
              prorated_payable_days: 15,
              prorated_salary_amount: prorated,
              leave_encashment_amount: encash,
              gratuity_amount: gratuity,
              notice_recovery_amount: notice,
              asset_recovery_amount: asset,
              settlement_tds: tds,
              gross_settlement: totals.grossSettlement,
              net_settlement: totals.netSettlement,
            },
          });
          // `+ 0` turns a rounded -0 into 0 (toBe tells them apart).
          expect(slip.net_pay + 0).toBe(totals.netSettlement + 0);
          expect(
            round2(
              slip.gross_pay +
                slip.leave_encashment +
                slip.gratuity -
                slip.total_deductions,
            ) + 0,
          ).toBe(slip.net_pay + 0);
          expect(
            round2(
              slip.deduction_tds + slip.notice_recovery + slip.asset_recovery,
            ) + 0,
          ).toBe(slip.total_deductions + 0);
          expect(slip.deduction_tds).toBeLessThanOrEqual(tds);
          expect(slip.notice_recovery).toBeLessThanOrEqual(notice);
          expect(slip.asset_recovery).toBeLessThanOrEqual(round2(asset));
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("Finalising with migration 0127: one database call, all or nothing", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;
  let calls: { name: string; args: RpcArgs }[];

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db);
    calls = [];
  });

  it("prepares (HR), then confirms through finalize_fnf_settlement only, with the complete payslip", async () => {
    const draft = await storeDraft(client, db);
    fakeRpc(client, async (name: string, args: RpcArgs) => {
      calls.push({ name, args });
      return {
        data: {
          settled_at: "2026-06-20T10:00:00.000Z",
          already_settled: false,
          cancelled: [],
        },
        error: null,
      };
    });

    const prepared = await finalizeAndSettleFnfCore(client, SET, HR);
    expect(prepared.stage).toBe("prepared");
    expect(calls).toHaveLength(0);

    const before = snapshot(db);
    const result = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(result).toMatchObject({ ok: true, stage: "settled" });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe("finalize_fnf_settlement");
    const args = calls[0]!.args;
    expect(args._settlement_id).toBe(SET);
    expect(args._actor_user_id).toBe(HR2);
    expect(args._owner_override).toBe(false);
    expect(args._expected.net_settlement).toBe(draft.net_settlement);
    expect(args._payslip.net_pay).toBe(draft.net_settlement);
    expect(args._payslip.leave_encashment).toBe(draft.leave_encashment_amount);
    expect(args._payslip.gratuity).toBe(draft.gratuity_amount);

    // The server wrote nothing itself: every change is inside the database function.
    expect(snapshot(db)).toBe(before);
  });

  it("a refusal from the database leaves everything as it was and shows its message", async () => {
    await storeDraft(client, db);
    await finalizeAndSettleFnfCore(client, SET, HR);
    fakeRpc(client, async () => ({
      data: null,
      error: {
        code: "P0001",
        message:
          "This settlement changed while it was being finalised. Refresh the page and try again.",
      },
    }));
    const before = snapshot(db);
    await expect(finalizeAndSettleFnfCore(client, SET, HR2)).rejects.toThrow(
      /changed while it was being finalised/,
    );
    expect(snapshot(db)).toBe(before);
  });

  it("only a 'function not found' error falls back to the older path", () => {
    expect(isFinalizeRpcMissing({ code: "PGRST202", message: "x" })).toBe(true);
    expect(
      isFinalizeRpcMissing({
        code: "42883",
        message: "function public.finalize_fnf_settlement(uuid) does not exist",
      }),
    ).toBe(true);
    expect(
      isFinalizeRpcMissing({
        message: "unknown function finalize_fnf_settlement",
      }),
    ).toBe(true);
    // A missing helper inside the function is a real failure, not "0127 not applied".
    expect(
      isFinalizeRpcMissing({
        code: "42883",
        message: "function public.is_payroll_owner(uuid) does not exist",
      }),
    ).toBe(false);
    expect(isFinalizeRpcMissing({ code: "P0001", message: "refused" })).toBe(
      false,
    );
    expect(isFinalizeRpcMissing(null)).toBe(false);
  });
});

describe("Before migration 0127: step by step, and a retry never duplicates", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db);
  });

  it("settles, archives, withdraws future leave and writes one separation slip; a second call succeeds without duplicating", async () => {
    await storeDraft(client, db);
    await finalizeAndSettleFnfCore(client, SET, HR);
    const first = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(first).toMatchObject({ ok: true, stage: "settled" });

    const settlement = db.tables.fnf_settlements.find((s: Row) => s.id === SET);
    expect(settlement.status).toBe("settled");
    expect(db.tables.employees[0].offboarding_status).toBe("alumni");
    expect(db.tables.employees[0].active).toBe(false);
    expect(
      db.tables.leave_requests.find((r: Row) => r.id === "lr-future").status,
    ).toBe("withdrawn");
    const sepSlips = () =>
      db.tables.payslips.filter(
        (p: Row) => p.disbursement_channel === "off_cycle_settlement",
      );
    expect(sepSlips()).toHaveLength(1);
    expect(db.tables.payslips.some((p: Row) => p.id === "slip-draft")).toBe(
      false,
    );
    // Before 0127 the slip has no settlement columns (they do not exist yet).
    expect(sepSlips()[0].leave_encashment).toBeUndefined();

    const again = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(again).toMatchObject({
      ok: true,
      stage: "settled",
      alreadySettled: true,
    });
    expect(sepSlips()).toHaveLength(1);
  });

  it("a retry after a part-way failure finishes the missing steps once", async () => {
    await storeDraft(client, db);
    await finalizeAndSettleFnfCore(client, SET, HR);
    // Simulate the older path failing right after the lock.
    const settlement = db.tables.fnf_settlements.find((s: Row) => s.id === SET);
    settlement.status = "settled";
    settlement.settled_at = "2026-06-20T10:00:00.000Z";

    const retry = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(retry).toMatchObject({ ok: true, stage: "settled" });
    expect(db.tables.employees[0].offboarding_status).toBe("alumni");
    expect(
      db.tables.payslips.filter(
        (p: Row) => p.disbursement_channel === "off_cycle_settlement",
      ),
    ).toHaveLength(1);

    await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(
      db.tables.payslips.filter(
        (p: Row) => p.disbursement_channel === "off_cycle_settlement",
      ),
    ).toHaveLength(1);
  });
});

describe("A settled settlement never touches an employee who came back", () => {
  it("a retry after rehire is a no-op success: no archive, no leave withdrawn, no slip", async () => {
    const db = new InMemoryTestDatabase();
    const client: TestClient = db.createSupabaseClient();
    seed(db);
    await storeDraft(client, db);
    const settlement = db.tables.fnf_settlements.find((s: Row) => s.id === SET);
    settlement.prepared_by_user_id = HR;
    settlement.status = "settled";
    settlement.settled_at = "2026-06-20T10:00:00.000Z";
    // Rehired since: active again, with new pending leave.
    Object.assign(db.tables.employees[0], {
      offboarding_status: "active",
      active: true,
    });
    const calls: { name: string; args: RpcArgs }[] = [];
    fakeRpc(client, async (name: string, args: RpcArgs) => {
      calls.push({ name, args });
      return { data: {}, error: null };
    });
    const before = snapshot(db);
    const result = await finalizeAndSettleFnfCore(client, SET, HR2);
    expect(result).toMatchObject({ ok: true, alreadySettled: true });
    expect(calls).toHaveLength(0);
    expect(snapshot(db)).toBe(before);
  });

  it("the database function returns early for the same case", () => {
    const sql = readFileSync(
      join(
        import.meta.dir,
        "..",
        "..",
        "drizzle",
        "migrations",
        "0127_fnf_finalize_atomic.sql",
      ),
      "utf8",
    );
    expect(sql).toContain(
      "('settlement_drafted', 'clearance_pending', 'alumni', 'settled_and_archived') THEN",
    );
  });
});

describe("Who may prepare and confirm", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db);
  });

  it("an Admin cannot prepare a settlement; HR can", async () => {
    await storeDraft(client, db);
    await expect(finalizeAndSettleFnfCore(client, SET, ADMIN)).rejects.toThrow(
      FNF_PREPARE_HR_ONLY,
    );
    const settlement = db.tables.fnf_settlements.find((s: Row) => s.id === SET);
    expect(settlement.prepared_by_user_id).toBeNull();

    const prepared = await finalizeAndSettleFnfCore(client, SET, HR);
    expect(prepared.stage).toBe("prepared");
    expect(
      db.tables.fnf_settlements.find((s: Row) => s.id === SET)
        .prepared_by_user_id,
    ).toBe(HR);
  });

  it("an Admin can confirm what HR prepared", async () => {
    await storeDraft(client, db);
    await finalizeAndSettleFnfCore(client, SET, HR);
    const result = await finalizeAndSettleFnfCore(client, SET, ADMIN);
    expect(result.stage).toBe("settled");
  });

  it("the preparer cannot confirm unless they are the payroll owner (Owner Override)", async () => {
    await storeDraft(client, db);
    await finalizeAndSettleFnfCore(client, SET, HR);

    const before = snapshot(db);
    await expect(finalizeAndSettleFnfCore(client, SET, HR)).rejects.toThrow(
      /cannot confirm it\. A different HR or Admin user must confirm/,
    );
    expect(snapshot(db)).toBe(before);

    // Flagged owner, migration 0127 present: the database call carries the override request.
    db.tables.payroll_owners = [{ user_id: HR }];
    const calls: { name: string; args: RpcArgs }[] = [];
    fakeRpc(client, async (name: string, args: RpcArgs) => {
      calls.push({ name, args });
      return { data: { settled_at: "2026-06-20T10:00:00.000Z" }, error: null };
    });
    const result = await finalizeAndSettleFnfCore(client, SET, HR);
    expect(result.stage).toBe("settled");
    expect(calls[0].args._owner_override).toBe(true);
  });

  it("before 0127 the owner still cannot confirm their own settlement, and nothing is written", async () => {
    await storeDraft(client, db);
    await finalizeAndSettleFnfCore(client, SET, HR);
    db.tables.payroll_owners = [{ user_id: HR }];
    const before = snapshot(db);
    await expect(finalizeAndSettleFnfCore(client, SET, HR)).rejects.toThrow(
      FNF_SELF_CONFIRM_NEEDS_UPDATE,
    );
    expect(snapshot(db)).toBe(before);
  });

  it("no longer uses the 'only one active HR user' exception", () => {
    const src = readFileSync(
      join(import.meta.dir, "..", "..", "src", "lib", "fnf.server.ts"),
      "utf8",
    );
    expect(src).not.toContain("fnf_single_admin_override");
    expect(src).not.toContain("activeHrAdminCount");
  });
});

describe("Exit-month pay uses the payroll rules for PT and ESI", () => {
  let db: InMemoryTestDatabase;
  let client: TestClient;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    client = db.createSupabaseClient();
    seed(db);
  });

  it("Professional Tax follows the work location's state", async () => {
    db.tables.salary_rules[0].pt_state_rules = {
      Delhi: { no_pt: true, slabs: [] },
    };
    db.tables.locations = [{ id: "loc-del", state: "Delhi" }];
    const withDefault = await calculateFnfDraftCore(client, SET);
    expect(withDefault.exit_month_payslip.deduction_pt).toBe(200);

    db.tables.employees[0].location_id = "loc-del";
    const inDelhi = await calculateFnfDraftCore(client, SET);
    expect(inDelhi.exit_month_payslip.deduction_pt).toBe(0);
  });

  it("ESI is decided on the contractual wage, not on the part-month gross", async () => {
    // ₹25,000 a month is above the ₹21,000 ceiling, so not covered, even though the
    // 15-day exit-month gross is below it.
    Object.assign(db.tables.employees[0], {
      base_salary: 25000,
      is_esi_eligible: true,
    });
    const calc = await calculateFnfDraftCore(client, SET);
    expect(calc.exit_month_payslip.gross_pay).toBeLessThan(21000);
    expect(calc.exit_month_payslip.deduction_esi).toBe(0);

    // A contract at ₹20,000 at the start of the contribution period (1 April) stays covered.
    db.tables.employee_salary_history = [
      { employee_id: EMP, effective_from: "2026-01-01", base_salary: 20000 },
      { employee_id: EMP, effective_from: "2026-05-01", base_salary: 25000 },
    ];
    const covered = await calculateFnfDraftCore(client, SET);
    expect(covered.exit_month_payslip.deduction_esi).toBeGreaterThan(0);
  });
});

describe("migration 0127", () => {
  const sql = readFileSync(
    join(
      import.meta.dir,
      "..",
      "..",
      "drizzle",
      "migrations",
      "0127_fnf_finalize_atomic.sql",
    ),
    "utf8",
  );

  it("runs the function as definer with a fixed search_path, callable by the service role only", () => {
    const fn = sql.slice(
      sql.indexOf("CREATE OR REPLACE FUNCTION public.finalize_fnf_settlement"),
    );
    expect(fn).toMatch(/SECURITY DEFINER\s+SET search_path = public/);
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.finalize_fnf_settlement(uuid, uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;",
    );
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.finalize_fnf_settlement(uuid, uuid, jsonb, jsonb, boolean) TO service_role;",
    );
  });

  it("locks the settlement row, is idempotent, and lets the same person confirm only as the flagged owner", () => {
    expect(sql).toContain("WHERE id = _settlement_id FOR UPDATE");
    expect(sql).toContain("v_already := v_s.status = 'settled'");
    expect(sql).toContain(
      "NOT EXISTS (SELECT 1 FROM public.payslips WHERE fnf_settlement_id = v_s.id)",
    );
    expect(sql).toContain("public.is_payroll_owner(_actor_user_id)");
    expect(sql).toContain("app.fnf_owner_override_settlement");
    expect(sql).not.toMatch(/DISABLE ROW LEVEL SECURITY/i);
  });
});
