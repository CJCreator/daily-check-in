/** Payroll and reminder cases found in review. Each one describes the correct result. */
import { describe, expect, it, mock } from "bun:test";
import { remindWaitingCancellations } from "@/lib/chain-flow.server";
import { computePayslip, requestedDeductions } from "@/lib/payroll";
import {
  hrContext,
  markDays,
  payrollWorld,
  RUN,
} from "../fixtures/payroll-run-world";
import { InMemoryTestDatabase } from "../fixtures/test-db";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => currentAdmin[p] }),
}));
const { calculatePayrollRunCore } = await import("@/lib/payroll.server");

async function pay(db: any) {
  currentAdmin = db.createClient();
  await calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  const s = db.tables.payslips[0];
  return {
    gross: s.gross_pay,
    unpaid: s.loss_of_pay_days,
    payable: s.payable_days,
  };
}
let n = 0;
const entry = (db: any, date: string, code_id: string, slot = "full_day") =>
  db.tables.attendance_entries.push({
    id: `x${n++}`,
    employee_id: "e1",
    date,
    code_id,
    slot,
    approval_state: "approved",
    updated_at: `${date}T00:00:00Z`,
  });
const request = (db: any, date: string) =>
  db.tables.leave_requests.push({
    id: `r${n++}`,
    employee_id: "e1",
    date,
    code_id: "c-cl",
    slot: "full_day",
    status: "approved",
    visible_status: "approved",
    cancellation_requested_at: null,
  });
const balance = (
  db: any,
  year: number,
  accrued_days: number,
  months: number[],
) => {
  db.tables.leave_balances.push({
    id: "b",
    employee_id: "e1",
    code_id: "c-cl",
    year,
    accrued_days,
    carried_forward_days: 0,
    used_days: 0,
  });
  for (const month of months)
    db.tables.leave_accrual_log.push({
      id: `l${n++}`,
      employee_id: "e1",
      code_id: "c-cl",
      year,
      month,
      amount: 1,
    });
};

describe("item 3: a salary change on 11 July 2026 (31 days)", () => {
  const world = (extra?: string) => {
    const db = payrollWorld({
      from: "2026-07-01",
      to: "2026-07-31",
      salary: 120000,
    });
    db.tables.employee_salary_history.length = 0;
    db.tables.employee_salary_history.push(
      {
        id: "h1",
        employee_id: "e1",
        base_salary: 60000,
        effective_from: "2020-01-01",
        effective_to: "2026-07-10",
      } as any,
      {
        id: "h2",
        employee_id: "e1",
        base_salary: 120000,
        effective_from: "2026-07-11",
        effective_to: null,
      } as any,
    );
    for (const d of [13, 14, 15, 16, 17, 20, 21])
      entry(db, `2026-07-${d}`, "c-p");
    if (extra) entry(db, extra, "c-p", "first_half");
    return db;
  };
  it("an extra half day never lowers pay", async () => {
    const before = await pay(world());
    const after = await pay(world("2026-07-08"));
    expect(after.gross).toBeGreaterThanOrEqual(before.gross);
  });
});

describe("item 3: standard days other than 30", () => {
  it("a 26-day rule keeps the pay it had for a person absent 15 of 26 working days", () => {
    const days = Array.from(
      { length: 30 },
      (_, i) => `2026-06-${String(i + 1).padStart(2, "0")}`,
    );
    const sunday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
    const dated = [
      ...days
        .filter((d) => !sunday(d))
        .slice(0, 11)
        .map((date) => ({ date, code: "P" })),
      ...days.filter(sunday).map((date) => ({ date, code: "WO" })),
    ];
    const r = computePayslip({
      approvedCodes: dated.map((d) => d.code),
      datedAttendance: dated,
      baseSalary: 60000,
      rule: {
        standard_days_per_period: 26,
        cl_monthly_allowance: 0,
        late_arrivals_per_lop: 3,
        pay_divisor_strategy: "fixed_standard_days",
        week_off_pattern: "six_day",
      },
      scopedDays: 30,
      calendarDaysInPeriod: 30,
      workingDaysInPeriod: 26,
      fullPeriod: true,
      scopedPeriod: { start: days[0], end: days[29] },
      periodStart: days[0],
      periodEnd: days[29],
      periodMonth: 6,
      periodYear: 2026,
      isPfEligible: false,
      isEsiEligible: false,
    } as any);
    expect(r.gross_pay).toBe(25384.62); // 60,000 less 15 x 60,000 / 26
  });
});

describe("item 10: a yearly limit already reached", () => {
  it("does not take back a credit that added nothing", async () => {
    // 8 days imported, then July to December credits of 1. The limit of 12 held the balance at 12.
    const db = payrollWorld({ from: "2026-11-01", to: "2026-11-30" });
    markDays(db, "2026-11-01", "2026-11-29");
    entry(db, "2026-11-30", "c-cl");
    request(db, "2026-11-30");
    for (let d = 1; d <= 11; d++) {
      const date = `2026-09-${String(d).padStart(2, "0")}`;
      entry(db, date, "c-cl");
      request(db, date);
    }
    balance(db, 2026, 12, [7, 8, 9, 10, 11, 12]);
    db.tables.leave_rules.push({
      id: "lr",
      code_id: "c-cl",
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 3,
    } as any);
    const r = await pay(db);
    expect(r).toMatchObject({ unpaid: 0, gross: 60000 });
  });
});

describe("item 1: leave that was already Loss of Pay", () => {
  it("is not charged again to the next month's credit", async () => {
    // One day earned a month. Three days marked in January: 1 covered, 2 docked. One in February.
    const db = payrollWorld({ from: "2026-02-01", to: "2026-02-28" });
    markDays(db, "2026-02-01", "2026-02-27");
    entry(db, "2026-02-28", "c-cl");
    for (const d of [28, 29, 30]) entry(db, `2026-01-${d}`, "c-cl");
    balance(db, 2026, 2, [1, 2]);
    const r = await pay(db);
    expect(r.unpaid).toBe(0);
  });
});

describe("item 5: a deduction HR lowered before this change", () => {
  const row = (gross_pay: number, total_deductions: number) => ({
    gross_pay,
    total_deductions,
    deduction_other: 1000,
    manual_deductions: {
      other: true,
      itemized_deductions: [{ id: "l", name: "Loan recovery", amount: 5000 }],
    },
  });
  it("stays lowered when pay was enough", () =>
    expect(requestedDeductions(row(60000, 1200)).other).toBe(1000));
  it("goes back to the itemised amount when pay had run out", () =>
    expect(requestedDeductions(row(1200, 1200)).other).toBe(5000));
});

describe("item 58: who is reminded of a waiting cancellation", () => {
  const world = (manager: "active" | "left" | "none", month?: string) => {
    const db = new InMemoryTestDatabase();
    const person = (id: string, active = true) =>
      ({
        id,
        user_id: `usr-${id}`,
        name: id,
        active,
        status: active ? "active" : "inactive",
      }) as any;
    db.tables.user_roles.push(
      { user_id: "usr-hr", role: "hr_admin" },
      { user_id: "usr-m", role: "manager" },
    );
    db.tables.employees.push(
      { ...person("e1"), team_id: "t1" },
      person("hr"),
      person("m", manager !== "left"),
    );
    db.tables.teams.push({
      id: "t1",
      name: "T",
      lead_employee_id: null,
    } as any);
    if (manager !== "none")
      (db.tables as any).manager_teams.push({
        team_id: "t1",
        manager_employee_id: "m",
      });
    (db.tables as any).approval_chain_stages.push({
      id: "s1",
      chain_id: "ch",
      stage_order: 1,
      approver_role: "manager",
      timeout_days: null,
    });
    db.tables.leave_requests.push({
      id: "l-1",
      employee_id: "e1",
      date: "2026-01-12",
      status: "approved",
      chain_id: "ch",
      cancellation_requested_at: "2026-02-01T00:00:00Z",
    } as any);
    if (month)
      db.tables.payroll_runs.push({
        id: "p",
        team_id: null,
        status: month,
        period_start: "2026-01-01",
        period_end: "2026-01-31",
      } as any);
    return db;
  };
  const told = async (db: any) => {
    await remindWaitingCancellations(db.createClient());
    return db.tables.notifications;
  };
  it("the manager", async () =>
    expect((await told(world("active"))).map((x: any) => x.user_id)).toEqual([
      "usr-m",
    ]));
  it("HR when the only approver has left", async () =>
    expect((await told(world("left"))).map((x: any) => x.user_id)).toContain(
      "usr-hr",
    ));
  it("HR when the team has no manager", async () =>
    expect((await told(world("none"))).map((x: any) => x.user_id)).toContain(
      "usr-hr",
    ));
  it("does not say payroll is held when that month is already published", async () =>
    expect(
      (await told(world("active", "published")))
        .map((x: any) => x.message)
        .join(),
    ).not.toContain("can't be finalized"));
});

describe("item 58: a waiting cancellation on a route with no steps", () => {
  it("goes to the HR users, never to the person who asked", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.user_roles.push(
      { user_id: "usr-e1", role: "hr_admin" },
      { user_id: "usr-hr", role: "hr_admin" },
      { user_id: "usr-admin", role: "admin" },
    );
    db.tables.employees.push({
      id: "e1",
      user_id: "usr-e1",
      name: "Asha",
      team_id: null,
      active: true,
    } as any);
    db.tables.leave_requests.push({
      id: "l-1",
      employee_id: "e1",
      date: "2026-01-12",
      status: "approved",
      chain_id: null,
      cancellation_requested_at: "2026-02-01T00:00:00Z",
    } as any);

    await remindWaitingCancellations(db.createClient() as any);

    expect(db.tables.notifications.map((n: any) => n.user_id)).toEqual([
      "usr-hr",
    ]);
  });
});

describe("leave asked for on a day HR then marked worked", () => {
  // One day earned, one Casual Leave marked on 30 April, an approved request on a day now Present.
  const world = (requested: string) => {
    const db = payrollWorld({ from: "2026-04-01", to: "2026-04-30" });
    markDays(db, "2026-04-01", "2026-04-29");
    entry(db, "2026-04-30", "c-cl");
    balance(db, 2026, 1, []);
    request(db, requested);
    return db;
  };

  it("does not dock the leave taken later in the same month", async () => {
    expect(await pay(world("2026-04-10"))).toMatchObject({
      unpaid: 0,
      gross: 60000,
    });
  });

  it("does not dock the next month's leave", async () => {
    const db = world("2026-03-10");
    entry(db, "2026-03-10", "c-p");
    expect(await pay(db)).toMatchObject({ unpaid: 0, gross: 60000 });
  });
});
