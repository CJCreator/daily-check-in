import test from "node:test";
import assert from "node:assert/strict";

import {
  callTransition,
  loadStages,
  notifyAfterTransition,
  sweepApprovalTimeouts,
  syncRequest,
  type TransitionResult,
} from "../../src/lib/chain-flow.server";
import { SKIP_OVERRIDE_APPROVE, type ChainStage } from "../../src/lib/approval";
import { InMemoryTestDatabase } from "../fixtures/test-db";

// A small, self-contained org: one employee on a team with a manager, and two
// HR admins. Stage 1 is a manager stage, stage 2 an HR stage.
const TEAM = "team-chain-flow";
const OWNER_EMP = "emp-owner";
const OWNER_USER = "usr-owner";
const MGR_EMP = "emp-mgr";
const MGR_USER = "usr-mgr";
const HR_USER = "usr-hr-1";
const HR_USER_2 = "usr-hr-2";
const CHAIN = "chain-flow";
const REQ = "req-1";
const DATE = "2026-03-10";

const STAGES: ChainStage[] = [
  { stage_order: 1, approver_role: "manager", timeout_days: 2 },
  { stage_order: 2, approver_role: "hr_admin", timeout_days: null },
];

function buildDb() {
  const db = new InMemoryTestDatabase();
  db.tables.employees.push(
    {
      id: OWNER_EMP,
      user_id: OWNER_USER,
      team_id: TEAM,
      status: "active",
      active: true,
      location_id: null,
    },
    {
      id: MGR_EMP,
      user_id: MGR_USER,
      team_id: null,
      status: "active",
      active: true,
      location_id: null,
    },
  );
  db.tables.manager_teams.push({
    manager_employee_id: MGR_EMP,
    team_id: TEAM,
  });
  db.tables.user_roles.push(
    { user_id: HR_USER, role: "hr_admin" },
    { user_id: HR_USER_2, role: "hr_admin" },
  );
  db.tables.approval_chain_stages.push(
    { id: "s1", chain_id: CHAIN, ...STAGES[0] },
    { id: "s2", chain_id: CHAIN, ...STAGES[1] },
  );
  db.tables.leave_requests.push({
    id: REQ,
    employee_id: OWNER_EMP,
    date: DATE,
    code_id: "code-cl",
    note: "trip",
    chain_id: CHAIN,
    current_stage: 1,
    status: "pending",
    visible_status: "applied",
    request_kind: "leave",
  });
  return db;
}

function transition(over: Partial<TransitionResult> = {}): TransitionResult {
  return {
    status: "pending",
    visible_status: "applied",
    stage_order_completed: null,
    next_stage_order: null,
    skipped_stage_orders: [],
    needs_review: false,
    owner_employee_id: OWNER_EMP,
    approver_role_of_next_stage: null,
    notify_admin: false,
    ...over,
  };
}

const REQUEST = {
  id: REQ,
  employee_id: OWNER_EMP,
  date: DATE,
  request_kind: "leave" as string | null,
};

function messagesFor(
  db: InMemoryTestDatabase,
  userId: string,
  type?: string,
): string[] {
  return db.tables.notifications
    .filter((n) => n.user_id === userId && (!type || n.type === type))
    .map((n) => n.message as string);
}

/** Wrap the in-memory client so transition_request returns scripted results. */
function scriptTransitions(
  db: InMemoryTestDatabase,
  handler: (
    args: Record<string, unknown>,
    call: number,
  ) => {
    data: unknown;
    error: { message: string } | null;
  },
) {
  const client = db.createClient();
  const calls: Record<string, unknown>[] = [];
  const baseRpc = client.rpc;
  client.rpc = async (name: string, args: Record<string, unknown>) => {
    if (name !== "transition_request") return baseRpc(name, args);
    calls.push(args);
    return handler(args, calls.length);
  };
  return { client, calls };
}

// ---------------------------------------------------------------- callTransition

test("chain-flow: callTransition sends the request, action and comment to transition_request", async () => {
  const sent: Record<string, unknown>[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      assert.equal(name, "transition_request");
      sent.push(args);
      return { data: transition({ status: "approved" }), error: null };
    },
  };

  const result = await callTransition(client, REQ, "approve", "looks fine");

  assert.equal(result.status, "approved");
  assert.deepEqual(sent, [
    { _request_id: REQ, _action: "approve", _comment: "looks fine" },
  ]);
});

test("chain-flow: callTransition turns a database error into a thrown Error", async () => {
  const client = {
    rpc: async () => ({
      data: null,
      error: { message: "not your stage to decide" },
    }),
  };

  await assert.rejects(
    () => callTransition(client, REQ, "approve", null),
    (err: unknown) =>
      // REM-035: raw database text is logged server-side and replaced with a fixed message.
      err instanceof Error &&
      err.message === "Could not process approval chain stages.",
  );
});

// ------------------------------------------------------------------- loadStages

test("chain-flow: loadStages returns only the chain's stages in stage order", async () => {
  const db = buildDb();
  db.tables.approval_chain_stages.push({
    id: "other",
    chain_id: "chain-other",
    stage_order: 1,
    approver_role: "hr_admin",
    timeout_days: null,
  });

  const stages = await loadStages(db.createClient(), CHAIN);

  assert.deepEqual(
    stages.map((s) => [s.stage_order, s.approver_role]),
    [
      [1, "manager"],
      [2, "hr_admin"],
    ],
  );
});

// largest branch of syncRequest: which attendance rows follow the request

test("chain-flow: syncRequest deletes attendance rows when a request is rejected", async () => {
  const db = buildDb();
  db.tables.attendance_entries.push(
    {
      id: "att-1",
      employee_id: OWNER_EMP,
      date: DATE,
      leave_request_id: REQ,
      approval_state: "applied",
    },
    {
      id: "att-2",
      employee_id: OWNER_EMP,
      date: "2026-03-11",
      leave_request_id: "req-other",
      approval_state: "applied",
    },
  );

  const visible = await syncRequest(db.createClient(), REQ, "rejected");

  assert.equal(visible, "rejected");
  assert.equal(
    db.tables.leave_requests.find((r) => r.id === REQ)?.visible_status,
    "rejected",
  );
  assert.deepEqual(
    db.tables.attendance_entries.map((e) => e.id),
    ["att-2"],
  );
});

test("chain-flow: syncRequest also clears attendance rows when a request is withdrawn", async () => {
  const db = buildDb();
  db.tables.attendance_entries.push({
    id: "att-1",
    employee_id: OWNER_EMP,
    date: DATE,
    leave_request_id: REQ,
    approval_state: "applied",
  });

  const visible = await syncRequest(db.createClient(), REQ, "withdrawn");

  assert.equal(visible, "withdrawn");
  assert.equal(db.tables.attendance_entries.length, 0);
});

test("chain-flow: syncRequest writes an approved attendance entry, replacing the employee's row for that date", async () => {
  const db = buildDb();
  db.tables.attendance_entries.push({
    id: "att-existing",
    employee_id: OWNER_EMP,
    date: DATE,
    code_id: "code-absent",
    note: null,
    approval_state: "applied",
    leave_request_id: REQ,
  });

  const visible = await syncRequest(db.createClient(), REQ, "approved");

  assert.equal(visible, "approved");
  const entries = db.tables.attendance_entries.filter(
    (e) => e.employee_id === OWNER_EMP && e.date === DATE,
  );
  assert.equal(entries.length, 1, "one entry per employee and date");
  assert.equal(entries[0].code_id, "code-cl");
  assert.equal(entries[0].note, "trip");
  assert.equal(entries[0].approval_state, "approved");
  assert.equal(entries[0].leave_request_id, REQ);
});

test("chain-flow: syncRequest treats a skip-level override on a pending request as approved", async () => {
  const db = buildDb();
  db.tables.leave_request_events.push({
    request_id: REQ,
    action: SKIP_OVERRIDE_APPROVE,
    actor_role: "manager",
  });

  const visible = await syncRequest(db.createClient(), REQ, "pending");

  assert.equal(visible, "approved");
  const entry = db.tables.attendance_entries.find(
    (e) => e.employee_id === OWNER_EMP && e.date === DATE,
  );
  assert.equal(entry?.approval_state, "approved");
});

test("chain-flow: syncRequest writes nothing to attendance when an approved request no longer exists", async () => {
  const db = new InMemoryTestDatabase();

  const visible = await syncRequest(
    db.createClient(),
    "req-missing",
    "approved",
  );

  assert.equal(visible, "approved");
  assert.equal(db.tables.attendance_entries.length, 0);
});

test("chain-flow: syncRequest mirrors the visible status onto attendance rows for a still-open request", async () => {
  const db = buildDb();
  db.tables.attendance_entries.push({
    id: "att-1",
    employee_id: OWNER_EMP,
    date: DATE,
    leave_request_id: REQ,
    approval_state: "approved",
  });

  const visible = await syncRequest(db.createClient(), REQ, "pending");

  assert.equal(visible, "applied");
  assert.equal(db.tables.attendance_entries[0].approval_state, "applied");
});

test("chain-flow: syncRequest passes a cancelled request's status through to attendance", async () => {
  const db = buildDb();
  db.tables.attendance_entries.push({
    id: "att-1",
    employee_id: OWNER_EMP,
    date: DATE,
    leave_request_id: REQ,
    approval_state: "approved",
  });

  const visible = await syncRequest(db.createClient(), REQ, "cancelled");

  assert.equal(visible, "cancelled");
  assert.equal(db.tables.attendance_entries[0].approval_state, "cancelled");
});

// ------------------------------------------------------- notifyAfterTransition

test("chain-flow: a rejection tells the owner, with the comment, and does not move the request on", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "reject",
    transition({ status: "rejected" }),
    { forced: false, comment: "Overlaps a release" },
  );

  assert.deepEqual(messagesFor(db, OWNER_USER, "request_rejected"), [
    `Your leave request for ${DATE} was rejected: Overlaps a release`,
  ]);
  assert.equal(db.tables.notifications.length, 1);
});

test("chain-flow: an HR override rejection says HR Admin rejected it and uses the attendance-correction noun", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    { ...REQUEST, request_kind: "regularization" },
    STAGES,
    "force_reject",
    transition({ status: "rejected" }),
    { forced: true, comment: "Duplicate of an earlier entry" },
  );

  assert.deepEqual(messagesFor(db, OWNER_USER, "request_rejected"), [
    `Your attendance correction for ${DATE} was rejected by HR Admin: Duplicate of an earlier entry`,
  ]);
});

test("chain-flow: an HR override approval tells the owner HR Admin approved it", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "force_approve",
    transition({ status: "approved" }),
    { forced: true, comment: null },
  );

  assert.deepEqual(messagesFor(db, OWNER_USER, "request_approved"), [
    `Your leave request for ${DATE} was approved by HR Admin.`,
  ]);
});

test("chain-flow: a timeout approval says the request was auto-approved", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "timeout",
    transition({ status: "approved" }),
    { forced: false, comment: null },
  );

  assert.deepEqual(messagesFor(db, OWNER_USER, "request_approved"), [
    `Your leave request for ${DATE} was auto-approved.`,
  ]);
});

test("chain-flow: an ordinary approval says the request was approved", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    { ...REQUEST, request_kind: "regularization" },
    STAGES,
    "approve",
    transition({ status: "approved" }),
    { forced: false, comment: null },
  );

  assert.deepEqual(messagesFor(db, OWNER_USER, "request_approved"), [
    `Your attendance correction for ${DATE} was approved.`,
  ]);
});

test("chain-flow: a withdrawal sends no owner or approver notification", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "withdraw",
    transition({ status: "withdrawn" }),
    { forced: false, comment: null },
  );

  assert.equal(db.tables.notifications.length, 0);
});

test("chain-flow: a pending result that did not complete a stage notifies nobody", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "approve",
    transition({ stage_order_completed: null }),
    { forced: false, comment: null },
  );

  assert.equal(db.tables.notifications.length, 0);
});

test("chain-flow: a stage decision tells the owner and the next stage's approvers", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "approve",
    transition({ stage_order_completed: 1, next_stage_order: 2 }),
    { forced: false, comment: null },
  );

  assert.deepEqual(messagesFor(db, OWNER_USER, "request_stage"), [
    `Your leave request for ${DATE} passed step 1 and is now with the next approver.`,
  ]);
  assert.deepEqual(messagesFor(db, HR_USER, "approval_waiting"), [
    `A leave request for ${DATE} is waiting for your decision.`,
  ]);
  assert.deepEqual(messagesFor(db, HR_USER_2, "approval_waiting"), [
    `A leave request for ${DATE} is waiting for your decision.`,
  ]);
  assert.equal(
    db.tables.notifications.some((n) => n.type === "approval_escalated"),
    false,
    "only a timeout escalates to the stage that was passed",
  );
});

test("chain-flow: a timeout escalates to the passed stage's approver and tells the owner it moved on", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "timeout",
    transition({ stage_order_completed: 1, next_stage_order: 2 }),
    { forced: false, comment: null },
  );

  assert.deepEqual(messagesFor(db, MGR_USER, "approval_escalated"), [
    `A leave request for ${DATE} was auto-approved past your stage after 2 day(s).`,
  ]);
  assert.deepEqual(messagesFor(db, OWNER_USER, "request_stage"), [
    `Your leave request for ${DATE} moved on to the next approver.`,
  ]);
  assert.equal(messagesFor(db, HR_USER, "approval_waiting").length, 1);
});

test("chain-flow: a timeout whose stage is not in the chain sends no escalation", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "timeout",
    transition({ stage_order_completed: 9, next_stage_order: null }),
    { forced: false, comment: null },
  );

  assert.equal(
    db.tables.notifications.some((n) => n.type === "approval_escalated"),
    false,
  );
  assert.equal(messagesFor(db, OWNER_USER, "request_stage").length, 1);
});

test("chain-flow: when no HR approver can act on the HR stage, HR is asked to review and the next stage is not notified", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "approve",
    transition({
      stage_order_completed: 1,
      next_stage_order: 2,
      needs_review: true,
    }),
    { forced: false, comment: null },
  );

  const reviewMessage = `A leave request for ${DATE} needs HR / Admin review: no eligible approver is available for its HR step.`;
  assert.deepEqual(messagesFor(db, HR_USER, "approval_waiting"), [
    reviewMessage,
  ]);
  assert.deepEqual(messagesFor(db, HR_USER_2, "approval_waiting"), [
    reviewMessage,
  ]);
  assert.equal(
    messagesFor(db, OWNER_USER, "request_stage").length,
    1,
    "the owner is still told the request moved on",
  );
});

test("chain-flow: a stage decision with no next stage notifies only the owner", async () => {
  const db = buildDb();

  await notifyAfterTransition(
    db.createClient(),
    REQUEST,
    STAGES,
    "approve",
    transition({ stage_order_completed: 2, next_stage_order: null }),
    { forced: false, comment: null },
  );

  assert.equal(db.tables.notifications.length, 1);
  assert.equal(db.tables.notifications[0].type, "request_stage");
});

// ---------------------------------------------------------- sweepApprovalTimeouts

test("chain-flow: the sweep escalates a request with no approval route once, then leaves it alone", async () => {
  const db = new InMemoryTestDatabase();
  db.tables.user_roles.push({ user_id: HR_USER, role: "hr_admin" });
  db.tables.leave_requests.push(
    {
      id: "req-orphan",
      employee_id: OWNER_EMP,
      date: DATE,
      chain_id: null,
      status: "pending",
    },
    {
      id: "req-decided",
      employee_id: OWNER_EMP,
      date: DATE,
      chain_id: null,
      status: "approved",
    },
  );
  const client = db.createClient();

  assert.equal(await sweepApprovalTimeouts(client), 1);
  assert.equal(await sweepApprovalTimeouts(client), 0);

  const escalations = db.tables.leave_request_events.filter(
    (e) => e.action === "escalated_to_admin",
  );
  assert.equal(escalations.length, 1);
  assert.equal(escalations[0].request_id, "req-orphan");
  assert.deepEqual(messagesFor(db, HR_USER, "approval_waiting"), [
    `A leave request for ${DATE} has no approval chain assigned and was escalated to HR / Admin.`,
  ]);
});

test("chain-flow: the sweep advances an overdue chain request one step and stops when there is nothing more to move", async () => {
  const db = buildDb();
  const { client, calls } = scriptTransitions(db, (_args, call) =>
    call === 1
      ? {
          data: transition({ stage_order_completed: 1, next_stage_order: 2 }),
          error: null,
        }
      : { data: transition({ stage_order_completed: null }), error: null },
  );

  const advanced = await sweepApprovalTimeouts(client);

  assert.equal(advanced, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    _request_id: REQ,
    _action: "timeout",
    _comment: null,
  });
  assert.deepEqual(messagesFor(db, OWNER_USER, "request_stage"), [
    `Your leave request for ${DATE} moved on to the next approver.`,
  ]);
});

test("chain-flow: the sweep stops after a step that approves the request", async () => {
  const db = buildDb();
  const { client, calls } = scriptTransitions(db, () => ({
    data: transition({ status: "approved", stage_order_completed: 2 }),
    error: null,
  }));

  const advanced = await sweepApprovalTimeouts(client);

  assert.equal(advanced, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(messagesFor(db, OWNER_USER, "request_approved"), [
    `Your leave request for ${DATE} was auto-approved.`,
  ]);
});

test("chain-flow: the sweep never takes more than 20 timeout steps for one request", async () => {
  const db = buildDb();
  const { client, calls } = scriptTransitions(db, () => ({
    data: transition({ stage_order_completed: 1, next_stage_order: 2 }),
    error: null,
  }));

  const advanced = await sweepApprovalTimeouts(client);

  assert.equal(advanced, 20);
  assert.equal(calls.length, 20);
});

test("chain-flow: a failed timeout step is logged, and the sweep reports it after the run", async () => {
  const db = buildDb();
  const { client } = scriptTransitions(db, () => ({
    data: null,
    error: { message: "function transition_request failed" },
  }));

  const logged: unknown[][] = [];
  const realError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  let thrown: unknown = null;
  try {
    await sweepApprovalTimeouts(client);
  } catch (err) {
    thrown = err;
  } finally {
    console.error = realError;
  }

  // A failed step is no longer reported as success: the sweep rejects once it has run every request.
  assert.match(
    String((thrown as Error | null)?.message),
    /Approval sweep: 1 of 1 requests failed/,
  );
  // dbError (REM-035) also logs the raw database text; count only the sweep's own log line.
  const sweepLogs = logged.filter(
    (args) => !String(args[0]).startsWith("[dbError]"),
  );
  assert.equal(sweepLogs.length, 1);
  assert.match(String(sweepLogs[0][0]), /Failed to process timed-out request/);
  assert.equal(db.tables.notifications.length, 0);
});
