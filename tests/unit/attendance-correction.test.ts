import test from "node:test";
import assert from "node:assert/strict";

import {
  canCorrectAttendanceForEmployee,
  isAttendanceCorrector,
} from "../../src/lib/attendance-correction";

const target = { teamId: "team-1", skipLevelManagerId: "emp-skip" };

test("Attendance Correction: only team leads, managers and HR can correct", () => {
  assert.equal(isAttendanceCorrector(["employee"]), false);
  assert.equal(isAttendanceCorrector(["team_lead"]), true);
  assert.equal(isAttendanceCorrector(["manager"]), true);
  assert.equal(isAttendanceCorrector(["hr_admin"]), true);
});

test("Attendance Correction: HR can correct anyone", () => {
  assert.equal(
    canCorrectAttendanceForEmployee(
      { employeeId: "emp-hr", roles: ["hr_admin"] },
      target,
      { managedTeamIds: [], leadTeamIds: [] },
    ),
    true,
  );
});

test("Attendance Correction: a manager or lead is limited to their own teams", () => {
  const topology = { managedTeamIds: ["team-1"], leadTeamIds: ["team-2"] };

  assert.equal(
    canCorrectAttendanceForEmployee(
      { employeeId: "emp-mgr", roles: ["manager"] },
      target,
      topology,
    ),
    true,
  );
  assert.equal(
    canCorrectAttendanceForEmployee(
      { employeeId: "emp-lead", roles: ["team_lead"] },
      target,
      { managedTeamIds: [], leadTeamIds: ["team-1"] },
    ),
    true,
  );
  assert.equal(
    canCorrectAttendanceForEmployee(
      { employeeId: "emp-mgr", roles: ["manager"] },
      { teamId: "team-9", skipLevelManagerId: null },
      topology,
    ),
    false,
  );
});

test("Attendance Correction: the skip-level manager can correct their person's attendance", () => {
  assert.equal(
    canCorrectAttendanceForEmployee(
      { employeeId: "emp-skip", roles: ["manager"] },
      target,
      { managedTeamIds: [], leadTeamIds: [] },
    ),
    true,
  );
  assert.equal(
    canCorrectAttendanceForEmployee(
      { employeeId: "emp-other", roles: ["manager"] },
      target,
      { managedTeamIds: [], leadTeamIds: [] },
    ),
    false,
  );
});
