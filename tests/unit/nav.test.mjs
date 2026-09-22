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
    const set =
      managedTeamIds instanceof Set ? managedTeamIds : new Set(managedTeamIds);
    if (set.has(targetEmployee.team_id)) return true;
  }

  return false;
}

// Mirror of the `can_manage_team` database policy (drizzle/migrations/0007).
// Duplicated rather than imported because `test:node` runs `node --test` against
// this .mjs file, which cannot import the TypeScript source.
function canManageTeam({ roles, teamId, managedTeamIds }) {
  if (roles.includes("hr_admin")) return true;
  if (!teamId || !managedTeamIds) return false;
  const set =
    managedTeamIds instanceof Set ? managedTeamIds : new Set(managedTeamIds);
  return set.has(teamId);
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
    targetEmployee: {
      id: "emp-30",
      team_id: "team-b",
      skip_level_manager_id: "skip-boss",
    },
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

test("hr_admin can assign any team, including clearing it", () => {
  for (const teamId of ["team-a", "team-b", null]) {
    assert.equal(
      canManageTeam({ roles: ["hr_admin"], teamId, managedTeamIds: [] }),
      true,
      `hr_admin should manage ${teamId}`,
    );
  }
});

test("manager can assign a team they manage", () => {
  assert.equal(
    canManageTeam({
      roles: ["manager"],
      teamId: "team-a",
      managedTeamIds: ["team-a"],
    }),
    true,
  );
});

test("manager CANNOT assign a team they do not manage", () => {
  assert.equal(
    canManageTeam({
      roles: ["manager"],
      teamId: "team-b",
      managedTeamIds: ["team-a"],
    }),
    false,
  );
});

test("manager CANNOT clear a team (can_manage_team(NULL) is false)", () => {
  assert.equal(
    canManageTeam({
      roles: ["manager"],
      teamId: null,
      managedTeamIds: ["team-a"],
    }),
    false,
  );
});

test("team_lead cannot assign teams when not linked to any team", () => {
  assert.equal(
    canManageTeam({
      roles: ["team_lead"],
      teamId: "team-a",
      managedTeamIds: [],
    }),
    false,
  );
});

test("the managed-team clause follows manager_teams membership, not the role", () => {
  // can_manage_team() never inspects user_roles: it trusts the manager_teams link.
  // Mirroring that keeps the UI exactly as permissive as the database, so an
  // employee linked to a team via manager_teams is not silently locked out.
  assert.equal(
    canManageTeam({
      roles: ["team_lead"],
      teamId: "team-a",
      managedTeamIds: ["team-a"],
    }),
    true,
  );
});

test("employee cannot assign teams", () => {
  assert.equal(canManageTeam({ roles: ["employee"], teamId: "team-a" }), false);
});

test("manager with no managed teams cannot assign anyone", () => {
  assert.equal(
    canManageTeam({ roles: ["manager"], teamId: "team-a", managedTeamIds: [] }),
    false,
  );
});

test("canManageTeam accepts a Set as well as an array", () => {
  assert.equal(
    canManageTeam({
      roles: ["manager"],
      teamId: "team-a",
      managedTeamIds: new Set(["team-a"]),
    }),
    true,
  );
});

test("multi-role manager who is also hr_admin manages every team", () => {
  assert.equal(
    canManageTeam({
      roles: ["manager", "hr_admin"],
      teamId: "team-b",
      managedTeamIds: [],
    }),
    true,
  );
});
