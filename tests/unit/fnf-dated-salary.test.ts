/**
 * Wave 4 money-3: a settlement uses the salary in force on the Last Working Day, as a payroll run
 * does. Gratuity, encashment and notice follow that salary; the exit month is split at a
 * mid-month revision; a revision dated after the Last Working Day never counts.
 */
import { describe, it, expect } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { calculateFnfDraftCore } from "@/lib/fnf.server";

/** Joined 2020-01-01; 50,000 until 2026-06-15, 60,000 from 2026-06-16; present every day of June. */
async function draftFor(lwd: string, withHistory: boolean) {
  const db = new InMemoryTestDatabase();
  const E = "e1";
  const days = Number(lwd.slice(8));
  db.tables.employees = [
    {
      id: E,
      user_id: "u",
      name: "A",
      active: true,
      team_id: null,
      join_date: "2020-01-01",
      base_salary: 60000,
      is_pf_eligible: false,
      is_esi_eligible: false,
      monthly_tds: 0,
      offboarding_status: "clearance_pending",
      last_working_day: lwd,
    },
  ];
  db.tables.employee_salary_history = withHistory
    ? [
        {
          id: "h2",
          employee_id: E,
          effective_from: "2026-06-16",
          effective_to: null,
          base_salary: 60000,
        },
        {
          id: "h1",
          employee_id: E,
          effective_from: "2020-01-01",
          effective_to: "2026-06-15",
          base_salary: 50000,
        },
      ]
    : [];
  db.tables.attendance_codes = [
    { id: "p", short_code: "P", label: "P", payroll_treatment: "paid_working" },
  ];
  db.tables.attendance_entries = Array.from({ length: days }, (_, i) => ({
    id: "a" + i,
    employee_id: E,
    date: `2026-06-${String(i + 1).padStart(2, "0")}`,
    code_id: "p",
    approval_state: "approved",
  }));
  for (const t of [
    "fnf_clearances",
    "leave_balances",
    "fnf_settings",
    "payroll_runs",
    "payslips",
    "leave_requests",
    "salary_rules",
  ]) {
    (db.tables as any)[t] = [];
  }
  db.tables.fnf_settlements = [
    {
      id: "s",
      employee_id: E,
      status: "clearance_pending",
      resignation_date: "2026-04-01",
      last_working_day: lwd,
      notice_required_days: 0,
      notice_waived: true,
      gratuity_waived: false,
    },
  ];
  return (await calculateFnfDraftCore(
    db.createSupabaseClient() as any,
    "s",
  )) as any;
}

describe("settlement uses the dated salary", () => {
  it("LWD 2026-06-30: the salary in force is 60,000 and the exit month is split", async () => {
    const r = await draftFor("2026-06-30", true);
    expect(r.base_salary).toBe(60000);
    expect(r.gratuity_amount).toBe(103846.15);
    expect(r.prorated_salary_amount).toBe(55000);
  });

  it("LWD 2026-06-20: the exit month is split and gratuity uses 60,000", async () => {
    const r = await draftFor("2026-06-20", true);
    expect(r.base_salary).toBe(60000);
    expect(r.gratuity_amount).toBe(103846.15);
    expect(r.prorated_salary_amount).toBe(35000.05);
  });

  it("LWD 2026-06-10: the salary in force is 50,000, so gratuity is lower", async () => {
    const r = await draftFor("2026-06-10", true);
    expect(r.base_salary).toBe(50000);
    expect(r.gratuity_amount).toBe(86538.46);
    expect(r.prorated_salary_amount).toBe(16666.67);
  });

  it("with no history rows the employee's base salary is used throughout", async () => {
    const r30 = await draftFor("2026-06-30", false);
    expect(r30.base_salary).toBe(60000);
    expect(r30.prorated_salary_amount).toBe(60000);

    const r20 = await draftFor("2026-06-20", false);
    expect(r20.base_salary).toBe(60000);
    expect(r20.prorated_salary_amount).toBe(40000);

    const r10 = await draftFor("2026-06-10", false);
    expect(r10.base_salary).toBe(60000);
    expect(r10.prorated_salary_amount).toBe(20000);
  });
});
