import test from "node:test";
import assert from "node:assert/strict";

import {
  deriveWorkSession,
  type WorkBreak,
  type WorkSession,
} from "../../src/lib/worktime";

function session(overrides: Partial<WorkSession> = {}): WorkSession {
  return {
    id: "s1",
    employee_id: "e1",
    date: "2026-03-02",
    check_in_at: "2026-03-02T03:30:00.000Z",
    check_out_at: null,
    auto_checked_out: false,
    worked_minutes: null,
    break_minutes: null,
    note: null,
    ...overrides,
  };
}

function workBreak(overrides: Partial<WorkBreak> = {}): WorkBreak {
  return {
    id: "b1",
    session_id: "s1",
    employee_id: "e1",
    kind: "lunch",
    started_at: "2026-03-02T05:30:00.000Z",
    ended_at: "2026-03-02T06:00:00.000Z",
    minutes: null,
    note: null,
    ...overrides,
  };
}

test("Work Session: an open session derives gross, breaks, net and still-open state", () => {
  const derived = deriveWorkSession(
    session(),
    [workBreak()],
    10,
    "2026-03-02T07:30:00.000Z",
  );

  assert.equal(derived.grossMinutes, 240);
  assert.equal(derived.breakMinutes, 30);
  assert.equal(derived.netMinutes, 210);
  assert.equal(derived.isOpen, true);
  assert.equal(derived.isComplete, false);
});

test("Work Session: a closed session trusts its stored net minutes", () => {
  const derived = deriveWorkSession(
    session({
      check_out_at: "2026-03-02T12:30:00.000Z",
      worked_minutes: 420,
      break_minutes: 30,
    }),
    [workBreak()],
    10,
  );

  assert.equal(derived.netMinutes, 420);
  assert.equal(derived.breakMinutes, 30);
  assert.equal(derived.isComplete, true);
});

test("Work Session: an open session is capped at the daily maximum", () => {
  const derived = deriveWorkSession(
    session(),
    [],
    8,
    "2026-03-02T13:30:00.000Z",
  );

  assert.equal(derived.grossMinutes, 600);
  assert.equal(derived.netMinutes, 480);
});
