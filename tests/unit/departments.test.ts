import test from "node:test";
import assert from "node:assert/strict";

import {
  getDepartmentForEmployee,
  buildDailyHoursDashboard,
  DEPARTMENT_METADATA,
} from "../../src/lib/departments";
import type { Employee, Team } from "../../src/lib/data";
import {
  DEFAULT_SHIFT,
  type WorkBreak,
  type WorkSession,
} from "../../src/lib/worktime";

test("Departments: getDepartmentForEmployee correctly maps teams and roles", () => {
  const feTeam: Team = {
    id: "team-fe",
    name: "Frontend Platform",
    lead_employee_id: "emp-lead",
  };
  const beTeam: Team = {
    id: "team-be",
    name: "Backend Infrastructure",
    lead_employee_id: null,
  };
  const qaTeam: Team = {
    id: "team-qa",
    name: "DevOps & QA",
    lead_employee_id: null,
  };
  const pdTeam: Team = {
    id: "team-pd",
    name: "Product & Design",
    lead_employee_id: null,
  };

  const devEmp: Employee = {
    id: "e1",
    name: "John Doe",
    email: "john@example.com",
    user_id: "u1",
    team_id: feTeam.id,
    join_date: "2023-01-01",
    active: true,
    status: "active",
    phone_number: null,
    employee_code: "KRO-001",
    reporting_manager_id: null,
    skip_level_manager_id: null,
    hr_contact_id: null,
  };

  assert.equal(getDepartmentForEmployee(devEmp, feTeam), "Engineering");
  assert.equal(getDepartmentForEmployee(devEmp, beTeam), "Engineering");
  assert.equal(getDepartmentForEmployee(devEmp, qaTeam), "Engineering");
  assert.equal(getDepartmentForEmployee(devEmp, pdTeam), "Product & Design");

  // Unassigned HR director
  const hrEmp: Employee = {
    ...devEmp,
    id: "e-hr",
    name: "Kavita Rao",
    email: "kavita.rao@kirotech.in",
    team_id: null,
  };
  assert.equal(getDepartmentForEmployee(hrEmp, null), "Human Resources");

  // Unassigned VP
  const vpEmp: Employee = {
    ...devEmp,
    id: "e-vp",
    name: "Vikramaditya Singhania",
    email: "vikram.singhania@kirotech.in",
    team_id: null,
  };
  assert.equal(getDepartmentForEmployee(vpEmp, null), "Executive & Leadership");
});

test("Departments: buildDailyHoursDashboard groups by department & team and calculates separate breaks & lunch", () => {
  const feTeam: Team = {
    id: "t1",
    name: "Frontend Platform",
    lead_employee_id: "e1",
  };
  const pdTeam: Team = {
    id: "t2",
    name: "Product & Design",
    lead_employee_id: "e3",
  };

  const e1: Employee = {
    id: "e1",
    name: "Alice Frontend",
    email: "alice@kirotech.in",
    user_id: "u1",
    team_id: feTeam.id,
    join_date: "2023-01-01",
    active: true,
    status: "active",
    phone_number: null,
    employee_code: "FE-01",
    reporting_manager_id: null,
    skip_level_manager_id: null,
    hr_contact_id: null,
  };

  const e2: Employee = {
    id: "e2",
    name: "Bob Frontend",
    email: "bob@kirotech.in",
    user_id: "u2",
    team_id: feTeam.id,
    join_date: "2023-01-01",
    active: true,
    status: "active",
    phone_number: null,
    employee_code: "FE-02",
    reporting_manager_id: null,
    skip_level_manager_id: null,
    hr_contact_id: null,
  };

  const e3: Employee = {
    id: "e3",
    name: "Carol Design",
    email: "carol@kirotech.in",
    user_id: "u3",
    team_id: pdTeam.id,
    join_date: "2023-01-01",
    active: true,
    status: "active",
    phone_number: null,
    employee_code: "PD-01",
    reporting_manager_id: null,
    skip_level_manager_id: null,
    hr_contact_id: null,
  };

  const date = "2026-09-17";

  // e1: checked in 09:30, check out 18:30, took 20m break and 45m lunch
  const s1: WorkSession = {
    id: "s1",
    employee_id: "e1",
    date,
    check_in_at: `${date}T09:30:00+05:30`,
    check_out_at: `${date}T18:30:00+05:30`,
    auto_checked_out: false,
    worked_minutes: 475, // 9h gross (540m) - 65m breaks = 475m net
    break_minutes: 65,
    note: null,
  };

  const b1_break: WorkBreak = {
    id: "b1",
    session_id: "s1",
    employee_id: "e1",
    kind: "break",
    started_at: `${date}T11:00:00+05:30`,
    ended_at: `${date}T11:20:00+05:30`,
    minutes: 20,
    note: "Coffee",
  };

  const b1_lunch: WorkBreak = {
    id: "b2",
    session_id: "s1",
    employee_id: "e1",
    kind: "lunch",
    started_at: `${date}T13:00:00+05:30`,
    ended_at: `${date}T13:45:00+05:30`,
    minutes: 45,
    note: "Lunch",
  };

  // e2: currently on lunch (checked in 10:00, no checkout, ongoing lunch break)
  const s2: WorkSession = {
    id: "s2",
    employee_id: "e2",
    date,
    check_in_at: `${date}T10:00:00+05:30`,
    check_out_at: null,
    auto_checked_out: false,
    worked_minutes: null,
    break_minutes: 0,
    note: null,
  };

  const b2_ongoingLunch: WorkBreak = {
    id: "b3",
    session_id: "s2",
    employee_id: "e2",
    kind: "lunch",
    started_at: `${date}T13:00:00+05:30`,
    ended_at: null, // ongoing
    minutes: null,
    note: null,
  };

  // e3: not checked in

  const dashboard = buildDailyHoursDashboard({
    date,
    employees: [e1, e2, e3],
    teams: [feTeam, pdTeam],
    sessions: [s1, s2],
    breaks: [b1_break, b1_lunch, b2_ongoingLunch],
    settings: DEFAULT_SHIFT,
    now: new Date(`${date}T13:30:00+05:30`), // 30 mins into lunch
  });

  assert.equal(dashboard.totalEmployees, 3);
  assert.equal(dashboard.checkedInCount, 2);
  assert.equal(dashboard.notCheckedInCount, 1);

  // Departments
  assert.equal(dashboard.departments.length, 2);
  const engDept = dashboard.departments.find(
    (d) => d.department === "Engineering",
  );
  const prodDept = dashboard.departments.find(
    (d) => d.department === "Product & Design",
  );

  assert.ok(engDept, "Engineering department should be present");
  assert.ok(prodDept, "Product & Design department should be present");

  assert.equal(engDept.totalEmployees, 2);
  assert.equal(engDept.checkedInCount, 2);
  assert.equal(engDept.teams.length, 1);

  const feTeamRollup = engDept.teams[0];
  assert.equal(feTeamRollup.teamName, "Frontend Platform");
  assert.equal(feTeamRollup.employees.length, 2);

  // Check e1 details
  const e1Record = feTeamRollup.employees.find((r) => r.employee.id === "e1");
  assert.ok(e1Record);
  assert.equal(e1Record.liveStatus, "checked_out");
  assert.equal(e1Record.breakMinutes, 20);
  assert.equal(e1Record.lunchMinutes, 45);
  assert.equal(e1Record.totalBreakMinutes, 65);
  assert.equal(e1Record.workedMinutes, 475);

  // Check e2 details (ongoing lunch)
  const e2Record = feTeamRollup.employees.find((r) => r.employee.id === "e2");
  assert.ok(e2Record);
  assert.equal(e2Record.liveStatus, "on_lunch");
  assert.equal(e2Record.lunchMinutes, 30); // 13:00 to 13:30 now
  assert.equal(e2Record.breakMinutes, 0);

  // Check e3 details (not checked in)
  const e3Record = prodDept.teams[0].employees.find(
    (r) => r.employee.id === "e3",
  );
  assert.ok(e3Record);
  assert.equal(e3Record.liveStatus, "not_checked_in");
  assert.equal(e3Record.workedMinutes, 0);
  assert.equal(e3Record.breakMinutes, 0);
  assert.equal(e3Record.lunchMinutes, 0);
});

test("Approvals: batchDecideLeaveRequests validator supports both approve and reject", async () => {
  const { batchDecideLeaveRequests } =
    await import("../../src/lib/approvals.functions");

  // Test validator through the server function's validator function
  // @ts-expect-error server function internal validator property
  const validator = (batchDecideLeaveRequests as any).__validator;
  if (typeof validator === "function") {
    // Valid approve
    const approved = validator({
      requestIds: ["req-1", "req-2"],
      action: "approve",
      comment: "All good",
    });
    assert.deepEqual(approved.requestIds, ["req-1", "req-2"]);
    assert.equal(approved.action, "approve");
    assert.equal(approved.comment, "All good");

    // Valid reject
    const rejected = validator({
      requestIds: ["req-1", "req-2"],
      action: "reject",
      comment: "Blackout period",
    });
    assert.deepEqual(rejected.requestIds, ["req-1", "req-2"]);
    assert.equal(rejected.action, "reject");
    assert.equal(rejected.comment, "Blackout period");

    // Invalid action
    assert.throws(
      () => validator({ requestIds: ["req-1"], action: "invalid_action" }),
      /Action must be either 'approve' or 'reject'/i,
    );

    // Empty requests
    assert.throws(
      () => validator({ requestIds: [], action: "approve" }),
      /No requests selected/i,
    );
  }
});
