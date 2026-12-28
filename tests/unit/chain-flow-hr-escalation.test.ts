/**
 * ISS-15 (spec §5.1, REQ-014 AC-5): a stuck HR approval stage — one that timed out, or one nobody
 * other than the requester can act on — is announced to every HR and Admin user except the
 * requester. When the requester is the only HR user, the Admin users still hear about it. The
 * timeout sweep no longer passes over an overdue HR stage that transition_request cannot move: it
 * escalates it once. HR-stage approver resolution never returns the requester.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { ChainStage } from "../../src/lib/approval";
import {
  findActionableStage,
  notifyAfterTransition,
  sweepApprovalTimeouts,
  type TransitionResult,
} from "../../src/lib/chain-flow.server";
import {
  hrEscalationUserIds,
  stageApproverUserIds,
} from "../../src/lib/notify.server";

type Row = Record<string, unknown>;

/** The chainable query builder the fake `from` returns; it is also awaitable. */
type QueryDouble = {
  select: () => QueryDouble;
  eq: (column: string, value: unknown) => QueryDouble;
  in: (column: string, values: unknown[]) => QueryDouble;
  order: () => QueryDouble;
  range: (from: number, to: number) => QueryDouble;
  limit: (n: number) => QueryDouble;
  maybeSingle: () => Promise<{ data: Row | null; error: null }>;
  insert: (payload: Row | Row[]) => Promise<{ data: null; error: null }>;
  then: (
    resolve: (value: unknown) => unknown,
    reject: (reason: unknown) => unknown,
  ) => Promise<unknown>;
};

/**
 * What transition_request returns when a timeout moves nothing — e.g. an overdue HR stage nobody
 * but the requester could act on (0077: the F92 guard returns before any change).
 */
const NOTHING_MOVED: TransitionResult = {
  status: "pending",
  visible_status: "applied",
  stage_order_completed: null,
  next_stage_order: null,
  skipped_stage_orders: [],
  needs_review: false,
  owner_employee_id: "emp-req",
  approver_role_of_next_stage: null,
  notify_admin: false,
};

/** A small chainable stand-in for the Supabase client: equality and `in` filters only. */
function fakeDb(seed: {
  user_roles: Row[];
  employees?: Row[];
  manager_teams?: Row[];
  leave_requests?: Row[];
  approval_chain_stages?: Row[];
}) {
  const tables: Record<string, Row[]> = {
    employees: seed.employees ?? EMPLOYEES.map((e) => ({ ...e })),
    user_roles: seed.user_roles,
    teams: [],
    manager_teams: seed.manager_teams ?? [],
    leave_requests: seed.leave_requests ?? [],
    approval_chain_stages: seed.approval_chain_stages ?? [],
    leave_request_events: [],
    notifications: [],
    audit_logs: [],
  };
  const rpcCalls: { name: string; args: Row }[] = [];

  /** The sweep's transition_request call. Here a timeout never moves a stage. */
  async function rpc(name: string, args: Row) {
    rpcCalls.push({ name, args });
    return { data: { ...NOTHING_MOVED }, error: null };
  }

  function from(table: string) {
    const rows = tables[table];
    if (!rows) throw new Error(`unexpected table ${table}`);
    const filters: ((row: Row) => boolean)[] = [];
    let max = Number.POSITIVE_INFINITY;
    const result = () =>
      rows.filter((row) => filters.every((keep) => keep(row))).slice(0, max);

    // An update applies its patch to the rows the filters match, when the chain is awaited or selected.
    let pendingPatch: Row | null = null;
    const query = {
      select: () => {
        if (!pendingPatch) return query;
        const matched = result();
        for (const row of matched) Object.assign(row, pendingPatch);
        pendingPatch = null;
        return Promise.resolve({ data: matched, error: null });
      },
      update: (patch: Row) => {
        pendingPatch = patch;
        return query;
      },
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
      maybeSingle: async () => ({ data: result()[0] ?? null, error: null }),
      insert: async (payload: Row | Row[]) => {
        rows.push(...(Array.isArray(payload) ? payload : [payload]));
        return { data: null, error: null };
      },
      then: (
        resolve: (value: unknown) => unknown,
        reject: (reason: unknown) => unknown,
      ) =>
        Promise.resolve({ data: result(), error: null }).then(resolve, reject),
    } as unknown as QueryDouble & { update: (patch: Row) => QueryDouble };
    return query;
  }

  return { tables, from, rpc, rpcCalls };
}

/** One active, signed-in employee: `emp-<key>` linked to `user-<key>`. */
const person = (key: string): Row => ({
  id: `emp-${key}`,
  user_id: `user-${key}`,
  team_id: null,
  status: "active",
  active: true,
});

// "req" is the requester; they hold HR (and, in some cases below, Admin) themselves.
const EMPLOYEES: Row[] = [
  "req",
  "hr2",
  "admin",
  "admin2",
  "both",
  "staff",
  "mgr",
].map(person);

/** Requester and one other person hold HR; two hold Admin (one of them also HR); one is staff. */
const MIXED_ROLES: Row[] = [
  { user_id: "user-req", role: "hr_admin" },
  { user_id: "user-hr2", role: "hr_admin" },
  { user_id: "user-admin", role: "admin" },
  { user_id: "user-both", role: "hr_admin" },
  { user_id: "user-both", role: "admin" },
  { user_id: "user-staff", role: "employee" },
];

/** The requester is the only HR user. */
const SOLE_HR_REQUESTER: Row[] = [
  { user_id: "user-req", role: "hr_admin" },
  { user_id: "user-admin", role: "admin" },
  { user_id: "user-admin2", role: "admin" },
  { user_id: "user-staff", role: "employee" },
];

const REQUEST = { id: "req-1", employee_id: "emp-req", date: "2026-11-02" };

function pendingResult(over: Partial<TransitionResult>): TransitionResult {
  return {
    status: "pending",
    visible_status: "applied",
    stage_order_completed: 1,
    next_stage_order: 2,
    skipped_stage_orders: [],
    needs_review: false,
    owner_employee_id: "emp-req",
    approver_role_of_next_stage: null,
    notify_admin: false,
    ...over,
  };
}

function recipients(db: ReturnType<typeof fakeDb>, type: string): string[] {
  return db.tables
    .notifications!.filter((n) => n.type === type)
    .map((n) => n.user_id as string)
    .sort();
}

function notificationsFor(db: ReturnType<typeof fakeDb>, userId: string) {
  return db.tables.notifications!.filter((n) => n.user_id === userId);
}

// notify() forwards approval alerts to Zoho Cliq when a webhook is configured. Unit tests never
// reach the network: any webhook call is answered locally.
const originalFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async () =>
    new Response("{}", { status: 200 })) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

describe("ISS-15: a stuck HR stage escalates to HR and Admin, never the requester", () => {
  const managerThenHr: ChainStage[] = [
    { stage_order: 1, approver_role: "manager", timeout_days: null },
    { stage_order: 2, approver_role: "hr_admin", timeout_days: null },
  ];

  it("an HR stage nobody can act on notifies every HR and Admin user except the requester", async () => {
    const db = fakeDb({ user_roles: MIXED_ROLES });

    await notifyAfterTransition(
      db,
      REQUEST,
      managerThenHr,
      "approve",
      pendingResult({
        needs_review: true,
        approver_role_of_next_stage: "hr_admin",
        notify_admin: true,
      }),
      { forced: false, comment: null },
    );

    expect(recipients(db, "approval_waiting")).toEqual([
      "user-admin",
      "user-both",
      "user-hr2",
    ]);
    // The requester only hears that their own request moved on — never a request to review it.
    expect(notificationsFor(db, "user-req").map((n) => n.type)).toEqual([
      "request_stage",
    ]);
    expect(notificationsFor(db, "user-staff")).toEqual([]);
  });

  it("when the requester is the only HR user, the Admin users are notified and the requester is not", async () => {
    const db = fakeDb({ user_roles: SOLE_HR_REQUESTER });

    await notifyAfterTransition(
      db,
      REQUEST,
      managerThenHr,
      "approve",
      pendingResult({
        needs_review: true,
        approver_role_of_next_stage: "hr_admin",
        notify_admin: true,
      }),
      { forced: false, comment: null },
    );

    expect(recipients(db, "approval_waiting")).toEqual([
      "user-admin",
      "user-admin2",
    ]);
    expect(
      notificationsFor(db, "user-req").some(
        (n) => n.type === "approval_waiting",
      ),
    ).toBe(false);
  });

  it("the requester holding both HR and Admin is still never notified to review their own request", async () => {
    const db = fakeDb({
      user_roles: [
        { user_id: "user-req", role: "hr_admin" },
        { user_id: "user-req", role: "admin" },
        { user_id: "user-admin", role: "admin" },
      ],
    });

    await notifyAfterTransition(
      db,
      REQUEST,
      managerThenHr,
      "approve",
      pendingResult({ needs_review: true, notify_admin: true }),
      { forced: false, comment: null },
    );

    expect(recipients(db, "approval_waiting")).toEqual(["user-admin"]);
  });

  it("a timed-out HR stage escalates to every HR and Admin user except the requester", async () => {
    const db = fakeDb({ user_roles: MIXED_ROLES });
    const hrThenManager: ChainStage[] = [
      { stage_order: 1, approver_role: "hr_admin", timeout_days: 2 },
      { stage_order: 2, approver_role: "manager", timeout_days: null },
    ];

    await notifyAfterTransition(
      db,
      REQUEST,
      hrThenManager,
      "timeout",
      pendingResult({ approver_role_of_next_stage: "manager" }),
      { forced: false, comment: null },
    );

    expect(recipients(db, "approval_escalated")).toEqual([
      "user-admin",
      "user-both",
      "user-hr2",
    ]);
    expect(
      notificationsFor(db, "user-req").some(
        (n) => n.type === "approval_escalated",
      ),
    ).toBe(false);
  });

  it("a timed-out HR stage reaches the Admin users when the requester is the only HR user", async () => {
    const db = fakeDb({ user_roles: SOLE_HR_REQUESTER });
    const hrThenManager: ChainStage[] = [
      { stage_order: 1, approver_role: "hr_admin", timeout_days: 2 },
      { stage_order: 2, approver_role: "manager", timeout_days: null },
    ];

    await notifyAfterTransition(
      db,
      REQUEST,
      hrThenManager,
      "timeout",
      pendingResult({ approver_role_of_next_stage: "manager" }),
      { forced: false, comment: null },
    );

    expect(recipients(db, "approval_escalated")).toEqual([
      "user-admin",
      "user-admin2",
    ]);
  });

  it("a timed-out manager stage still tells only that stage's approvers, then the HR approvers", async () => {
    const employees = EMPLOYEES.map((e) => ({ ...e }));
    for (const e of employees) {
      if (e.id === "emp-req" || e.id === "emp-mgr") e.team_id = "team-1";
    }
    const db = fakeDb({
      user_roles: MIXED_ROLES,
      employees,
      manager_teams: [{ team_id: "team-1", manager_employee_id: "emp-mgr" }],
    });
    const managerTimedThenHr: ChainStage[] = [
      { stage_order: 1, approver_role: "manager", timeout_days: 2 },
      { stage_order: 2, approver_role: "hr_admin", timeout_days: null },
    ];

    await notifyAfterTransition(
      db,
      REQUEST,
      managerTimedThenHr,
      "timeout",
      pendingResult({ approver_role_of_next_stage: "hr_admin" }),
      { forced: false, comment: null },
    );

    expect(recipients(db, "approval_escalated")).toEqual(["user-mgr"]);
    // The next HR stage is routed to the HR approvers, never the requester.
    expect(recipients(db, "approval_waiting")).toEqual([
      "user-both",
      "user-hr2",
    ]);
  });

  it("a request with no approval route escalates to HR and Admin users, never the requester", async () => {
    const db = fakeDb({
      user_roles: SOLE_HR_REQUESTER,
      leave_requests: [
        {
          id: "req-unrouted",
          employee_id: "emp-req",
          date: "2026-11-02",
          chain_id: null,
          current_stage: null,
          stage_entered_at: "2026-10-01T00:00:00.000Z",
          status: "pending",
        },
      ],
    });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(recipients(db, "approval_waiting")).toEqual([
      "user-admin",
      "user-admin2",
    ]);
    expect(notificationsFor(db, "user-req")).toEqual([]);
  });
});

describe("ISS-15: the timeout sweep escalates an HR stage stuck with no eligible approver", () => {
  /** An HR first stage with a timeout, then a manager stage. */
  const HR_THEN_MANAGER: Row[] = [
    {
      chain_id: "chain-1",
      stage_order: 1,
      approver_role: "hr_admin",
      timeout_days: 2,
    },
    {
      chain_id: "chain-1",
      stage_order: 2,
      approver_role: "manager",
      timeout_days: null,
    },
  ];

  /** The requester's own request, on the HR stage and long overdue. */
  const stuckOnHrStage = (): Row => ({
    id: "req-stuck",
    employee_id: "emp-req",
    date: "2026-11-02",
    chain_id: "chain-1",
    current_stage: 1,
    stage_entered_at: "2026-10-01T00:00:00.000Z",
    status: "pending",
  });

  it("notifies the Admin users once, never the requester, when the requester is the only HR user", async () => {
    const db = fakeDb({
      user_roles: SOLE_HR_REQUESTER,
      approval_chain_stages: HR_THEN_MANAGER.map((s) => ({ ...s })),
      leave_requests: [stuckOnHrStage()],
    });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(db.rpcCalls.map((c) => c.args["_action"])).toEqual(["timeout"]);
    expect(recipients(db, "approval_waiting")).toEqual([
      "user-admin",
      "user-admin2",
    ]);
    expect(notificationsFor(db, "user-req")).toEqual([]);
    expect(
      db.tables
        .leave_request_events!.filter((e) => e.action === "needs_review")
        .map((e) => e.stage_order),
    ).toEqual([1]);

    // The next sweep finds the stage already flagged and stays quiet.
    expect(await sweepApprovalTimeouts(db)).toBe(0);
    expect(recipients(db, "approval_waiting")).toEqual([
      "user-admin",
      "user-admin2",
    ]);
    expect(
      db.tables.leave_request_events!.filter(
        (e) => e.action === "needs_review",
      ),
    ).toHaveLength(1);
  });

  it("notifies every other HR and Admin user when the requester also holds Admin", async () => {
    const db = fakeDb({
      user_roles: [
        { user_id: "user-req", role: "hr_admin" },
        { user_id: "user-req", role: "admin" },
        { user_id: "user-admin", role: "admin" },
      ],
      approval_chain_stages: HR_THEN_MANAGER.map((s) => ({ ...s })),
      leave_requests: [stuckOnHrStage()],
    });

    expect(await sweepApprovalTimeouts(db)).toBe(1);

    expect(recipients(db, "approval_waiting")).toEqual(["user-admin"]);
    expect(notificationsFor(db, "user-req")).toEqual([]);
  });

  it("leaves an HR stage alone while another HR user can still act on it", async () => {
    const db = fakeDb({
      user_roles: MIXED_ROLES,
      approval_chain_stages: HR_THEN_MANAGER.map((s) => ({ ...s })),
      leave_requests: [stuckOnHrStage()],
    });

    expect(await sweepApprovalTimeouts(db)).toBe(0);

    expect(db.tables.notifications).toEqual([]);
    expect(db.tables.leave_request_events).toEqual([]);
  });
});

describe("ISS-15: HR-stage approver resolution never returns the requester", () => {
  const hrStage: ChainStage = {
    stage_order: 1,
    approver_role: "hr_admin",
    timeout_days: null,
  };

  it("stageApproverUserIds leaves out the requester even when they hold HR and Admin", async () => {
    const db = fakeDb({
      user_roles: [
        { user_id: "user-req", role: "hr_admin" },
        { user_id: "user-req", role: "admin" },
        { user_id: "user-hr2", role: "hr_admin" },
      ],
    });

    const ids = await stageApproverUserIds(db, hrStage, "emp-req");

    expect(ids).toEqual(["user-hr2"]);
  });

  it("with the requester as the only HR user, the stage has no approver and is flagged for review", async () => {
    const db = fakeDb({ user_roles: SOLE_HR_REQUESTER });

    expect(await stageApproverUserIds(db, hrStage, "emp-req")).toEqual([]);

    const found = await findActionableStage(db, [hrStage], 1, "emp-req");
    expect(found.stage).toBeNull();
    expect(found.needsOwnerReview).toBe(true);
  });

  it("hrEscalationUserIds lists each HR and Admin user once and never the requester", async () => {
    const db = fakeDb({ user_roles: MIXED_ROLES });

    const ids = await hrEscalationUserIds(db, "emp-req");

    expect(ids.slice().sort()).toEqual(["user-admin", "user-both", "user-hr2"]);
  });

  it("hrEscalationUserIds falls back to the Admin users when the requester is the only HR user", async () => {
    const db = fakeDb({ user_roles: SOLE_HR_REQUESTER });

    const ids = await hrEscalationUserIds(db, "emp-req");

    expect(ids.slice().sort()).toEqual(["user-admin", "user-admin2"]);
  });
});

describe("a departed approver's step is skipped, and an unsaved notice counts as a failure", () => {
  const DEPARTED_THEN_HR: Row[] = [
    {
      chain_id: "chain-1",
      stage_order: 1,
      approver_role: "manager",
      timeout_days: 2,
    },
    {
      chain_id: "chain-1",
      stage_order: 2,
      approver_role: "hr_admin",
      timeout_days: null,
    },
  ];
  const stuckOnManager = (): Row => ({
    id: "req-departed",
    employee_id: "emp-req",
    date: "2026-11-02",
    chain_id: "chain-1",
    current_stage: 1,
    stage_entered_at: "2026-10-01T00:00:00.000Z",
    status: "pending",
  });

  /** The fake db, but every notification insert fails, as a dropped write would. */
  function withFailingNotices(db: ReturnType<typeof fakeDb>) {
    return {
      ...db,
      from: (table: string) => {
        if (table !== "notifications") return db.from(table);
        return {
          insert: async () => ({
            data: null,
            error: { message: "insert failed" },
          }),
        };
      },
    } as unknown as Parameters<typeof sweepApprovalTimeouts>[0];
  }

  it("moves the request on and reports the sweep as failed when its notices are not saved", async () => {
    const db = fakeDb({
      user_roles: MIXED_ROLES,
      approval_chain_stages: DEPARTED_THEN_HR.map((s) => ({ ...s })),
      leave_requests: [stuckOnManager()],
    });
    const failing = withFailingNotices(db);
    await expect(sweepApprovalTimeouts(failing)).rejects.toThrow(
      /1 of 1 requests failed/,
    );
    // The move is not undone.
    expect(db.tables.leave_requests![0]!.current_stage).toBe(2);
  });

  it("counts the step as moved when its notices are saved", async () => {
    const db = fakeDb({
      user_roles: MIXED_ROLES,
      approval_chain_stages: DEPARTED_THEN_HR.map((s) => ({ ...s })),
      leave_requests: [stuckOnManager()],
    });
    expect(await sweepApprovalTimeouts(db)).toBe(1);
    expect(db.tables.leave_requests![0]!.current_stage).toBe(2);
  });
});
