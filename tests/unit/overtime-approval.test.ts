import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isOvertimeTableMissing,
  overtimeDecisionError,
  overtimeFingerprint,
  payableOvertimeHours,
  pendingOvertimeFinalizeError,
  pendingOvertimeHours,
  planOvertimeSync,
  withOvertimeFingerprint,
  type OvertimeRow,
} from "../../src/lib/overtime-approval.server";
import {
  computePayslip,
  DEFAULT_RULE,
  type Payslip,
  type RuleParams,
} from "../../src/lib/payroll";
import { renderPayslipPdf } from "../../src/lib/payroll.server";
import { extractPdfText } from "../../src/lib/pdf.server";
import {
  computeOvertimeAndNightHours,
  overtimeByDay,
  type WorkSession,
} from "../../src/lib/worktime";

const ROOT = join(import.meta.dir, "../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

let seq = 0;
/** A closed session on `date` (IST) lasting `hours`, worked_minutes stored. */
function session(
  date: string,
  hours: number,
  opts: { auto?: boolean; open?: boolean; employee?: string } = {},
): WorkSession {
  const start = new Date(`${date}T09:00:00+05:30`);
  const end = new Date(start.getTime() + hours * 3_600_000);
  return {
    id: `s${++seq}`,
    employee_id: opts.employee ?? "e1",
    date,
    check_in_at: start.toISOString(),
    check_out_at: opts.open ? null : end.toISOString(),
    auto_checked_out: opts.auto ?? false,
    worked_minutes: opts.open ? null : Math.round(hours * 60),
    break_minutes: 0,
    note: null,
  };
}

const RULE: Partial<RuleParams> = {
  ot_daily_threshold_hours: 9,
  ot_weekly_threshold_hours: 48,
  rounding_rule: "none",
} satisfies Partial<RuleParams>;

function row(partial: Partial<OvertimeRow>): OvertimeRow {
  return {
    id: partial.id ?? `r-${partial.work_date}`,
    employee_id: partial.employee_id ?? "e1",
    work_date: partial.work_date ?? "2026-11-02",
    hours: partial.hours ?? 1,
    worked_minutes: partial.worked_minutes ?? 600,
    status: partial.status ?? "pending",
    approved_hours: partial.approved_hours ?? null,
  };
}

describe("overtime by day", () => {
  it("turns hours over the daily threshold into overtime on that day", () => {
    const days = overtimeByDay([session("2026-11-02", 11)], RULE);
    expect(days).toEqual([
      { date: "2026-11-02", hours: 2, workedMinutes: 660 },
    ]);
  });

  it("never produces overtime from a session that was checked out automatically", () => {
    const days = overtimeByDay(
      [session("2026-11-02", 14, { auto: true }), session("2026-11-03", 8)],
      RULE,
    );
    expect(days).toEqual([]);
  });

  it("ignores open sessions with no check-out", () => {
    expect(
      overtimeByDay([session("2026-11-02", 0, { open: true })], RULE),
    ).toEqual([]);
  });

  it("puts weekly excess on the day that crosses the weekly threshold", () => {
    // Mon-Sat 2026-11-02..07, 9 h each = 54 regular hours; weekly limit 48.
    const dates = ["02", "03", "04", "05", "06", "07"].map(
      (d) => `2026-11-${d}`,
    );
    const days = overtimeByDay(
      dates.map((d) => session(d, 9)),
      RULE,
    );
    // 5 days = 45 h; Saturday takes the total to 54, so 6 h of Saturday are overtime.
    expect(days).toEqual([
      { date: "2026-11-07", hours: 6, workedMinutes: 540 },
    ]);
  });

  it("adds up to the same total as the old calculation once automatic check-outs are removed", () => {
    const sessions = [
      session("2026-11-02", 10),
      session("2026-11-03", 12),
      session("2026-11-04", 9),
      session("2026-11-05", 9.5),
      session("2026-11-06", 9),
      session("2026-11-07", 9),
      session("2026-11-08", 6),
      session("2026-11-09", 13, { auto: true }),
    ];
    const byDay = overtimeByDay(sessions, RULE);
    const total = byDay.reduce((s, d) => s + d.hours, 0);
    const old = computeOvertimeAndNightHours(
      sessions.filter((s) => !s.auto_checked_out),
      RULE,
    ).overtimeHours;
    expect(Math.round(total * 100) / 100).toBe(old);
  });
});

describe("pending overtime sync", () => {
  it("inserts new days, refreshes pending ones, drops pending ones that disappeared and never touches decided ones", () => {
    const existing = [
      row({
        id: "p-changed",
        work_date: "2026-11-02",
        hours: 1,
        worked_minutes: 600,
      }),
      row({ id: "p-gone", work_date: "2026-11-03", hours: 2 }),
      row({
        id: "a-kept",
        work_date: "2026-11-04",
        hours: 3,
        status: "approved",
        approved_hours: 3,
      }),
      row({
        id: "r-kept",
        work_date: "2026-11-05",
        hours: 1,
        status: "rejected",
      }),
      row({ id: "out-of-range", work_date: "2026-10-01", hours: 1 }),
    ];
    const computed = new Map([
      [
        "e1",
        [
          { date: "2026-11-02", hours: 2, workedMinutes: 660 },
          { date: "2026-11-04", hours: 1, workedMinutes: 600 },
          { date: "2026-11-06", hours: 1.5, workedMinutes: 630 },
        ],
      ],
    ]);
    const plan = planOvertimeSync({
      existing,
      computed,
      employeeIds: ["e1"],
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(plan.inserts).toEqual([
      {
        employee_id: "e1",
        work_date: "2026-11-06",
        hours: 1.5,
        worked_minutes: 630,
      },
    ]);
    expect(plan.updates).toEqual([
      { id: "p-changed", hours: 2, worked_minutes: 660 },
    ]);
    expect(plan.deletes).toEqual(["p-gone"]);
  });

  it("leaves employees outside the sync alone", () => {
    const plan = planOvertimeSync({
      existing: [row({ employee_id: "e2", work_date: "2026-11-02" })],
      computed: new Map(),
      employeeIds: ["e1"],
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(plan.deletes).toEqual([]);
  });
});

describe("what payroll pays", () => {
  it("pays approved hours only, capped at what the sessions show now", () => {
    const rows = [
      row({
        work_date: "2026-11-02",
        status: "approved",
        approved_hours: 2,
        hours: 2,
      }),
      row({
        work_date: "2026-11-03",
        status: "approved",
        approved_hours: 3,
        hours: 3,
      }),
      row({ work_date: "2026-11-04", status: "pending", hours: 4 }),
      row({ work_date: "2026-11-05", status: "rejected", hours: 5 }),
    ];
    const now = new Map([
      ["2026-11-02", 2],
      ["2026-11-03", 1], // corrected down after approval
      ["2026-11-04", 4],
      ["2026-11-05", 5],
    ]);
    expect(payableOvertimeHours(rows, now)).toBe(3);
    expect(pendingOvertimeHours(rows)).toBe(4);
  });

  it("computePayslip pays no overtime when approved hours are 0, even with long sessions", () => {
    const base = {
      approvedCodes: Array(30).fill("P"),
      scopedDays: 30,
      baseSalary: 52000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
      workSessions: [session("2026-11-02", 14)],
    };
    const unapproved = computePayslip({ ...base, approvedOtHours: 0 });
    expect(unapproved.overtime_hours).toBe(0);
    expect(unapproved.overtime_allowance).toBe(0);
    const approved = computePayslip({ ...base, approvedOtHours: 2 });
    expect(approved.overtime_hours).toBe(2);
    expect(approved.overtime_allowance).toBeGreaterThan(0);
  });

  it("the run passes approved hours, never raw sessions, to the payslip maths", () => {
    const src = read("src/lib/payroll.server.ts");
    expect(src).toContain("approvedOtHours,");
    expect(src).not.toContain("workSessions: employeeSessions");
    expect(src).toContain(
      "runOvertime.approvedHoursByEmployee.get(employee.id) ?? 0",
    );
    expect(src).toMatch(/BEFORE MIGRATION 0124 NO OVERTIME IS PAID/);
  });

  it("approved overtime is part of the run fingerprint (an approval after calculation marks it stale)", () => {
    const rows = [
      row({ work_date: "2026-11-02", status: "approved", approved_hours: 2 }),
      row({ work_date: "2026-11-03", status: "pending", hours: 1 }),
    ];
    expect(overtimeFingerprint(rows)).toBe("e1|2026-11-02|2");
    // Always appended, so a draft calculated before this change (overtime paid straight from the
    // sessions) no longer matches and must be recalculated before finalize.
    expect(withOvertimeFingerprint("base", "")).not.toBe("base");
    expect(withOvertimeFingerprint("base", "x")).not.toBe(
      withOvertimeFingerprint("base", ""),
    );
    const src = read("src/lib/payroll.server.ts");
    expect(
      src.match(/withOvertimeFingerprint\(/g)?.length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("finalize", () => {
  it("refuses while overtime in the period still waits for a manager", () => {
    expect(pendingOvertimeFinalizeError(0)).toBeNull();
    expect(pendingOvertimeFinalizeError(2)).toMatch(/2 day\(s\) of overtime/);
    expect(read("src/lib/payroll.server.ts")).toContain(
      "if (overtimeProblem) throw new Error(overtimeProblem);",
    );
  });
});

describe("before migration 0124", () => {
  it("only a missing table means no overtime; other errors are real errors", () => {
    expect(isOvertimeTableMissing({ code: "42P01" })).toBe(true);
    expect(isOvertimeTableMissing({ code: "PGRST205" })).toBe(true);
    expect(
      isOvertimeTableMissing({
        message: 'relation "public.overtime_requests" does not exist',
      }),
    ).toBe(true);
    expect(isOvertimeTableMissing({ code: "57014", message: "timeout" })).toBe(
      false,
    );
    expect(isOvertimeTableMissing(null)).toBe(false);
  });
});

describe("manager decision", () => {
  const pending = { employee_id: "e1", status: "pending" as const, hours: 2 };
  const ok = {
    row: pending,
    callerEmployeeId: "m1",
    mayApprove: true,
    action: "approve" as const,
    comment: null,
    expectedHours: 2,
  };

  it("allows a manager with approval rights", () => {
    expect(overtimeDecisionError(ok)).toBeNull();
  });
  it("refuses a person's own overtime", () => {
    expect(overtimeDecisionError({ ...ok, callerEmployeeId: "e1" })).toMatch(
      /own overtime/,
    );
  });
  it("refuses someone without approval rights", () => {
    expect(overtimeDecisionError({ ...ok, mayApprove: false })).toMatch(
      /can't approve/,
    );
  });
  it("needs a reason to reject", () => {
    expect(
      overtimeDecisionError({ ...ok, action: "reject", comment: " " }),
    ).toMatch(/reason/);
    expect(
      overtimeDecisionError({ ...ok, action: "reject", comment: "Not agreed" }),
    ).toBeNull();
  });
  it("refuses a second decision and a decision on changed hours", () => {
    expect(
      overtimeDecisionError({ ...ok, row: { ...pending, status: "approved" } }),
    ).toMatch(/already been decided/);
    expect(overtimeDecisionError({ ...ok, expectedHours: 1.5 })).toMatch(
      /changed/,
    );
    expect(overtimeDecisionError({ ...ok, row: null })).toMatch(/not found/);
  });
  it("the server takes the actor from the session and audits the decision", () => {
    const src = read("src/lib/overtime-approval.server.ts");
    expect(src).toContain("decided_by_user_id: context.userId");
    expect(src).toContain('"request.approve", row.employee_id');
    expect(src).toMatch(
      /recordAuditLog\([\s\S]*overtime_approved[\s\S]*critical: true/,
    );
    expect(src).toContain('.eq("status", "pending")');
  });
});

describe("migration 0124", () => {
  const sql = read("drizzle/migrations/0124_overtime_approval.sql");
  it("creates the table with RLS on and no browser write policy", () => {
    expect(sql).toContain(
      "CREATE TABLE IF NOT EXISTS public.overtime_requests",
    );
    expect(sql).toContain(
      "ALTER TABLE public.overtime_requests ENABLE ROW LEVEL SECURITY",
    );
    expect(sql).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)/i);
    expect(sql).toMatch(
      /REVOKE INSERT, UPDATE, DELETE.*FROM anon, authenticated/,
    );
    expect(sql).toContain("UNIQUE (employee_id, work_date)");
  });
  it("approvals inbox shows the overtime section", () => {
    expect(read("src/routes/_authenticated/approvals.tsx")).toContain(
      "<OvertimeSection />",
    );
  });
});

describe("taxable reimbursement claims (job A)", () => {
  const src = read("src/lib/payroll.server.ts");
  it("loads claims before the tax inputs and adds the taxable part to the year's income once", () => {
    const claims = src.indexOf("await loadRunReimbursements(");
    const tax = src.indexOf("await loadRunTaxInputs(db, run, employees);");
    expect(claims).toBeGreaterThan(0);
    expect(claims).toBeLessThan(tax);
    expect(src).toMatch(
      /ytdGross: round2\(\s*Number\(employeeTax\.taxProfile\.ytdGross \?\? 0\) \+\s*taxableClaimTotal/,
    );
    // never added to the monthly gross that the projection multiplies
    expect(src).not.toMatch(/currentMonthGross[^\n]*taxable/i);
  });
  it("treats a missing taxable column (before 0136) as all non-taxable", () => {
    expect(src).toMatch(
      /if \(isMissingColumnError\(error\)\)\s*return \{ thisRun, taxableIds \}/,
    );
  });

  it("lists taxable claims separately on the payslip", async () => {
    const payslip = {
      id: "p1",
      payroll_run_id: "r1",
      employee_id: "e1",
      employee_name: "Asha Rao",
      period_start: "2026-11-01",
      period_end: "2026-11-30",
      pan: null,
      uan: null,
      esi_number: null,
      pdf_url: null,
      created_at: "2026-12-01T00:00:00Z",
      present_days: 30,
      paid_holidays: 0,
      week_offs: 0,
      on_duty_wfh_days: 0,
      comp_off_days: 0,
      casual_leave_days: 0,
      late_arrivals: 0,
      loss_of_pay_days: 0,
      payable_days: 30,
      base_salary: 50000,
      gross_pay: 50000,
      basic_wage: 25000,
      hra: 0,
      special_allowance: 25000,
      overtime_hours: 0,
      overtime_allowance: 0,
      deduction_pf: 0,
      deduction_esi: 0,
      deduction_pt: 0,
      deduction_tds: 0,
      deduction_other: 0,
      total_deductions: 0,
      deductions: 0,
      net_pay: 53500,
      reimbursements: 3500,
      reimbursement_items: [
        {
          claim_id: "c1",
          amount: 1500,
          expense_date: "2026-11-10",
          category: "Travel",
          description: "",
          taxable: false,
        },
        {
          claim_id: "c2",
          amount: 2000,
          expense_date: "2026-11-12",
          category: "Internet",
          description: "",
          taxable: true,
        },
      ],
    } as unknown as Payslip;
    const text = extractPdfText(
      await renderPayslipPdf(payslip, "Engineering", null, DEFAULT_RULE),
    );
    expect(text).toContain("Reimbursements (non-taxable)");
    expect(text).toContain("Reimbursements (taxable, TDS applied)");
    expect(text).toContain("2,000.00");
  });
});
