import { describe, it, expect } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { decide, decideBatch } from "@/lib/leave-approval.server";
import type { Role } from "@/lib/roles";

// Bug: decide() converted someone's leave to Loss of Pay (LWP) with the service client before the
// transition checked that the caller was an approver, and a failed transition left the conversion in
// place. These tests pin the order: authority first, and a failed transition undoes the conversion.

const SL = {
  id: "code-sl",
  short_code: "SL",
  payroll_treatment: "leave_deduction",
};
const LWP = {
  id: "code-lwp",
  short_code: "LWP",
  payroll_treatment: "unpaid_loss_of_pay",
};
const OWNER = "emp-owner";
const TEAM = "team-1";
const MANAGER = "emp-manager";
const STRANGER = "emp-stranger";
const HR = "emp-hr";
const STAGE = {
  id: "stage-1",
  stage_order: 1,
  approver_role: "manager" as const,
  timeout_days: null,
};

function scenario(opts: { status?: string } = {}) {
  const db = new InMemoryTestDatabase();
  db.tables.audit_logs = [];
  db.tables.employees = [
    { id: OWNER, name: "Owner", team_id: TEAM, active: true, status: "active" },
    {
      id: MANAGER,
      name: "Manager",
      team_id: null,
      active: true,
      status: "active",
    },
    {
      id: STRANGER,
      name: "Stranger",
      team_id: "team-2",
      active: true,
      status: "active",
    },
    { id: HR, name: "HR", team_id: null, active: true, status: "active" },
  ];
  db.tables.manager_teams = [
    { id: "mt-1", manager_employee_id: MANAGER, team_id: TEAM },
  ];
  db.tables.teams = [{ id: TEAM, name: "Team 1", lead_employee_id: null }];
  db.tables.attendance_codes = [
    { ...SL, label: "Sick Leave", requires_approval: true, archived: false },
    {
      ...LWP,
      label: "Leave Without Pay",
      requires_approval: true,
      archived: false,
    },
  ];
  db.tables.leave_rules = [
    {
      id: "rule-sl",
      code_id: SL.id,
      team_id: null,
      monthly_allowance: 1,
      annual_quota: 12,
      max_carry_forward: 5,
      requires_balance_check: true,
    },
  ];
  db.tables.leave_balances = [
    {
      id: "lb-sl",
      employee_id: OWNER,
      code_id: SL.id,
      year: 2026,
      carried_forward_days: 0,
      accrued_days: 0,
      used_days: 0,
    },
  ];
  db.tables.leave_requests = [
    {
      id: "req-1",
      employee_id: OWNER,
      date: "2026-04-06",
      code_id: SL.id,
      slot: "full_day",
      note: "Sick",
      chain_id: "chain-1",
      current_stage: 1,
      request_kind: "leave",
      status: opts.status ?? "pending",
      visible_status: "applied",
    },
  ];
  db.tables.attendance_entries = [
    {
      id: "entry-1",
      employee_id: OWNER,
      date: "2026-04-06",
      code_id: SL.id,
      slot: "full_day",
      note: "Sick",
      approval_state: "applied",
      leave_request_id: "req-1",
    },
  ];

  const calls: string[] = [];
  let transitionError: Error | null = null;
  const flowFns = {
    loadStages: async () => [STAGE],
    callTransition: async (_c: unknown, requestId: string, action: string) => {
      calls.push(`${action}:${requestId}`);
      if (transitionError) throw transitionError;
      const req = db.tables.leave_requests.find((r) => r.id === requestId)!;
      req.status = "approved";
      return { status: "approved", visible_status: "approved" };
    },
    notifyAfterTransition: async () => {},
    syncRequest: async () => {},
  };
  return {
    db,
    client: db.createClient(),
    flowFns,
    calls,
    failTransitionWith: (e: Error) => {
      transitionError = e;
    },
  };
}

const command = {
  requestId: "req-1",
  action: "approve" as const,
  comment: null,
  convertToLwp: true,
};

function expectUnconverted(db: InMemoryTestDatabase) {
  const req = db.tables.leave_requests.find((r) => r.id === "req-1")!;
  const entry = db.tables.attendance_entries.find((e) => e.id === "entry-1")!;
  expect(req.code_id).toBe(SL.id);
  expect(req.note).toBe("Sick");
  expect(entry.code_id).toBe(SL.id);
  expect(entry.note).toBe("Sick");
  expect(
    (db.tables.audit_logs ?? []).filter(
      (l: { action: string }) => l.action === "convert_leave_shortfall_to_lwp",
    ),
  ).toHaveLength(0);
}

describe("decide(): approval authority is checked before any write", () => {
  it("refuses a plain employee asking to convert someone else's leave to LWP, and writes nothing", async () => {
    const { db, client, flowFns, calls } = scenario();
    await expect(
      decide(client, flowFns, command, {
        employeeId: STRANGER,
        roles: ["employee"] as Role[],
      }),
    ).rejects.toThrow(/can't act on this step/i);
    expect(calls).toHaveLength(0);
    expectUnconverted(db);
  });

  it("refuses a manager who does not manage the owner's team, and writes nothing", async () => {
    const { db, client, flowFns, calls } = scenario();
    await expect(
      decide(client, flowFns, command, {
        employeeId: STRANGER,
        roles: ["manager"] as Role[],
      }),
    ).rejects.toThrow(/can't act on this step/i);
    expect(calls).toHaveLength(0);
    expectUnconverted(db);
  });

  it("does not reveal the owner's balance to a caller who cannot decide", async () => {
    const { client, flowFns } = scenario();
    const err = await decide(
      client,
      flowFns,
      { ...command, convertToLwp: false },
      { employeeId: STRANGER, roles: ["employee"] as Role[] },
    ).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toMatch(/balance/i);
  });

  it("batch: every request from an unauthorised caller fails and none is converted", async () => {
    const { db, client, flowFns, calls } = scenario();
    const res = await decideBatch(
      client,
      flowFns,
      ["req-1"],
      "approve",
      null,
      { employeeId: STRANGER, roles: ["employee"] as Role[] },
      true,
    );
    expect(res.succeeded).toHaveLength(0);
    expect(res.failed).toHaveLength(1);
    expect(calls).toHaveLength(0);
    expectUnconverted(db);
  });

  it("refuses an already-resolved request before converting it", async () => {
    const { db, client, flowFns, calls } = scenario({ status: "approved" });
    await expect(
      decide(client, flowFns, command, {
        employeeId: HR,
        roles: ["hr_admin"] as Role[],
      }),
    ).rejects.toThrow(/already resolved/i);
    expect(calls).toHaveLength(0);
    expectUnconverted(db);
  });

  it("lets the team's manager convert and approve", async () => {
    const { db, client, flowFns, calls } = scenario();
    const res = await decide(client, flowFns, command, {
      employeeId: MANAGER,
      roles: ["manager"] as Role[],
    });
    expect(res.ok).toBe(true);
    expect(calls).toEqual(["approve:req-1"]);
    const req = db.tables.leave_requests.find((r) => r.id === "req-1")!;
    expect(req.code_id).toBe(LWP.id);
    expect(
      db.tables.audit_logs.filter(
        (l: { action: string }) =>
          l.action === "convert_leave_shortfall_to_lwp",
      ),
    ).toHaveLength(1);
  });

  it("audits the conversion under the signed-in user, not the employee ID", async () => {
    const { db, client, flowFns } = scenario();
    await decide(client, flowFns, command, {
      employeeId: MANAGER,
      userId: "user-manager",
      roles: ["manager"] as Role[],
    });
    const audit = db.tables.audit_logs.find(
      (l: { action: string }) => l.action === "convert_leave_shortfall_to_lwp",
    );
    expect(audit.actor_user_id).toBe("user-manager");
  });

  it("undoes the LWP conversion when the transition fails", async () => {
    const { db, client, flowFns, calls, failTransitionWith } = scenario();
    failTransitionWith(new Error("You can't act on this step."));
    await expect(
      decide(client, flowFns, command, {
        employeeId: HR,
        roles: ["hr_admin"] as Role[],
      }),
    ).rejects.toThrow(/can't act on this step/i);
    expect(calls).toEqual(["approve:req-1"]);
    expectUnconverted(db);
  });
});
