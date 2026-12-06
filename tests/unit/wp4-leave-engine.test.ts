import { describe, it, expect, afterEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  accrueMonthlyLeaveBalances,
  getOrInitializeLeaveBalance,
  creditCompOffIfEligible,
} from "@/lib/leave-balance.server";
import { getCurrentYearInIst, getCurrentMonthInIst } from "@/lib/timezone";
import { setSimulatedTime, restoreRealTime } from "../fixtures/time-control";

/** The leave-balance engine takes the admin client type; the in-memory client implements its surface. */
type LeaveDb = Parameters<typeof accrueMonthlyLeaveBalances>[0];

const CL_CODE = "code-cl";

describe("WP4: F16 idempotent accrual + IST year/month boundary", () => {
  afterEach(() => {
    restoreRealTime();
  });

  it("credits a month's accrual once even when called twice (retry-safe)", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.leave_rules = [
      {
        id: "rule-1",
        code_id: CL_CODE,
        team_id: null,
        monthly_allowance: 1,
        annual_quota: 12,
        max_carry_forward: 3,
        requires_balance_check: true,
      },
    ];
    const client = db.createClient() as unknown as LeaveDb;

    const first = await accrueMonthlyLeaveBalances(client, 2026, 6);
    expect(first.processed).toBe(1);
    expect(first.skipped).toBe(0);

    const second = await accrueMonthlyLeaveBalances(client, 2026, 6);
    expect(second.processed).toBe(0);
    expect(second.skipped).toBe(1);

    const balance = await getOrInitializeLeaveBalance(
      client,
      "e1",
      2026,
      CL_CODE,
    );
    expect(balance.accrued_days).toBe(1); // not 2 — the retry was a no-op
  });

  it("credits a new month's accrual normally after a prior month was already credited", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.leave_rules = [
      {
        id: "rule-1",
        code_id: CL_CODE,
        team_id: null,
        monthly_allowance: 1,
        annual_quota: 12,
        max_carry_forward: 3,
        requires_balance_check: true,
      },
    ];
    const client = db.createClient() as unknown as LeaveDb;

    await accrueMonthlyLeaveBalances(client, 2026, 6);
    const july = await accrueMonthlyLeaveBalances(client, 2026, 7);
    expect(july.processed).toBe(1);
    expect(july.skipped).toBe(0);

    const balance = await getOrInitializeLeaveBalance(
      client,
      "e1",
      2026,
      CL_CODE,
    );
    expect(balance.accrued_days).toBe(2);
  });

  it("getCurrentYearInIst/getCurrentMonthInIst use IST, not server UTC, across a year boundary", () => {
    // 2026-12-31T19:00:00Z is 2027-01-01T00:30 IST (UTC+5:30) — already
    // the next year and month in IST, even though UTC still says December.
    setSimulatedTime("2026-12-31T19:00:00Z");
    expect(getCurrentYearInIst()).toBe(2027);
    expect(getCurrentMonthInIst()).toBe(1);
  });

  it("getCurrentYearInIst/getCurrentMonthInIst stay in the prior year/month just before the IST boundary", () => {
    // 2026-12-31T18:00:00Z is 2026-12-31T23:30 IST — still December 2026.
    setSimulatedTime("2026-12-31T18:00:00Z");
    expect(getCurrentYearInIst()).toBe(2026);
    expect(getCurrentMonthInIst()).toBe(12);
  });
});

describe("WP4: F29 comp-off credit race safety and treatment-derived eligibility", () => {
  function makeDb() {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      {
        id: TEST_IDS.employees.employee,
        user_id: TEST_IDS.users.employee,
        active: true,
        team_id: null,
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
        id: "code-custom-wfh",
        short_code: "XWFH",
        label: "Custom paid-working code",
        payroll_treatment: "paid_working",
      },
      {
        id: "code-unpaid",
        short_code: "LWP",
        label: "Unpaid",
        payroll_treatment: "unpaid_loss_of_pay",
      },
      {
        id: "code-ccl",
        short_code: "CCL",
        label: "Comp-off",
        payroll_treatment: "leave_deduction",
        is_comp_off_credit_target: true,
      },
    ];
    db.tables.company_holidays = [
      {
        id: "h1",
        date: "2026-01-26",
        name: "Republic Day",
        is_optional: false,
        year: 2026,
      },
    ];
    // WP 4.7: a credit needs the minimum worked hours on that date.
    db.tables.work_sessions = [
      {
        employee_id: TEST_IDS.employees.employee,
        date: "2026-01-26",
        worked_minutes: 480,
      },
    ];
    return db;
  }

  it("two concurrent credit attempts for the same employee/date produce exactly one credit", async () => {
    const db = makeDb();
    const client = db.createClient() as unknown as LeaveDb;

    const [a, b] = await Promise.all([
      creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-01-26",
        codeShortCode: "P",
      }),
      creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-01-26",
        codeShortCode: "P",
      }),
    ]);

    const outcomes = [a, b];
    const raisedCount = outcomes.filter(
      (o) => o.reason === "pending_approval",
    ).length;
    expect(raisedCount).toBe(1);
    expect(outcomes.some((o) => o.reason === "already_credited")).toBe(true);

    // One pending credit row, and nothing on the balance until approval.
    const credits = db.tables.comp_off_credits.filter(
      (c: Record<string, unknown>) => c.date === "2026-01-26",
    );
    expect(credits.length).toBe(1);
    expect(credits[0].status).toBe("pending");
  });

  it("derives eligibility from Payroll Treatment, not a hard-coded short-code list — a custom paid-working code credits too", async () => {
    const db = makeDb();
    const client = db.createClient() as unknown as LeaveDb;

    const res = await creditCompOffIfEligible(client, {
      employeeId: TEST_IDS.employees.employee,
      date: "2026-01-26",
      codeShortCode: "XWFH",
    });
    expect(res.reason).toBe("pending_approval");
  });

  it("a code marked unpaid_loss_of_pay (even if not in the old hard-coded list) never credits", async () => {
    const db = makeDb();
    const client = db.createClient() as unknown as LeaveDb;

    const res = await creditCompOffIfEligible(client, {
      employeeId: TEST_IDS.employees.employee,
      date: "2026-01-26",
      codeShortCode: "LWP",
    });
    expect(res.credited).toBe(false);
    expect(res.reason).toBe("not_working_code");
  });

  it("skips crediting when no attendance code is configured as the comp-off target", async () => {
    const db = makeDb();
    db.tables.attendance_codes = db.tables.attendance_codes.map(
      (c: Record<string, unknown>) => ({
        ...c,
        is_comp_off_credit_target: false,
      }),
    );
    const client = db.createClient() as unknown as LeaveDb;

    const res = await creditCompOffIfEligible(client, {
      employeeId: TEST_IDS.employees.employee,
      date: "2026-01-26",
      codeShortCode: "P",
    });
    expect(res.credited).toBe(false);
    expect(res.reason).toBe("no_comp_off_code_configured");
  });

  it("working on a regular (non-holiday, non-week-off) day credits nothing", async () => {
    const db = makeDb();
    db.tables.company_holidays = [];
    const client = db.createClient() as unknown as LeaveDb;

    // 2026-01-27 is a Tuesday — a regular working day, no holiday configured.
    const res = await creditCompOffIfEligible(client, {
      employeeId: TEST_IDS.employees.employee,
      date: "2026-01-27",
      codeShortCode: "P",
    });
    expect(res.credited).toBe(false);
    expect(res.reason).toBe("regular_workday");
  });
});
