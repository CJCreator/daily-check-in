import { describe, it, expect, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  getOrInitializeLeaveBalance,
  leaveSlotWeight,
  pendingLeaveDays,
} from "@/lib/leave-balance.server";
import { restoreApprovedLeaveBalance } from "@/lib/leave-approval.server";
import {
  casualWeightByCodeFromSlots,
  computePayslip,
  DEFAULT_RULE,
} from "@/lib/payroll";

const ROOT = join(import.meta.dir, "../..");
const EMP = TEST_IDS.employees.employee;
const CL = "code-cl";

describe("Half-Day Leave costs 0.5", () => {
  it("a half-day slot costs 0.5, a full day costs the code's weight", () => {
    expect(leaveSlotWeight(1, "first_half")).toBe(0.5);
    expect(leaveSlotWeight(1, "second_half")).toBe(0.5);
    expect(leaveSlotWeight(1, "full_day")).toBe(1);
    expect(leaveSlotWeight(1, null)).toBe(1);
    // A half-day code (HCL) stays 0.5 and never becomes 0.25.
    expect(leaveSlotWeight(0.5, "first_half")).toBe(0.5);
    expect(leaveSlotWeight(0.5, "full_day")).toBe(0.5);
  });

  it("migration 0135 charges 0.5 for a half-day slot in approval and cancellation", () => {
    const sql = readFileSync(
      join(ROOT, "drizzle/migrations/0135_half_day_weight.sql"),
      "utf8",
    );
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION public.leave_code_weight(_code_id uuid, _slot text)",
    );
    expect(sql).toContain(
      "WHEN _slot IN ('first_half', 'second_half') THEN LEAST(public.leave_code_weight(_code_id), 0.5)",
    );
    expect(
      sql.match(
        /v_weight := public\.leave_code_weight\(v_req\.code_id, v_req\.slot\);/g,
      )?.length,
    ).toBe(2);
    expect(sql).not.toContain(
      "v_weight := public.leave_code_weight(v_req.code_id);",
    );
    // The 0133 final-stage escalation block is kept.
    expect(sql).toContain("0133: the advance step below stops");
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.transition_request(uuid, text, text) TO authenticated, service_role;",
    );
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.leave_code_weight(uuid, text) FROM PUBLIC, anon, authenticated;",
    );
  });
});

describe("Pending requests are counted per slot", () => {
  let db: InMemoryTestDatabase;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
    db.tables.leave_requests = [
      {
        id: "p1",
        employee_id: EMP,
        code_id: CL,
        date: "2027-01-04",
        slot: "full_day",
        status: "pending",
      },
      {
        id: "p2",
        employee_id: EMP,
        code_id: CL,
        date: "2027-01-05",
        slot: "first_half",
        status: "pending",
      },
      {
        id: "p3",
        employee_id: EMP,
        code_id: CL,
        date: "2027-01-06",
        slot: "second_half",
        status: "pending",
      },
      {
        id: "p4",
        employee_id: EMP,
        code_id: CL,
        date: "2026-12-30",
        slot: "full_day",
        status: "pending",
      },
      {
        id: "a1",
        employee_id: EMP,
        code_id: CL,
        date: "2027-01-07",
        slot: "full_day",
        status: "approved",
      },
    ];
  });

  it("a half-day pending request counts 0.5, only for its own year", async () => {
    const days = await pendingLeaveDays(db.createSupabaseClient(), {
      employeeId: EMP,
      codeId: CL,
      year: 2027,
      codeWeight: 1,
    });
    expect(days).toBe(2);
  });

  it("leaves out the request's own dates and slot, but counts the other half of the day", async () => {
    // A new second-half request on 2027-01-05: the pending first half there is a separate request.
    const secondHalf = await pendingLeaveDays(db.createSupabaseClient(), {
      employeeId: EMP,
      codeId: CL,
      year: 2027,
      codeWeight: 1,
      ownDates: ["2027-01-05"],
      ownSlot: "second_half",
    });
    expect(secondHalf).toBe(2);

    // A full-day request on 2027-01-04 and 2027-01-05 overlaps both pending rows there.
    const fullDay = await pendingLeaveDays(db.createSupabaseClient(), {
      employeeId: EMP,
      codeId: CL,
      year: 2027,
      codeWeight: 1,
      ownDates: ["2027-01-04", "2027-01-05"],
      ownSlot: "full_day",
    });
    expect(fullDay).toBe(0.5);

    const excluded = await pendingLeaveDays(db.createSupabaseClient(), {
      employeeId: EMP,
      codeId: CL,
      year: 2027,
      codeWeight: 1,
      excludeRequestIds: ["p1"],
    });
    expect(excluded).toBe(1);
  });
});

describe("First-time balance creation is safe under races", () => {
  it("two first reads at once end with one row and the same balance", async () => {
    const db = new InMemoryTestDatabase();
    const client = db.createSupabaseClient();
    const results = await Promise.all([
      getOrInitializeLeaveBalance(client, EMP, 2027, CL),
      getOrInitializeLeaveBalance(client, EMP, 2027, CL),
      getOrInitializeLeaveBalance(client, EMP, 2027, CL),
    ]);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(
      db.tables.leave_balances!.filter(
        (b) => b.employee_id === EMP && b.code_id === CL && b.year === 2027,
      ),
    ).toHaveLength(1);
  });

  it("a duplicate-key insert re-reads the row that won", async () => {
    const db = new InMemoryTestDatabase();
    const real = db.createClient();
    let firstRead = true;
    // The first read misses; by the time this call inserts, another one has created the row.
    const client = {
      ...real,
      from(table: string) {
        const q = real.from(table);
        if (table !== "leave_balances") return q;
        const select = q.select.bind(q);
        q.select = (...args: Parameters<typeof select>) => {
          const chain = select(...args);
          const maybeSingle = chain.maybeSingle?.bind(chain);
          if (maybeSingle && firstRead) {
            chain.maybeSingle = async () => {
              firstRead = false;
              await maybeSingle();
              db.tables.leave_balances!.push({
                id: "lb-winner",
                employee_id: EMP,
                code_id: CL,
                year: 2027,
                carried_forward_days: 0,
                accrued_days: 4,
                used_days: 1,
              });
              return { data: null, error: null };
            };
          }
          return chain;
        };
        return q;
      },
    };
    const record = await getOrInitializeLeaveBalance(
      client as unknown as Parameters<typeof getOrInitializeLeaveBalance>[0],
      EMP,
      2027,
      CL,
    );
    expect(record.id).toBe("lb-winner");
    expect(record.closing_balance).toBe(3);
  });
});

describe("Restoring an approved half-day leave gives back 0.5", () => {
  it("reads the slot from the request when the caller doesn't pass it", async () => {
    const db = new InMemoryTestDatabase();
    db.tables.attendance_codes = [
      { id: CL, short_code: "CL", requires_approval: true },
    ];
    db.tables.leave_requests = [
      {
        id: "r-half",
        employee_id: EMP,
        code_id: CL,
        date: "2027-01-05",
        slot: "first_half",
        status: "approved",
      },
    ];
    db.tables.leave_balances = [
      {
        id: "lb",
        employee_id: EMP,
        code_id: CL,
        year: 2027,
        carried_forward_days: 0,
        accrued_days: 5,
        used_days: 1.5,
      },
    ];
    await restoreApprovedLeaveBalance(db.createSupabaseClient(), {
      id: "r-half",
      employee_id: EMP,
      date: "2027-01-05",
      code_id: CL,
    });
    expect(Number(db.tables.leave_balances![0]!.used_days)).toBe(1);
  });
});

describe("Overriding a day with two half-day rows", () => {
  it("gives back 0.5 for each half and charges the new code once", async () => {
    const { dayOverrideBalanceMoves } =
      await import("@/lib/approvals.functions");
    const codeById = new Map<
      string,
      { id: string; short_code: string; requires_approval: boolean }
    >([
      [CL, { id: CL, short_code: "CL", requires_approval: true }],
      ["code-sl", { id: "code-sl", short_code: "SL", requires_approval: true }],
      ["code-p", { id: "code-p", short_code: "P", requires_approval: false }],
    ]);
    const none = { requestIds: new Set<string>(), codeIds: new Set<string>() };
    const rows = [
      { code_id: CL, leave_request_id: null, slot: "first_half" },
      { code_id: "code-p", leave_request_id: null, slot: "second_half" },
    ];
    const toSl = dayOverrideBalanceMoves(
      rows,
      { id: "code-sl", shortCode: "SL", requiresApproval: true },
      codeById,
      none,
    );
    expect(toSl.restores).toEqual([{ codeId: CL, days: 0.5 }]);
    expect(toSl.consume).toEqual({ codeId: "code-sl", days: 1 });

    // Two CL halves, the first already given back by its superseded approved request.
    const twoHalves = dayOverrideBalanceMoves(
      [
        { code_id: CL, leave_request_id: "req-1", slot: "first_half" },
        { code_id: CL, leave_request_id: "req-2", slot: "second_half" },
      ],
      null,
      codeById,
      { requestIds: new Set(["req-1"]), codeIds: new Set([CL]) },
    );
    expect(twoHalves.restores).toEqual([{ codeId: CL, days: 0.5 }]);
    expect(twoHalves.consume).toBeNull();

    // Re-saving a single full-day row with the same code moves nothing.
    const same = dayOverrideBalanceMoves(
      [{ code_id: CL, leave_request_id: null, slot: "full_day" }],
      { id: CL, shortCode: "CL", requiresApproval: true },
      codeById,
      none,
    );
    expect(same).toEqual({ restores: [], consume: null });
  });
});

describe("Overriding a pending leave day", () => {
  it("does not give back a day that was never deducted", async () => {
    const { dayOverrideBalanceMoves } =
      await import("@/lib/approvals.functions");
    const codeById = new Map<
      string,
      { id: string; short_code: string; requires_approval: boolean }
    >([
      [CL, { id: CL, short_code: "CL", requires_approval: true }],
      ["code-p", { id: "code-p", short_code: "P", requires_approval: false }],
    ]);
    const none = { requestIds: new Set<string>(), codeIds: new Set<string>() };
    // A pending request's row is stored as 'applied' and its balance moves only on approval.
    const pending = dayOverrideBalanceMoves(
      [
        {
          code_id: CL,
          leave_request_id: "req-pending",
          slot: "full_day",
          approval_state: "applied",
        },
      ],
      { id: "code-p", shortCode: "P", requiresApproval: false },
      codeById,
      none,
    );
    expect(pending).toEqual({ restores: [], consume: null });
  });

  it("still gives back an approved leave and a row an earlier override wrote", async () => {
    const { dayOverrideBalanceMoves } =
      await import("@/lib/approvals.functions");
    const codeById = new Map<
      string,
      { id: string; short_code: string; requires_approval: boolean }
    >([
      [CL, { id: CL, short_code: "CL", requires_approval: true }],
      ["code-p", { id: "code-p", short_code: "P", requires_approval: false }],
    ]);
    const none = { requestIds: new Set<string>(), codeIds: new Set<string>() };
    const approved = dayOverrideBalanceMoves(
      [
        {
          code_id: CL,
          leave_request_id: "req-approved",
          slot: "full_day",
          approval_state: "approved",
        },
      ],
      { id: "code-p", shortCode: "P", requiresApproval: false },
      codeById,
      none,
    );
    expect(approved.restores).toEqual([{ codeId: CL, days: 1 }]);
    const earlierOverride = dayOverrideBalanceMoves(
      [
        {
          code_id: CL,
          leave_request_id: null,
          slot: "full_day",
          approval_state: "approved",
        },
      ],
      { id: "code-p", shortCode: "P", requiresApproval: false },
      codeById,
      none,
    );
    expect(earlierOverride.restores).toEqual([{ codeId: CL, days: 1 }]);
  });
});

describe("Leave before the join date is refused on the server", () => {
  it("refuses a request that starts before the employee joined, in plain English", async () => {
    const { submitLeaveRequestRangeCore } =
      await import("@/lib/approvals.functions");
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      {
        id: EMP,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: null,
        join_date: "2027-01-11",
        offboarding_status: null,
      },
    ];
    db.tables.attendance_codes = [
      { id: CL, short_code: "CL", requires_approval: true, archived: false },
    ];
    await expect(
      submitLeaveRequestRangeCore({
        startDate: "2027-01-08",
        endDate: "2027-01-12",
        codeId: CL,
        note: "Trip",
        context: {
          supabase: db.createSupabaseClient(),
          userId: TEST_IDS.users.employee,
        },
      }),
    ).rejects.toThrow(
      "You can't request leave before your join date (2027-01-11).",
    );
  });

  it("charges a half-day request 0.5 against the balance", async () => {
    const { submitLeaveRequestRangeCore } =
      await import("@/lib/approvals.functions");
    const db = new InMemoryTestDatabase();
    db.tables.employees = [
      {
        id: EMP,
        user_id: TEST_IDS.users.employee,
        name: "Test Employee",
        active: true,
        team_id: null,
        join_date: "2026-01-01",
        offboarding_status: null,
      },
    ];
    db.tables.user_roles = [
      { user_id: TEST_IDS.users.employee, role: "employee" },
    ];
    db.tables.attendance_codes = [
      { id: CL, short_code: "CL", requires_approval: true, archived: false },
    ];
    db.tables.approval_chains = [
      { id: "chain-cl", code_id: CL, team_id: null },
    ];
    db.tables.approval_chain_stages = [
      {
        id: "stage-1",
        chain_id: "chain-cl",
        stage_order: 1,
        approver_role: "hr_admin",
        timeout_days: null,
      },
    ];
    db.tables.leave_rules = [
      {
        id: "rule-cl",
        code_id: CL,
        team_id: null,
        monthly_allowance: 1,
        annual_quota: 12,
        max_carry_forward: 3,
        requires_balance_check: true,
      },
    ];
    // 1 day left, and a pending first half on 2027-01-12 already asks for 0.5.
    db.tables.leave_balances = [
      {
        id: "lb",
        employee_id: EMP,
        code_id: CL,
        year: 2027,
        carried_forward_days: 0,
        accrued_days: 1,
        used_days: 0,
      },
    ];
    db.tables.leave_requests = [
      {
        id: "p-half",
        employee_id: EMP,
        code_id: CL,
        date: "2027-01-12",
        slot: "first_half",
        status: "pending",
      },
    ];
    const ctx = {
      supabase: db.createSupabaseClient(),
      userId: TEST_IDS.users.employee,
    };

    // Second half of 2027-01-12 (0.5) fits in what is left (1 - 0.5).
    const ok = await submitLeaveRequestRangeCore({
      startDate: "2027-01-12",
      endDate: "2027-01-12",
      codeId: CL,
      slot: "second_half",
      context: ctx,
    });
    expect(ok.count).toBe(1);

    // Now 1 day is pending (two halves); a further half day does not fit.
    await expect(
      submitLeaveRequestRangeCore({
        startDate: "2027-01-13",
        endDate: "2027-01-13",
        codeId: CL,
        slot: "first_half",
        context: ctx,
      }),
    ).rejects.toThrow(
      "Insufficient leave balance. Requested 0.5 day(s), but only 0 day(s) available.",
    );
  });
});

/* ------------------------------------------------ bug 6: regular payroll charges 0.5 */

/** June 2026 with every day present, except the given days, which are half CL + half present. */
function juneWithHalfDayLeave(halfDays: number[]) {
  const dated: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[] = [];
  for (let d = 1; d <= 30; d++) {
    const date = `2026-06-${String(d).padStart(2, "0")}`;
    if (halfDays.includes(d)) {
      dated.push({ date, code: "CL", slot: "first_half" });
      dated.push({ date, code: "P", slot: "second_half" });
    } else {
      dated.push({ date, code: "P", slot: "full_day" });
    }
  }
  return dated;
}

function slipFor(
  dated: {
    date: string;
    code: string;
    slot?: "full_day" | "first_half" | "second_half";
  }[],
  leave: {
    leaveAvailableByCode?: Record<string, number>;
    availableLeaveBalance?: number;
  },
) {
  return computePayslip({
    approvedCodes: dated.map((e) => e.code),
    datedAttendance: dated,
    scopedDays: 30,
    baseSalary: 30000,
    rule: DEFAULT_RULE,
    fullPeriod: true,
    calendarDaysInPeriod: 30,
    periodMonth: 6,
    periodYear: 2026,
    ...leave,
  });
}

describe("Half-Day Leave in regular payroll (bug 6)", () => {
  it("a new joiner with 0.5 CL who takes one approved half-day has no loss of pay", () => {
    const slip = slipFor(juneWithHalfDayLeave([10]), {
      leaveAvailableByCode: { CL: 0.5 },
    });
    expect(slip.casual_leave_days).toBe(0.5);
    expect(slip.loss_of_pay_days).toBe(0);
    expect(slip.gross_pay).toBe(30000);
  });

  it("two half-days against an allowance of 1 cost no loss of pay", () => {
    const dated = juneWithHalfDayLeave([10, 17]);
    expect(
      slipFor(dated, { leaveAvailableByCode: { CL: 1 } }).loss_of_pay_days,
    ).toBe(0);
    // The same through the single-pool path.
    const pooled = slipFor(dated, { availableLeaveBalance: 1 });
    expect(pooled.casual_leave_days).toBe(1);
    expect(pooled.loss_of_pay_days).toBe(0);
  });

  it("three half-days against an allowance of 1 cost half a day", () => {
    const slip = slipFor(juneWithHalfDayLeave([3, 10, 17]), {
      leaveAvailableByCode: { CL: 1 },
    });
    expect(slip.loss_of_pay_days).toBe(0.5);
  });

  it("counts this run's leave per slot when working out the balance left", async () => {
    expect(
      casualWeightByCodeFromSlots(juneWithHalfDayLeave([3, 10])).get("CL"),
    ).toBe(1);
    // The pool logic moved to payroll-inputs.server.ts (shared with the F&F exit month).
    const { leaveAvailableForEmployee } =
      await import("../../src/lib/payroll-inputs.server");
    const available = leaveAvailableForEmployee({
      // 1.5 used up to period end: 0.5 before June plus June's two half days.
      pools: new Map([
        ["e1", new Map([["cl-id", { totalEarned: 3, used: 1.5 }]])],
      ]),
      employeeId: "e1",
      codes: ["CL", "CL"],
      datedAttendance: juneWithHalfDayLeave([3, 10]),
      codeTreatmentMap: {},
      shortCodeById: new Map([["cl-id", "CL"]]),
    });
    // June's two half days are 1 day, so 0.5 was used before June and 2.5 are left going in
    // (full-day counting would take 2 for June and leave 3).
    expect(available.CL).toBe(2.5);
    const inputs = readFileSync(
      join(ROOT, "src/lib/payroll-inputs.server.ts"),
      "utf8",
    );
    // The year's approved requests feeding the balance pool are weighed per slot too.
    expect(inputs).toContain('.select("employee_id, date, code_id, slot")');
    expect(inputs).toMatch(/const weight = leaveSlotWeight\(\s*codeWeightById/);
    // The regular run and the F&F exit month both pass their dated slots.
    const run = readFileSync(join(ROOT, "src/lib/payroll.server.ts"), "utf8");
    expect(run).toContain("datedAttendance: empDatedAttendance,");
    const fnf = readFileSync(join(ROOT, "src/lib/fnf.server.ts"), "utf8");
    expect(fnf).toMatch(
      /leaveAvailableForEmployee\(\{[\s\S]*?datedAttendance,/,
    );
  });
});
