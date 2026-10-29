import test from "node:test";
import assert from "node:assert/strict";

import {
  checkLeaveCollision,
  resolveStartDayMode,
  calculateNextPunchSequence,
  shouldShowAutoCheckoutNotice,
  deriveDailyWorkSessions,
} from "../../src/lib/home-bootstrap";
import type { WorkBreak, WorkSession } from "../../src/lib/worktime";

function makeSession(overrides: Partial<WorkSession> = {}): WorkSession {
  return {
    id: "ws-1",
    employee_id: "emp-001",
    date: "2026-10-21",
    check_in_at: "2026-10-21T04:00:00.000Z", // 9:30 AM IST
    check_out_at: null,
    auto_checked_out: false,
    worked_minutes: null,
    break_minutes: null,
    note: null,
    punch_sequence: 1,
    ...overrides,
  };
}

function makeBreak(overrides: Partial<WorkBreak> = {}): WorkBreak {
  return {
    id: "wb-1",
    session_id: "ws-1",
    employee_id: "emp-001",
    kind: "break",
    started_at: "2026-10-21T06:00:00.000Z",
    ended_at: "2026-10-21T06:30:00.000Z",
    minutes: 30,
    note: null,
    ...overrides,
  };
}

test("Home Start Day: approved leave collision requires explicit confirmation", () => {
  const approvedLeave = {
    id: "req-123",
    status: "approved",
    code_id: "code-cl",
    short_code: "CL",
  };

  // Without confirmation, collision is flagged and starting day is guarded
  const collisionWithoutConfirmation = checkLeaveCollision(
    approvedLeave,
    false,
  );
  assert.equal(collisionWithoutConfirmation.collision, true);
  assert.equal(collisionWithoutConfirmation.requiresConfirmation, true);
  assert.match(
    collisionWithoutConfirmation.message ?? "",
    /approved leave scheduled for today/i,
  );

  // With explicit user confirmation, collision gate is cleared
  const collisionWithConfirmation = checkLeaveCollision(approvedLeave, true);
  assert.equal(collisionWithConfirmation.collision, false);
  assert.equal(collisionWithConfirmation.requiresConfirmation, false);
  assert.equal(collisionWithConfirmation.message, null);

  // No collision when active leave is pending or null
  const noCollision = checkLeaveCollision(
    { id: "req-456", status: "pending" },
    false,
  );
  assert.equal(noCollision.collision, false);
  assert.equal(checkLeaveCollision(null, false).collision, false);
});

test("Home Start Day: WFH mode reflects requires_approval attendance code", () => {
  const approvalRequiredWfhCode = {
    id: "code-wfh-1",
    short_code: "WFH",
    requires_approval: true,
    self_punchable: false,
  };

  const autoWfhCode = {
    id: "code-wfh-2",
    short_code: "WFH",
    requires_approval: false,
    self_punchable: true,
  };

  // WFH when approval is required by the code
  const pendingWfh = resolveStartDayMode(approvalRequiredWfhCode, "wfh");
  assert.equal(pendingWfh.requiresApproval, true);
  assert.equal(pendingWfh.approvalState, "applied");
  assert.match(pendingWfh.notice ?? "", /pending manager approval/i);

  // WFH when self-punchable
  const directWfh = resolveStartDayMode(autoWfhCode, "wfh");
  assert.equal(directWfh.requiresApproval, false);
  assert.equal(directWfh.approvalState, "approved");
  assert.equal(directWfh.notice, null);

  // Office punch is never pending approval
  const officePunch = resolveStartDayMode(approvalRequiredWfhCode, "office");
  assert.equal(officePunch.requiresApproval, false);
  assert.equal(officePunch.approvalState, "approved");
});

test("Home Split Shifts: punch sequence incrementation and multi-session derivation", () => {
  // Session 1: completed shift from 04:00 to 08:00 UTC (240 gross mins, 30 min break -> 210 net)
  const session1 = makeSession({
    id: "ws-1",
    punch_sequence: 1,
    check_in_at: "2026-10-21T04:00:00.000Z",
    check_out_at: "2026-10-21T08:00:00.000Z",
    worked_minutes: 210,
    break_minutes: 30,
  });

  // Calculate next sequence for split shift
  const nextSeq = calculateNextPunchSequence([session1]);
  assert.equal(nextSeq, 2);

  // Session 2: split shift started at 10:00 UTC and currently open at 12:00 UTC (120 mins)
  const session2 = makeSession({
    id: "ws-2",
    punch_sequence: 2,
    check_in_at: "2026-10-21T10:00:00.000Z",
    check_out_at: null,
  });

  const dailySummary = deriveDailyWorkSessions(
    [session1, session2],
    [makeBreak({ session_id: "ws-1", minutes: 30 })],
    10, // 10h max
    "2026-10-21T12:00:00.000Z",
  );

  assert.equal(dailySummary.sessionsCount, 2);
  assert.equal(dailySummary.isOpen, true);
  assert.equal(dailySummary.isComplete, false);
  assert.equal(dailySummary.activeSession?.id, "ws-2");
  // Total gross: 240 + 120 = 360
  assert.equal(dailySummary.grossMinutes, 360);
  // Total breaks: 30
  assert.equal(dailySummary.breakMinutes, 30);
  // Total net: 210 (session 1) + 120 (session 2) = 330
  assert.equal(dailySummary.netMinutes, 330);
});

test("Home Auto-Checkout: detects when auto-checkout fired and surfaces explanation", () => {
  const regularSession = makeSession({
    id: "ws-1",
    auto_checked_out: false,
    check_out_at: "2026-10-21T14:00:00.000Z",
  });

  assert.equal(shouldShowAutoCheckoutNotice([regularSession]), false);

  const autoCheckedOutSession = makeSession({
    id: "ws-2",
    auto_checked_out: true,
    check_out_at: "2026-10-21T14:00:00.000Z",
  });

  assert.equal(
    shouldShowAutoCheckoutNotice([regularSession, autoCheckedOutSession]),
    true,
  );

  const derived = deriveDailyWorkSessions([autoCheckedOutSession]);
  assert.equal(derived.hasAutoCheckedOut, true);
  assert.equal(derived.isComplete, true);
});
