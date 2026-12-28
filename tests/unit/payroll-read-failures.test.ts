/**
 * A failed database read stops the payroll step that needs it. Before this, several reads ignored
 * their error: a failed salary-rule, holiday or deduction read silently produced payroll with the
 * wrong numbers, and a failed employee read let finalize skip every check.
 *
 * The cores take their admin client from a dynamic import, so the suite replaces that module with
 * the in-memory database for its own run. Every read of one table is made to fail with a timeout.
 */
import { beforeEach, describe, expect, it, mock } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => (currentAdmin as any)[p] }),
}));

const payroll = await import("@/lib/payroll.server");

/** Every read of `table` fails; everything else works. */
function failing(client: any, table: string) {
  const bad: any = new Proxy(function () {}, {
    get: (_t, p) =>
      p === "then"
        ? (ok: any) =>
            ok({
              data: null,
              count: null,
              error: { code: "57014", message: "timeout" },
            })
        : () => bad,
  });
  return new Proxy(client, {
    get: (t, p) =>
      p === "from" ? (n: string) => (n === table ? bad : t.from(n)) : t[p],
  });
}

/** Service-role client for the cores, plus a user client whose only job is the permission check. */
function contextFor(db: InMemoryTestDatabase) {
  const supabase: any = db.createClient();
  supabase.rpc = async (name: string, args: Record<string, unknown>) =>
    name === "can" ? { data: true, error: null } : db.callRpc(name, args);
  return { supabase, userId: "usr-hr" };
}

const RUN = "run-1";
const PERIOD = { period_start: "2026-01-01", period_end: "2026-01-31" };

function seed(db: InMemoryTestDatabase, opts: { calculated?: boolean } = {}) {
  db.tables.employees.push({
    id: "e1",
    user_id: "usr-e1",
    name: "Asha",
    team_id: null,
    location_id: null,
    join_date: "2020-01-01",
    exit_date: null,
    active: true,
    base_salary: 50000,
    offboarding_status: null,
    is_pf_eligible: false,
    is_esi_eligible: false,
    pan: "ABCDE1234F",
  });
  db.tables.attendance_codes.push({
    id: "c-p",
    short_code: "P",
    label: "Present",
    payroll_treatment: "paid_working",
    day_weight: 1,
    archived: false,
  });
  db.tables.employee_salary_history.push({
    id: "h-1",
    employee_id: "e1",
    base_salary: 50000,
    effective_from: "2020-01-01",
    effective_to: null,
  });
  db.tables.payroll_runs.push({
    id: RUN,
    team_id: null,
    status: "draft",
    calculated_at: opts.calculated ? "2026-02-01T00:00:00Z" : null,
    input_hash: null,
    rule_snapshot: null,
    ...PERIOD,
  });
  db.tables.payslips.push({
    id: "slip-1",
    payroll_run_id: RUN,
    employee_id: "e1",
    employee_name: "Asha",
    gross_pay: 1234,
    net_pay: 1234,
    total_deductions: 0,
    deductions: 0,
    reimbursements: 0,
    deduction_pf: 0,
    deduction_esi: 0,
    deduction_pt: 0,
    deduction_tds: 0,
    deduction_other: 0,
    manual_deductions: null,
  });
}

let db: InMemoryTestDatabase;
beforeEach(() => {
  db = new InMemoryTestDatabase();
  currentAdmin = db.createClient();
});

describe("create run: a failed salary-rule read creates no run", () => {
  it("rejects and writes no payroll_runs row", async () => {
    seed(db);
    db.tables.payroll_runs = [];
    currentAdmin = failing(db.createClient(), "salary_rules");

    await expect(
      payroll.createPayrollRunCore(
        { month: "2026-01", teamId: null },
        contextFor(db),
      ),
    ).rejects.toThrow("Could not load the salary rules.");
    expect(db.tables.payroll_runs).toEqual([]);
  });
});

describe("calculate: a failed read stops before any payslip is replaced", () => {
  // The message is the one the failing read reports, so the test fails for that reason and not another.
  const cases: [string, string][] = [
    ["attendance_codes", "Could not load the attendance codes."],
    ["company_holidays", "Could not load the company holidays."],
    ["leave_balances", "Could not load this list."],
    ["employee_salary_history", "Could not load this list."],
    ["fnf_settlements", "Could not load the settlements."],
  ];
  for (const [table, message] of cases) {
    it(`rejects when ${table} fails and keeps the stored payslips`, async () => {
      seed(db);
      const before = structuredClone(db.tables.payslips);
      currentAdmin = failing(db.createClient(), table);

      await expect(
        payroll.calculatePayrollRunCore({ runId: RUN }, contextFor(db)),
      ).rejects.toThrow(message);
      expect(db.tables.payslips).toEqual(before);
    });
  }
});

describe("finalize: a failed read leaves the run unfinalized", () => {
  it("rejects when employees fails and the run is not finalized", async () => {
    seed(db, { calculated: true });
    currentAdmin = failing(db.createClient(), "employees");

    await expect(
      payroll.finalizePayrollRunCore({ runId: RUN }, contextFor(db)),
    ).rejects.toThrow("Could not load the employees.");
    expect(db.tables.payroll_runs[0].status).toBe("draft");
  });
});

describe("salary history beyond 1,000 rows", () => {
  it("uses the last revision for an employee with 1,001 revisions", async () => {
    seed(db);
    // 1,001 revisions; the last one (base 2000) is the one in force for the period.
    db.tables.employee_salary_history = Array.from(
      { length: 1001 },
      (_, i) => ({
        id: `h-${String(i).padStart(4, "0")}`,
        employee_id: "e1",
        base_salary: 1000 + i,
        effective_from: new Date(Date.UTC(2000, 0, 1) + i * 86_400_000)
          .toISOString()
          .slice(0, 10),
        effective_to: null,
      }),
    );
    db.tables.employee_salary_history[1000].base_salary = 2000;
    await payroll.calculatePayrollRunCore({ runId: RUN }, contextFor(db));
    const many = db.tables.payslips.find((p) => p.payroll_run_id === RUN);

    const single = new InMemoryTestDatabase();
    seed(single);
    single.tables.employee_salary_history[0].base_salary = 2000;
    currentAdmin = single.createClient();
    await payroll.calculatePayrollRunCore({ runId: RUN }, contextFor(single));
    const one = single.tables.payslips.find((p) => p.payroll_run_id === RUN);

    expect(many?.gross_pay).toBeDefined();
    expect(many?.gross_pay).toBe(one?.gross_pay);
  });
});
