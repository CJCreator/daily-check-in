import test from "node:test";
import assert from "node:assert/strict";

function canEditEmployeeAttendance({
  roles,
  myEmployeeId,
  targetEmployee,
  teams,
  managedTeamIds,
}) {
  if (roles.includes("hr_admin")) return true;
  if (!myEmployeeId) return false;
  if (targetEmployee.skip_level_manager_id === myEmployeeId) return true;

  if (roles.includes("team_lead") && targetEmployee.team_id) {
    const team = teams.find((t) => t.id === targetEmployee.team_id);
    if (team && team.lead_employee_id === myEmployeeId) return true;
  }

  if (roles.includes("manager") && targetEmployee.team_id && managedTeamIds) {
    const set = managedTeamIds instanceof Set ? managedTeamIds : new Set(managedTeamIds);
    if (set.has(targetEmployee.team_id)) return true;
  }

  return false;
}

const teams = [
  { id: "team-a", name: "Engineering", lead_employee_id: "lead-1" },
  { id: "team-b", name: "Marketing", lead_employee_id: "lead-2" },
];

test("hr_admin can edit any employee", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["hr_admin"],
    myEmployeeId: "hr-user",
    targetEmployee: { id: "emp-99", team_id: "team-b" },
    teams,
  });
  assert.equal(allowed, true);
});

test("team_lead can edit an employee in their lead team", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["team_lead"],
    myEmployeeId: "lead-1",
    targetEmployee: { id: "emp-10", team_id: "team-a" },
    teams,
  });
  assert.equal(allowed, true);
});

test("team_lead CANNOT edit an employee in another team", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["team_lead"],
    myEmployeeId: "lead-1",
    targetEmployee: { id: "emp-20", team_id: "team-b" },
    teams,
  });
  assert.equal(allowed, false);
});

test("manager can edit an employee in their managed team", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["manager"],
    myEmployeeId: "mgr-1",
    targetEmployee: { id: "emp-10", team_id: "team-a" },
    teams,
    managedTeamIds: ["team-a"],
  });
  assert.equal(allowed, true);
});

test("manager CANNOT edit an employee in an unmanaged team", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["manager"],
    myEmployeeId: "mgr-1",
    targetEmployee: { id: "emp-20", team_id: "team-b" },
    teams,
    managedTeamIds: ["team-a"],
  });
  assert.equal(allowed, false);
});

test("skip-level manager can edit their indirect report", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["manager"],
    myEmployeeId: "skip-boss",
    targetEmployee: { id: "emp-30", team_id: "team-b", skip_level_manager_id: "skip-boss" },
    teams,
    managedTeamIds: [],
  });
  assert.equal(allowed, true);
});

test("regular employee cannot edit anyone", () => {
  const allowed = canEditEmployeeAttendance({
    roles: ["employee"],
    myEmployeeId: "emp-1",
    targetEmployee: { id: "emp-2", team_id: "team-a" },
    teams,
  });
  assert.equal(allowed, false);
});
