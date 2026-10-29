import test from "node:test";
import assert from "node:assert/strict";

import {
  getAllowedRoutesForRoles,
  getAllowedActionsForRoles,
  executeScopedSearch,
  sanitizePersonForViewer,
  isDestructiveAction,
  type ScopedPerson,
} from "../../src/lib/command-palette";

test("Command Palette: role-scoped navigation routes", () => {
  // Employee role routes
  const employeeRoutes = getAllowedRoutesForRoles(["employee"]);
  const empPaths = employeeRoutes.map((r) => r.path);
  assert.ok(empPaths.includes("/home"));
  assert.ok(empPaths.includes("/mark"));
  assert.ok(empPaths.includes("/requests"));
  assert.ok(empPaths.includes("/my-payslips"));
  assert.ok(!empPaths.includes("/payroll-runs"));
  assert.ok(!empPaths.includes("/onboard"));
  assert.ok(!empPaths.includes("/salary-rules"));

  // Manager role routes (adds management routes, no HR admin payroll routes)
  const managerRoutes = getAllowedRoutesForRoles(["manager"]);
  const mgrPaths = managerRoutes.map((r) => r.path);
  assert.ok(mgrPaths.includes("/approvals"));
  assert.ok(mgrPaths.includes("/employees"));
  assert.ok(mgrPaths.includes("/report"));
  assert.ok(!mgrPaths.includes("/payroll-runs"));

  // HR Admin role routes (all routes accessible)
  const hrRoutes = getAllowedRoutesForRoles(["hr_admin"]);
  const hrPaths = hrRoutes.map((r) => r.path);
  assert.ok(hrPaths.includes("/payroll-runs"));
  assert.ok(hrPaths.includes("/onboard"));
  assert.ok(hrPaths.includes("/codes"));
  assert.ok(hrPaths.includes("/chains"));
  assert.ok(hrPaths.includes("/salary-rules"));
});

test("Command Palette: safe actions are role-guarded and NEVER expose destructive operations", () => {
  // Employee actions
  const empActions = getAllowedActionsForRoles(["employee"]);
  const empActionIds = empActions.map((a) => a.id);
  assert.ok(empActionIds.includes("start-day"));
  assert.ok(empActionIds.includes("apply-leave"));
  assert.ok(!empActionIds.includes("create-payroll-draft"));
  assert.ok(!empActionIds.includes("onboard-employee"));

  // HR Admin actions
  const hrActions = getAllowedActionsForRoles(["hr_admin"]);
  const hrActionIds = hrActions.map((a) => a.id);
  assert.ok(hrActionIds.includes("start-day"));
  assert.ok(hrActionIds.includes("apply-leave"));
  assert.ok(hrActionIds.includes("approve-next"));
  assert.ok(hrActionIds.includes("create-payroll-draft"));
  assert.ok(hrActionIds.includes("onboard-employee"));

  // Rigorous safety check: No action is destructive
  for (const act of hrActions) {
    assert.equal(isDestructiveAction(act.label), false);
    assert.equal(isDestructiveAction(act.description), false);
  }
  for (const act of empActions) {
    assert.equal(isDestructiveAction(act.label), false);
    assert.equal(isDestructiveAction(act.description), false);
  }
});

test("Command Palette: compensation privacy guard hides salary/ctc from non-HR", () => {
  const sensitivePerson: ScopedPerson = {
    id: "emp-999",
    name: "Alex Smith",
    email: "alex@example.com",
    department: "Engineering",
    role: "Senior Engineer",
    salary: 125000,
    ctc: 1500000,
    bank_account_number: "HDFC000123456",
  };

  // For HR viewer: compensation is preserved
  const hrView = sanitizePersonForViewer(sensitivePerson, true);
  assert.equal(hrView.salary, 125000);
  assert.equal(hrView.ctc, 1500000);
  assert.equal(hrView.bank_account_number, "HDFC000123456");

  // For non-HR (employee / manager / team lead): compensation is stripped completely
  const nonHrView = sanitizePersonForViewer(sensitivePerson, false);
  assert.equal(nonHrView.name, "Alex Smith");
  assert.equal(nonHrView.salary, undefined);
  assert.equal(nonHrView.ctc, undefined);
  assert.equal(nonHrView.bank_account_number, undefined);
});

test("Command Palette: scoped search finds people, requests, and HR payroll runs", () => {
  const people: ScopedPerson[] = [
    {
      id: "e1",
      name: "Alice Developer",
      department: "Engineering",
      salary: 90000,
    },
    { id: "e2", name: "Bob Designer", department: "Design", salary: 85000 },
  ];
  const requests = [
    { id: "r1", date: "2026-10-25", code: "CL", status: "pending" },
    { id: "r2", date: "2026-11-01", code: "SL", status: "approved" },
  ];
  const payrollRuns = [
    { id: "pr-1", month: "2026-09", status: "published" },
    { id: "pr-2", month: "2026-10", status: "draft" },
  ];

  // Search by employee (non-HR)
  const empSearch = executeScopedSearch({
    query: "Alice",
    roles: ["employee"],
    people,
    requests,
    payrollRuns,
  });
  assert.equal(empSearch.people.length, 1);
  assert.equal(empSearch.people[0]?.name, "Alice Developer");
  assert.equal(empSearch.people[0]?.salary, undefined); // Sanitized!
  assert.equal(empSearch.payrollRuns.length, 0); // Payroll runs hidden from employee!

  // Search by HR
  const hrSearch = executeScopedSearch({
    query: "2026-10",
    roles: ["hr_admin"],
    people,
    requests,
    payrollRuns,
  });
  assert.equal(hrSearch.requests.length, 1);
  assert.equal(hrSearch.payrollRuns.length, 1);
  assert.equal(hrSearch.payrollRuns[0]?.status, "draft");
});
