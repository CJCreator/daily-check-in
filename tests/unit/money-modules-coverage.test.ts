/**
 * Behavioural tests for the failure and edge paths of the two money-adjacent
 * server modules that the audit's coverage gate covers: leave-balance.server.ts
 * and chain-flow.server.ts. Each test asserts an outcome someone would care
 * about (no double credit, no self-approval, no silent overwrite), not a line.
 */
import { afterEach, describe, expect, it } from "bun:test";
import type { ChainStage } from "@/lib/approval";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  accrueMonthlyLeaveBalances,
  approveCompOffCredit,
  creditCompOffIfEligible,
  getOrInitializeLeaveBalance,
  recordLeaveConsumption,
  restoreLeaveConsumption,
  rolloverAnnualBalances,
} from "@/lib/leave-balance.server";
import {
  findActionableStage,
  sweepApprovalTimeouts,
} from "@/lib/chain-flow.server";

const CL = "code-cl";
const TEN_DAYS_AGO = () => new Date(Date.now() - 10 * 86_400_000).toISOString();

/** The server modules take the admin Supabase client; the in-memory one stands in for it. */
type Db = Parameters<typeof rolloverAnnualBalances>[0];
function asDb(db: InMemoryTestDatabase): Db {
  return db.createClient() as unknown as Db;
}

/** Wrap a client so that `from(table)` has the given methods replaced. */
function overriding(
  client: Db,
  table: string,
  overrides: Record<string, unknown>,
): Db {
  const base = client as unknown as { from(name: string): object };
  return {
    ...client,
    from(name: string) {
      const q = base.from(name);
      if (name === table) Object.assign(q, overrides);
      return q;
    },
  } as unknown as Db;
}

/** The query stub's chain: eq() keeps the chain, select() settles with no rows. */
interface UpdateStub {
  eq(): UpdateStub;
  select(): Promise<{ data: unknown[]; error: null }>;
}

/** A query stub whose conditional update never matches a row (lost race). */
function neverMatchingUpdate() {
  const chain: UpdateStub = {
    eq: () => chain,
    select: async () => ({ data: [], error: null }),
  };
  return () => chain;
}

const failingInsert =
  (code: string, message = "boom") =>
  async () => ({
    data: null,
    error: { code, message },
  });

/** A client whose rpc() is replaced; everything else is the in-memory client. */
function withRpc(
  client: Db,
  rpc: (name: string, args: unknown) => Promise<unknown>,
): Db {
  return { ...client, rpc } as unknown as Db;
}

describe("leave balance: concurrent-write safety", () => {
  it("gives up loudly when consumption can never be recorded, rather than dropping the deduction", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    const client = overriding(asDb(db), "leave_balances", {
      update: neverMatchingUpdate(),
    });

    await expect(
      recordLeaveConsumption(client, "e1", 2026, 1, CL),
    ).rejects.toThrow(/Concurrent modification.*record leave consumption/);
  });

  it("gives up loudly when a restore can never be applied", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    const client = overriding(asDb(db), "leave_balances", {
      update: neverMatchingUpdate(),
    });

    await expect(
      restoreLeaveConsumption(client, "e1", 2026, 1, CL),
    ).rejects.toThrow(/Concurrent modification.*restore leave consumption/);
  });

  it("refuses to initialise a balance without a leave code", async () => {
    const db = new InMemoryTestDatabase();
    await expect(
      getOrInitializeLeaveBalance(asDb(db), "e1", 2026, ""),
    ).rejects.toThrow(/requires a codeId/);
  });
});

describe("leave rollover", () => {
  function seed() {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.leave_rules = [
      { id: "r1", code_id: CL, team_id: null, max_carry_forward: 3 },
    ];
    db.tables.leave_balances = [
      {
        id: "b1",
        employee_id: "e1",
        code_id: CL,
        year: 2025,
        carried_forward_days: 0,
        accrued_days: 10,
        used_days: 2,
      },
    ];
    return db;
  }

  it("carries forward only up to the cap and never overwrites an existing target year", async () => {
    const db = seed();
    const client = asDb(db);

    const first = await rolloverAnnualBalances(client, 2025, 2026);
    expect(first.processed).toBe(1);
    const rolled = db.tables.leave_balances.find(
      (b: Record<string, unknown>) => b.year === 2026,
    );
    expect(rolled.carried_forward_days).toBe(3); // 8 left, capped at 3

    // Simulate accrual having posted to 2026, then a late re-run of rollover.
    rolled.accrued_days = 4;
    const second = await rolloverAnnualBalances(client, 2025, 2026);
    expect(second.processed).toBe(0);
    expect(
      db.tables.leave_balances.find(
        (b: Record<string, unknown>) => b.year === 2026,
      ).accrued_days,
    ).toBe(4);
  });

  it("surfaces a real insert failure instead of reporting the employee as processed", async () => {
    const db = seed();
    const client = overriding(asDb(db), "leave_balances", {
      insert: failingInsert("XX000", "disk full"),
    });

    // REM-035: raw database text is logged server-side and replaced with a fixed message.
    await expect(rolloverAnnualBalances(client, 2025, 2026)).rejects.toThrow(
      "Could not save leave balances.",
    );
  });

  it("treats a unique-violation from a concurrent run as success", async () => {
    const db = seed();
    const client = overriding(asDb(db), "leave_balances", {
      insert: failingInsert("23505", "duplicate"),
    });

    const res = await rolloverAnnualBalances(client, 2025, 2026);
    expect(res.processed).toBe(1);
  });
});

describe("monthly accrual guards", () => {
  it.each([0, 13, 1.5, Number.NaN])("rejects month %p", async (month) => {
    const db = new InMemoryTestDatabase();
    await expect(
      accrueMonthlyLeaveBalances(asDb(db), 2026, month),
    ).rejects.toThrow(/month 1-12/);
  });

  it("does nothing when there are no active employees", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "gone", active: false, team_id: null }];
    const res = await accrueMonthlyLeaveBalances(asDb(db), 2026, 6);
    expect(res).toEqual({ processed: 0, skipped: 0 });
  });

  it("counts a slot already claimed by a concurrent run as skipped, not credited", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.leave_rules = [
      {
        id: "r1",
        code_id: CL,
        team_id: null,
        monthly_allowance: 1,
        annual_quota: 12,
        max_carry_forward: 3,
      },
    ];
    const client = withRpc(asDb(db), async () => ({
      data: false,
      error: null,
    }));

    const res = await accrueMonthlyLeaveBalances(client, 2026, 6);
    expect(res).toEqual({ processed: 0, skipped: 1 });
    expect(
      db.tables.leave_balances.every(
        (b: Record<string, unknown>) => b.accrued_days === 0,
      ),
    ).toBe(true);
  });

  it("stops rather than credit when the accrual log cannot be written", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.leave_rules = [
      {
        id: "r1",
        code_id: CL,
        team_id: null,
        monthly_allowance: 1,
        annual_quota: null,
        max_carry_forward: 3,
      },
    ];
    const client = withRpc(asDb(db), async () => ({
      data: null,
      error: { message: "log unavailable" },
    }));

    // REM-035: raw database text is logged server-side and replaced with a fixed message.
    await expect(accrueMonthlyLeaveBalances(client, 2026, 6)).rejects.toThrow(
      "Could not process leave rules.",
    );
    expect(
      db.tables.leave_balances.every(
        (b: Record<string, unknown>) => b.accrued_days === 0,
      ),
    ).toBe(true);
  });

  it("prorates the first month for an employee who joins mid-month", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      { id: "e1", active: true, team_id: null, join_date: "2026-06-16" },
    ];
    db.tables.leave_rules = [
      {
        id: "r1",
        code_id: CL,
        team_id: null,
        monthly_allowance: 1,
        annual_quota: null,
        max_carry_forward: 3,
      },
    ];
    const client = asDb(db);
    // June 2026 has 30 days; 15 are employed (16-30), so 0.5 day.
    expect(await accrueMonthlyLeaveBalances(client, 2026, 6)).toEqual({
      processed: 1,
      skipped: 0,
    });
    const bal = await getOrInitializeLeaveBalance(client, "e1", 2026, CL);
    expect(bal.accrued_days).toBe(0.5);
    // Before the join month, nothing is credited.
    expect(await accrueMonthlyLeaveBalances(client, 2026, 5)).toEqual({
      processed: 0,
      skipped: 0,
    });
  });

  it("caps accrual at the annual quota", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.leave_rules = [
      {
        id: "r1",
        code_id: CL,
        team_id: null,
        monthly_allowance: 5,
        annual_quota: 8,
        max_carry_forward: 3,
      },
    ];
    const client = asDb(db);
    await accrueMonthlyLeaveBalances(client, 2026, 1);
    await accrueMonthlyLeaveBalances(client, 2026, 2);
    const bal = await getOrInitializeLeaveBalance(client, "e1", 2026, CL);
    expect(bal.accrued_days).toBe(8); // 5 + 5 capped at 8
  });
});

describe("monthly accrual without leave_rules (salary_rules CL fallback)", () => {
  function seed(salaryRules: Record<string, unknown>[], withClCode = true) {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [{ id: "e1", active: true, team_id: null }];
    db.tables.attendance_codes = withClCode
      ? [{ id: CL, short_code: "CL", label: "Casual Leave" }]
      : [];
    db.tables.salary_rules = salaryRules;
    return db;
  }

  it("credits the org rule's CL allowance once per month", async () => {
    const db = seed([{ id: "s1", team_id: null, cl_monthly_allowance: 2 }]);
    const client = asDb(db);

    expect(await accrueMonthlyLeaveBalances(client, 2026, 3)).toEqual({
      processed: 1,
      skipped: 0,
    });
    expect(await accrueMonthlyLeaveBalances(client, 2026, 3)).toEqual({
      processed: 0,
      skipped: 1,
    });
    const bal = await getOrInitializeLeaveBalance(client, "e1", 2026, CL);
    expect(bal.accrued_days).toBe(2);
  });

  it("defaults to one day a month when no org rule exists", async () => {
    const db = seed([]);
    const client = asDb(db);
    await accrueMonthlyLeaveBalances(client, 2026, 3);
    const bal = await getOrInitializeLeaveBalance(client, "e1", 2026, CL);
    expect(bal.accrued_days).toBe(1);
  });

  it("credits nothing when there is no CL code to credit", async () => {
    const db = seed([], false);
    const res = await accrueMonthlyLeaveBalances(asDb(db), 2026, 3);
    expect(res).toEqual({ processed: 0, skipped: 0 });
    expect(db.tables.leave_balances.length).toBe(0);
  });
});

describe("comp-off credit: week-off resolution from salary rules", () => {
  function seed(rule: Record<string, unknown> | null) {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      { id: "e1", user_id: "u1", active: true, team_id: null },
    ];
    // Full working day on each test date, so the minimum-hours rule passes.
    db.tables.work_sessions = [SATURDAY, SUNDAY, "2026-01-23"].map((date) => ({
      employee_id: "e1",
      date,
      worked_minutes: 480,
    }));
    db.tables.attendance_codes = [
      { id: "p", short_code: "P", payroll_treatment: "paid_working" },
      {
        id: "ccl",
        short_code: "CCL",
        payroll_treatment: "leave_deduction",
        is_comp_off_credit_target: true,
      },
    ];
    db.tables.company_holidays = [];
    db.tables.salary_rules = rule ? [{ id: "s1", team_id: null, ...rule }] : [];
    return db;
  }
  const SATURDAY = "2026-01-24";
  const SUNDAY = "2026-01-25";

  it("credits Saturday work on a five-day week", async () => {
    const db = seed({ week_off_pattern: "five_day" });
    const res = await creditCompOffIfEligible(asDb(db), {
      employeeId: "e1",
      date: SATURDAY,
      codeShortCode: "P",
    });
    expect(res.reason).toBe("pending_approval");
  });

  it("does not credit Saturday work on a six-day week — it is an ordinary workday", async () => {
    const db = seed({ week_off_pattern: "six_day" });
    const res = await creditCompOffIfEligible(asDb(db), {
      employeeId: "e1",
      date: SATURDAY,
      codeShortCode: "P",
    });
    expect(res).toEqual({ credited: false, reason: "regular_workday" });
  });

  it("still credits Sunday work on a six-day week", async () => {
    const db = seed({ week_off_pattern: "six_day" });
    const res = await creditCompOffIfEligible(asDb(db), {
      employeeId: "e1",
      date: SUNDAY,
      codeShortCode: "P",
    });
    expect(res.reason).toBe("pending_approval");
  });

  it("honours custom week-off days from the rule", async () => {
    const db = seed({
      week_off_pattern: "custom",
      custom_week_off_days: ["5"], // Friday, as a numeric string
    });
    const friday = "2026-01-23";
    const res = await creditCompOffIfEligible(asDb(db), {
      employeeId: "e1",
      date: friday,
      codeShortCode: "P",
    });
    expect(res.reason).toBe("pending_approval");
  });

  it("falls back to the default week-off pattern when the rule leaves it unset", async () => {
    const db = seed({ week_off_pattern: null, custom_week_off_days: null });
    const res = await creditCompOffIfEligible(asDb(db), {
      employeeId: "e1",
      date: SUNDAY,
      codeShortCode: "P",
    });
    expect(res.reason).toBe("pending_approval");
  });

  it("surfaces an unexpected failure claiming the credit instead of crediting anyway", async () => {
    const db = seed(null);
    const client = overriding(asDb(db), "comp_off_credits", {
      insert: failingInsert("XX000", "claim failed"),
    });
    await expect(
      creditCompOffIfEligible(client, {
        employeeId: "e1",
        date: SUNDAY,
        codeShortCode: "P",
      }),
      // REM-035: raw database text is logged server-side and replaced with a fixed message.
    ).rejects.toThrow("Could not save comp off credits.");
    expect(db.tables.leave_balances.length).toBe(0);
  });
});

describe("comp-off credit: approval, minimum hours and expiry (WP 4.7)", () => {
  const WORKED_DAY = "2026-01-25"; // a Sunday, a week-off on a six-day week
  function seed(minutes: number) {
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      { id: "e1", user_id: "u1", active: true, team_id: null },
    ];
    db.tables.attendance_codes = [
      { id: "p", short_code: "P", payroll_treatment: "paid_working" },
      {
        id: "ccl",
        short_code: "CCL",
        payroll_treatment: "leave_deduction",
        is_comp_off_credit_target: true,
      },
    ];
    db.tables.company_holidays = [];
    db.tables.salary_rules = [
      { id: "s1", team_id: null, week_off_pattern: "six_day" },
    ];
    db.tables.work_sessions = [
      { employee_id: "e1", date: WORKED_DAY, worked_minutes: minutes },
    ];
    return db;
  }

  it("raises nothing below the minimum worked hours", async () => {
    const db = seed(180);
    const res = await creditCompOffIfEligible(asDb(db), {
      employeeId: "e1",
      date: WORKED_DAY,
      codeShortCode: "P",
    });
    expect(res).toEqual({ credited: false, reason: "below_min_hours" });
    expect(db.tables.comp_off_credits ?? []).toHaveLength(0);
  });

  it("raises a pending credit with an expiry, and adds nothing until approved", async () => {
    const db = seed(480);
    const client = asDb(db);
    const raised = await creditCompOffIfEligible(client, {
      employeeId: "e1",
      date: WORKED_DAY,
      codeShortCode: "P",
    });
    expect(raised.reason).toBe("pending_approval");
    expect(raised.creditId).toBeTruthy();

    const row = db.tables.comp_off_credits[0];
    expect(row.status).toBe("pending");
    expect(row.worked_minutes).toBe(480);
    expect(row.expires_on).toBe("2026-04-25"); // 90 days after the worked day

    const before = await getOrInitializeLeaveBalance(client, "e1", 2026, "ccl");
    expect(before.accrued_days).toBe(0);

    // The fixture checks expiry against the real clock, so keep this credit open.
    db.tables.comp_off_credits[0].expires_on = "2099-01-01";
    const approved = await approveCompOffCredit(client, {
      creditId: raised.creditId as string,
      approverUserId: "hr-user",
    });
    expect(approved).toEqual({ approved: true });
    expect(db.tables.comp_off_credits[0].status).toBe("approved");
    expect(db.tables.comp_off_credits[0].approved_by).toBe("hr-user");
    const after = await getOrInitializeLeaveBalance(client, "e1", 2026, "ccl");
    expect(after.accrued_days).toBe(1);
    expect(
      db.tables.audit_logs.some(
        (a: Record<string, unknown>) => a.action === "comp_off_approved",
      ),
    ).toBe(true);
  });

  it("refuses to approve a credit twice", async () => {
    const db = seed(480);
    const client = asDb(db);
    const raised = await creditCompOffIfEligible(client, {
      employeeId: "e1",
      date: WORKED_DAY,
      codeShortCode: "P",
    });
    db.tables.comp_off_credits[0].expires_on = "2099-01-01";
    await approveCompOffCredit(client, {
      creditId: raised.creditId as string,
      approverUserId: "hr-user",
    });
    await expect(
      approveCompOffCredit(client, {
        creditId: raised.creditId as string,
        approverUserId: "hr-user",
      }),
      // REM-035: the database refusal ("Only a pending comp-off credit ...") is logged
      // server-side; the caller gets the fixed message. The balance check below is the money guard.
    ).rejects.toThrow("Could not process comp off credits.");
    const bal = await getOrInitializeLeaveBalance(client, "e1", 2026, "ccl");
    expect(bal.accrued_days).toBe(1);
  });
});

describe("approval chain flow", () => {
  afterEach(() => {
    // spies are restored per-test where created
  });

  function baseDb() {
    const db = new InMemoryTestDatabase();
    db.tables.teams = [{ id: "t1", name: "Alpha", lead_employee_id: "lead" }];
    db.tables.employees = [
      { id: "req", user_id: "u-req", active: true, team_id: "t1" },
      { id: "lead", user_id: "u-lead", active: true, team_id: "t1" },
    ];
    db.tables.attendance_codes = [{ id: CL, short_code: "CL" }];
    return db;
  }

  it("flags owner review when the requester is the only HR admin, instead of skipping the stage", async () => {
    const db = baseDb();
    db.tables.user_roles = [{ user_id: "u-req", role: "hr_admin" }];
    const stages: ChainStage[] = [
      {
        id: "s1",
        stage_order: 1,
        approver_role: "hr_admin",
        timeout_days: null,
      },
    ];

    const res = await findActionableStage(asDb(db), stages, 1, "req");
    expect(res.stage).toBeNull();
    expect(res.needsOwnerReview).toBe(true);
  });

  it("escalates a request with no approval route to HR exactly once", async () => {
    const db = baseDb();
    db.tables.user_roles = [{ user_id: "u-hr", role: "hr_admin" }];
    db.tables.leave_requests = [
      {
        id: "r1",
        employee_id: "req",
        date: "2026-09-01",
        chain_id: null,
        status: "pending",
        stage_entered_at: TEN_DAYS_AGO(),
      },
    ];
    const client = asDb(db);

    expect(await sweepApprovalTimeouts(client)).toBe(1);
    expect(
      db.tables.leave_request_events.filter(
        (e: Record<string, unknown>) => e.action === "escalated_to_admin",
      ).length,
    ).toBe(1);
    expect(
      db.tables.notifications.some(
        (n: Record<string, unknown>) => n.user_id === "u-hr",
      ),
    ).toBe(true);

    expect(await sweepApprovalTimeouts(client)).toBe(0);
    expect(
      db.tables.leave_request_events.filter(
        (e: Record<string, unknown>) => e.action === "escalated_to_admin",
      ).length,
    ).toBe(1);
  });

  it("still records the escalation when no HR admin exists to notify", async () => {
    const db = baseDb();
    db.tables.leave_requests = [
      {
        id: "r1",
        employee_id: "req",
        date: "2026-09-01",
        chain_id: null,
        status: "pending",
        stage_entered_at: TEN_DAYS_AGO(),
      },
    ];
    expect(await sweepApprovalTimeouts(asDb(db))).toBe(1);
    expect(db.tables.notifications.length).toBe(0);
  });
});
