/**
 * Wave 5 item 2: stuck approvals go to HR, and HR can Resolve on Behalf.
 *
 * - The Approval Sweep never auto-approves a final-stage request. After FINAL_STAGE_ESCALATION_DAYS
 *   it escalates it to HR Admin, once.
 * - A step whose approvers have all left is skipped at once (or escalated when nothing later can act).
 * - A timeout that would run off the end of the chain is not called; the request goes to HR instead.
 * - Resolve on Behalf is HR only, needs a reason, completes every remaining step and is audited.
 * - A skip-level manager who has left can no longer override.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { ChainStage } from "../../src/lib/approval";
import {
  FINAL_STAGE_ESCALATION_DAYS,
  stageOverdue,
  sweepApprovalTimeouts,
} from "../../src/lib/chain-flow.server";
import { decide, override } from "../../src/lib/leave-approval.server";

type Row = Record<string, unknown>;

/** The chainable query the fake returns; `await` resolves to the matching rows. */
type FakeQuery = {
  select: () => FakeQuery;
  eq: (column: string, value: unknown) => FakeQuery;
  in: (column: string, values: unknown[]) => FakeQuery;
  order: () => FakeQuery;
  range: (from: number, to: number) => FakeQuery;
  limit: (n: number) => FakeQuery;
  update: (values: Row) => FakeQuery;
  maybeSingle: () => Promise<{ data: Row | null; error: null }>;
  insert: (payload: Row | Row[]) => Promise<{ data: null; error: null }>;
  then: (
    resolve: (value: { data: Row[]; error: null }) => unknown,
    reject: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

/** Chainable stand-in for the Supabase client: equality and `in` filters, insert and update. */
function fakeDb(seed: Partial<Record<string, Row[]>>) {
  const tables: Record<string, Row[]> = {
    employees: [],
    user_roles: [],
    teams: [],
    manager_teams: [],
    leave_requests: [],
    approval_chain_stages: [],
    leave_request_events: [],
    notifications: [],
    audit_logs: [],
    attendance_codes: [],
    ...seed,
  };
  const rpcCalls: { name: string; args: Row }[] = [];

  async function rpc(name: string, args: Row) {
    rpcCalls.push({ name, args });
    return {
      data: {
        status: "pending",
        visible_status: "applied",
        stage_order_completed: null,
        next_stage_order: null,
        skipped_stage_orders: [],
        needs_review: false,
        owner_employee_id: null,
        approver_role_of_next_stage: null,
        notify_admin: false,
      },
      error: null,
    };
  }

  function from(table: string) {
    const rows = tables[table];
    if (!rows) throw new Error(`unexpected table ${table}`);
    const filters: ((row: Row) => boolean)[] = [];
    let max = Number.POSITIVE_INFINITY;
    let patch: Row | null = null;
    const matching = () =>
      rows.filter((row) => filters.every((keep) => keep(row))).slice(0, max);
    const run = () => {
      const hit = matching();
      if (patch) for (const row of hit) Object.assign(row, patch);
      return { data: hit, error: null };
    };

    const query: FakeQuery = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.indexOf(row[column]) !== -1);
        return query;
      },
      order: () => query,
      range: () => query,
      limit: (n: number) => {
        max = n;
        return query;
      },
      update: (values: Row) => {
        patch = values;
        return query;
      },
      maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      insert: async (payload: Row | Row[]) => {
        rows.push(...(Array.isArray(payload) ? payload : [payload]));
        return { data: null, error: null };
      },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return query;
  }

  return { tables, from, rpc, rpcCalls };
}

const person = (key: string, over: Row = {}): Row => ({
  id: `emp-${key}`,
  user_id: `user-${key}`,
  name: key,
  team_id: "team-1",
  status: "active",
  active: true,
  ...over,
});

const ROLES: Row[] = [
  { user_id: "user-hr", role: "hr_admin" },
  { user_id: "user-mgr", role: "manager" },
  { user_id: "user-req", role: "employee" },
];

const stage = (
  stage_order: number,
  approver_role: string,
  timeout_days: number | null = null,
): Row => ({ chain_id: "chain-1", stage_order, approver_role, timeout_days });

function pendingRequest(over: Row = {}): Row {
  return {
    id: "req-1",
    employee_id: "emp-req",
    date: "2026-11-02",
    chain_id: "chain-1",
    current_stage: 1,
    stage_entered_at: daysAgo(10),
    status: "pending",
    request_kind: "leave",
    ...over,
  };
}

function scenario(opts: {
  stages: Row[];
  request?: Row;
  managerLeft?: boolean;
}) {
  return fakeDb({
    employees: [
      person("req"),
      person("hr", { team_id: null }),
      person(
        "mgr",
        opts.managerLeft ? { status: "exited", active: false } : {},
      ),
    ],
    user_roles: ROLES.map((r) => ({ ...r })),
    manager_teams: [{ team_id: "team-1", manager_employee_id: "emp-mgr" }],
    teams: [{ id: "team-1", lead_employee_id: null }],
    approval_chain_stages: opts.stages,
    leave_requests: [opts.request ?? pendingRequest()],
  });
}

const events = (db: ReturnType<typeof fakeDb>, action: string) =>
  db.tables.leave_request_events!.filter((e) => e.action === action);
const notified = (db: ReturnType<typeof fakeDb>, type: string) =>
  db.tables
    .notifications!.filter((n) => n.type === type)
    .map((n) => n.user_id)
    .sort();

const originalFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async () =>
    new Response("{}", { status: 200 })) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

describe("Approval Sweep: a final stage is escalated to HR, never auto-approved", () => {
  it("escalates an overdue final manager stage to HR once, without calling the timeout", async () => {
    const db = scenario({ stages: [stage(1, "manager")] });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(db.rpcCalls).toEqual([]);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
    expect(events(db, "escalated_to_admin").map((e) => e.stage_order)).toEqual([
      1,
    ]);
    expect(notified(db, "approval_escalated")).toEqual(["user-hr"]);

    // The next sweep sees the escalation and stays quiet.
    expect(await sweepApprovalTimeouts(db)).toBe(0);
    expect(events(db, "escalated_to_admin")).toHaveLength(1);
    expect(notified(db, "approval_escalated")).toEqual(["user-hr"]);
  });

  it("escalates an overdue final HR stage to HR and Admin users, never the requester", async () => {
    const db = scenario({
      stages: [stage(1, "manager"), stage(2, "hr_admin")],
    });
    db.tables.leave_requests![0]!.current_stage = 2;
    db.tables.employees!.push(person("admin", { team_id: null }));
    db.tables.user_roles!.push({ user_id: "user-admin", role: "admin" });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(db.rpcCalls).toEqual([]);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
    expect(events(db, "escalated_to_admin").map((e) => e.stage_order)).toEqual([
      2,
    ]);
    expect(notified(db, "approval_escalated")).toEqual([
      "user-admin",
      "user-hr",
    ]);
  });

  it("leaves a final stage alone inside the escalation window", async () => {
    const db = scenario({
      stages: [stage(1, "manager")],
      request: pendingRequest({
        stage_entered_at: daysAgo(FINAL_STAGE_ESCALATION_DAYS - 1),
      }),
    });

    expect(await sweepApprovalTimeouts(db)).toBe(0);
    expect(db.rpcCalls).toEqual([]);
    expect(db.tables.leave_request_events).toEqual([]);
    expect(db.tables.notifications).toEqual([]);
  });

  it("lets the timeout run when a later step has an active approver", async () => {
    const db = scenario({
      stages: [stage(1, "manager", 2), stage(2, "manager")],
    });

    expect(await sweepApprovalTimeouts(db)).toBe(0);

    expect(db.rpcCalls.map((c) => c.args["_action"])).toEqual(["timeout"]);
    expect(db.tables.leave_request_events).toEqual([]);
  });

  it("escalates instead of timing out a step when nobody after it can act", async () => {
    // Stage 1 belongs to an active team lead. Stage 2 is a manager stage and the team has no
    // manager, so a timeout would skip stage 2 and approve the request.
    const db = fakeDb({
      employees: [
        person("req"),
        person("hr", { team_id: null }),
        person("lead"),
      ],
      user_roles: [...ROLES, { user_id: "user-lead", role: "team_lead" }],
      manager_teams: [],
      teams: [{ id: "team-1", lead_employee_id: "emp-lead" }],
      approval_chain_stages: [stage(1, "team_lead", 2), stage(2, "manager")],
      leave_requests: [pendingRequest()],
    });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(db.rpcCalls).toEqual([]);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
    expect(events(db, "escalated_to_admin").map((e) => e.stage_order)).toEqual([
      1,
    ]);
    expect(notified(db, "approval_escalated")).toEqual(["user-hr"]);
  });
});

describe("Approval Sweep: approvers who have left are skipped at once", () => {
  it("moves a request past a manager who has left to the next step with an active approver", async () => {
    const db = scenario({
      stages: [stage(1, "manager"), stage(2, "hr_admin")],
      request: pendingRequest({ stage_entered_at: daysAgo(0) }),
      managerLeft: true,
    });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(db.rpcCalls).toEqual([]);
    expect(db.tables.leave_requests![0]!.current_stage).toBe(2);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
    expect(events(db, "skipped").map((e) => e.stage_order)).toEqual([1]);
    expect(notified(db, "approval_waiting")).toEqual(["user-hr"]);
    expect(notified(db, "request_stage")).toEqual(["user-req"]);
  });

  it("escalates at once when the approver of the final step has left", async () => {
    const db = scenario({
      stages: [stage(1, "manager")],
      request: pendingRequest({ stage_entered_at: daysAgo(0) }),
      managerLeft: true,
    });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(db.rpcCalls).toEqual([]);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
    expect(events(db, "escalated_to_admin")).toHaveLength(1);
    expect(notified(db, "approval_escalated")).toEqual(["user-hr"]);
  });
});

describe("stageOverdue", () => {
  it("counts whole days from when the request entered its step", () => {
    const now = Date.parse("2026-11-10T00:00:00.000Z");
    expect(stageOverdue("2026-11-07T00:00:00.000Z", 3, now)).toBe(true);
    expect(stageOverdue("2026-11-07T00:00:01.000Z", 3, now)).toBe(false);
    expect(stageOverdue(null, 3, now)).toBe(false);
  });
});

describe("Resolve on Behalf", () => {
  const stages: ChainStage[] = [
    { stage_order: 1, approver_role: "manager", timeout_days: null },
    { stage_order: 2, approver_role: "hr_admin", timeout_days: null },
  ];

  function resolveSetup() {
    const db = fakeDb({
      employees: [person("req"), person("hr", { team_id: null })],
      leave_requests: [
        pendingRequest({
          request_kind: "regularization",
          code_id: "code-p",
          note: null,
        }),
      ],
    });
    const calls: { action: string; comment: string | null }[] = [];
    const flowFns = {
      loadStages: async () => stages,
      callTransition: async (
        _client: unknown,
        _id: string,
        action: string,
        comment: string | null,
      ) => {
        calls.push({ action, comment });
        return {
          status: action === "approve_complete" ? "approved" : "rejected",
          visible_status:
            action === "approve_complete" ? "approved" : "rejected",
          stage_order_completed: 1,
          next_stage_order: null,
          skipped_stage_orders: [],
          needs_review: false,
          owner_employee_id: "emp-req",
          approver_role_of_next_stage: null,
          notify_admin: false,
        };
      },
      notifyAfterTransition: async () => {},
    };
    return { db, flowFns, calls };
  }

  const hr = {
    employeeId: "emp-hr",
    userId: "user-hr",
    roles: ["hr_admin" as const],
  };

  it("approving on behalf completes every remaining step and is audited with the session user", async () => {
    const { db, flowFns, calls } = resolveSetup();

    const result = await decide(
      db,
      flowFns,
      {
        requestId: "req-1",
        action: "approve",
        comment: "Manager has left; confirmed with the team.",
        onBehalf: true,
      },
      hr,
    );

    expect(result.visible_status).toBe("approved");
    expect(calls.map((c) => c.action)).toEqual(["approve_complete"]);
    expect(db.tables.audit_logs).toHaveLength(1);
    expect(db.tables.audit_logs![0]).toMatchObject({
      actor_user_id: "user-hr",
      action: "resolve_on_behalf_approve",
      entity_id: "req-1",
    });
    expect((db.tables.audit_logs![0]!.metadata as Row).reason).toBe(
      "Manager has left; confirmed with the team.",
    );
  });

  it("rejecting on behalf rejects and is audited", async () => {
    const { db, flowFns, calls } = resolveSetup();

    await decide(
      db,
      flowFns,
      {
        requestId: "req-1",
        action: "reject",
        comment: "Dates clash with the audit.",
        onBehalf: true,
      },
      hr,
    );

    expect(calls.map((c) => c.action)).toEqual(["reject"]);
    expect(db.tables.audit_logs![0]!.action).toBe("resolve_on_behalf_reject");
  });

  it("needs a reason, even to approve", async () => {
    const { db, flowFns, calls } = resolveSetup();

    await expect(
      decide(
        db,
        flowFns,
        {
          requestId: "req-1",
          action: "approve",
          comment: "  ",
          onBehalf: true,
        },
        hr,
      ),
    ).rejects.toThrow(/reason is required/i);
    expect(calls).toEqual([]);
    expect(db.tables.audit_logs).toEqual([]);
  });

  it("is refused for anyone without org-wide approval, before any write", async () => {
    const { db, flowFns, calls } = resolveSetup();

    await expect(
      decide(
        db,
        flowFns,
        {
          requestId: "req-1",
          action: "approve",
          comment: "I am the manager",
          onBehalf: true,
        },
        { employeeId: "emp-mgr", userId: "user-mgr", roles: ["manager"] },
      ),
    ).rejects.toThrow(/Only HR Admins/);
    expect(calls).toEqual([]);
    expect(db.tables.audit_logs).toEqual([]);
  });
});

describe("Skip-level override: the skip-level manager must be active", () => {
  it("refuses an override from a skip-level manager who has left, before any write", async () => {
    const db = fakeDb({
      employees: [
        person("req", { skip_level_manager_id: "emp-skip" }),
        person("skip", { status: "exited", active: false }),
      ],
      leave_requests: [pendingRequest({ chain_id: null, current_stage: null })],
    });

    await expect(
      override(
        db,
        { syncRequest: async () => "approved" },
        { requestId: "req-1", action: "reject", comment: "No" },
        { employeeId: "emp-skip", roles: ["manager"] },
      ),
    ).rejects.toThrow(/no longer active/);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
    expect(db.tables.leave_request_events).toEqual([]);
  });

  it("refuses an override after the skip-level manager's last working day", async () => {
    const db = fakeDb({
      employees: [
        person("req", { skip_level_manager_id: "emp-skip" }),
        person("skip", { last_working_day: "2020-01-31" }),
      ],
      leave_requests: [pendingRequest({ chain_id: null, current_stage: null })],
    });

    await expect(
      override(
        db,
        { syncRequest: async () => "rejected" },
        { requestId: "req-1", action: "reject", comment: "No" },
        { employeeId: "emp-skip", roles: ["manager"] },
      ),
    ).rejects.toThrow(/no longer active/);
    expect(db.tables.leave_requests![0]!.status).toBe("pending");
  });
});
