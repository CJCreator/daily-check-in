import { describe, expect, it } from "bun:test";

import { TEST_IDS } from "../fixtures/seed";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  calculateFnfDraftCore,
  DRAFT_FIGURES,
  finalizeAndSettleFnfCore,
  previewFnfDraftCore,
} from "@/lib/fnf.server";
import { handleVerifyTaxDeclaration } from "@/lib/tax.functions";

type Client = Parameters<typeof calculateFnfDraftCore>[0];
const EMP = TEST_IDS.employees.employee;
const HR = TEST_IDS.users.hrAdmin;
const HR2 = "usr-hr-confirmer";
const CHANGED =
  "The tax declaration changed after this settlement was saved. Open it and save the draft again.";

/** 1,00,000 a month, paid April to November with no TDS, leaving on 31 December 2026. */
function world() {
  const db = new InMemoryTestDatabase();
  db.tables.user_roles = [
    { id: "r1", user_id: HR, role: "hr_admin" },
    { id: "r2", user_id: HR2, role: "hr_admin" },
  ];
  db.tables.employees = [
    {
      id: EMP,
      user_id: TEST_IDS.users.employee,
      name: "Leaving Person",
      active: true,
      team_id: null,
      join_date: "2025-01-01",
      base_salary: 100000,
      is_pf_eligible: false,
      is_esi_eligible: false,
      monthly_tds: 0,
      offboarding_status: "clearance_pending",
    },
  ];
  db.tables.attendance_codes = [
    { id: "p", short_code: "P", payroll_treatment: "paid_working" },
  ];
  db.tables.attendance_entries = Array.from({ length: 31 }, (_, i) => ({
    id: `a${i}`,
    employee_id: EMP,
    date: `2026-12-${String(i + 1).padStart(2, "0")}`,
    code_id: "p",
    approval_state: "approved",
  }));
  const months = ["04", "05", "06", "07", "08", "09", "10", "11"];
  db.tables.payroll_runs = months.map((m) => ({
    id: `run-${m}`,
    status: "published",
    period_start: `2026-${m}-01`,
    period_end: `2026-${m}-28`,
  }));
  db.tables.payslips = months.map((m) => ({
    id: `slip-${m}`,
    payroll_run_id: `run-${m}`,
    employee_id: EMP,
    period_end: `2026-${m}-28`,
    gross_pay: 100000,
    basic_wage: 50000,
    hra: 20000,
    deduction_pt: 200,
    deduction_tds: 0,
  }));
  db.tables.employee_tax_declarations = [
    {
      id: "d1",
      employee_id: EMP,
      financial_year: "2026-27",
      regime: "old",
      section_80c: 150000,
      verification_status: "pending",
      updated_at: "2026-06-01T00:00:00Z",
    },
  ];
  db.tables.fnf_settlements = [
    {
      id: "set-1",
      employee_id: EMP,
      status: "clearance_pending",
      resignation_date: "2026-11-30",
      last_working_day: "2026-12-31",
      notice_required_days: 0,
      notice_waived: true,
      gratuity_waived: false,
    },
  ];
  db.tables.audit_logs = [];
  return db;
}

const tick = () => new Promise((done) => setTimeout(done, 5));

const client = (db: InMemoryTestDatabase) =>
  db.createClient() as unknown as Client;

/** What Save draft stores and records; `tds` is a figure the preparer typed. */
async function saveDraft(db: InMemoryTestDatabase, tds?: number) {
  const draft = await calculateFnfDraftCore(
    client(db),
    "set-1",
    tds === undefined ? {} : { settlementTds: tds },
  );
  const row = db.tables.fnf_settlements[0];
  for (const { column, computed } of DRAFT_FIGURES)
    row[column] = (draft as Record<string, unknown>)[computed];
  row.prepared_by_user_id = null;
  db.tables.audit_logs.push({
    id: `log-${db.tables.audit_logs.length}`,
    action: "fnf_draft_saved",
    entity_id: "set-1",
    created_at: new Date().toISOString(),
  });
  return draft;
}

const rejectProofs = async (db: InMemoryTestDatabase) => {
  // A later millisecond than the save before it.
  await tick();
  await handleVerifyTaxDeclaration(client(db), "emp-hr", HR, {
    employeeId: EMP,
    financialYear: "2026-27",
    verifiedAmounts: {},
    verificationStatus: "rejected",
  });
  await tick();
};

const finalize = (db: InMemoryTestDatabase, user = HR) =>
  finalizeAndSettleFnfCore(client(db), "set-1", user);

describe("a saved settlement when HR checks the declaration afterwards", () => {
  it("is not prepared on the tax from before the check", async () => {
    const db = world();
    expect((await saveDraft(db)).settlement_tds).toBe(54226);
    await rejectProofs(db);
    await expect(finalize(db)).rejects.toThrow(CHANGED);
  });

  it("is not confirmed on it either", async () => {
    const db = world();
    await saveDraft(db);
    expect(await finalize(db)).toMatchObject({ stage: "prepared" });
    await rejectProofs(db);
    await expect(finalize(db, HR2)).rejects.toThrow(CHANGED);
  });

  it("shows the new tax on reopening, and saving again clears the hold", async () => {
    const db = world();
    await saveDraft(db);
    await rejectProofs(db);
    const reopened = await previewFnfDraftCore(client(db), "set-1");
    expect(reopened.settlement_tds).toBe(85426);
    await saveDraft(db, reopened.settlement_tds);
    expect(await finalize(db)).toMatchObject({ stage: "prepared" });
  });

  it("accepts a figure the preparer types after the check", async () => {
    const db = world();
    await saveDraft(db);
    await rejectProofs(db);
    await saveDraft(db, 60000);
    expect(await finalize(db)).toMatchObject({ stage: "prepared" });
    expect(
      (await previewFnfDraftCore(client(db), "set-1")).settlement_tds,
    ).toBe(60000);
  });

  it("does not trust a later change to the settlement as a new save", async () => {
    const db = world();
    await saveDraft(db);
    await rejectProofs(db);
    // A clearance ticked off stamps the row without working the tax out again.
    db.tables.fnf_settlements[0].updated_at = new Date().toISOString();
    await expect(finalize(db)).rejects.toThrow(CHANGED);
  });

  it("holds nothing without a declaration, or when the tax is the same", async () => {
    const without = world();
    without.tables.employee_tax_declarations = [];
    await saveDraft(without, 1000);
    expect(await finalize(without)).toMatchObject({ stage: "prepared" });

    const same = world();
    await saveDraft(same);
    same.tables.employee_tax_declarations[0].updated_at = new Date(
      Date.now() + 1000,
    ).toISOString();
    expect(await finalize(same)).toMatchObject({ stage: "prepared" });
  });

  it("stops when the save record cannot be read", async () => {
    const db = world();
    await saveDraft(db);
    await rejectProofs(db);
    const real = client(db);
    const broken = new Proxy(real, {
      get: (target, key) =>
        key === "from"
          ? (table: string) => {
              if (table !== "audit_logs")
                return (target.from as (t: string) => unknown).call(
                  target,
                  table,
                );
              const chain: object = new Proxy(
                {},
                {
                  get: (_, step) =>
                    step === "then"
                      ? (resolve: (v: unknown) => void) =>
                          resolve({ data: null, error: { message: "boom" } })
                      : () => chain,
                },
              );
              return chain;
            }
          : Reflect.get(target, key),
    });
    await expect(finalizeAndSettleFnfCore(broken, "set-1", HR)).rejects.toThrow(
      "Could not check whether the tax declaration changed.",
    );
  });
});
