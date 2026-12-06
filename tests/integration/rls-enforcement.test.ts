import test from "node:test";
import assert from "node:assert/strict";

import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS, seedDatabase } from "../fixtures/seed";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import { getTodayInIst } from "../../src/lib/timezone";

test("Integration RLS: Negative tests against permission matrix", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  const empClient = db.createClient(AUTH_FIXTURES.employee);
  const tlClient = db.createClient(AUTH_FIXTURES.teamLead);
  const mgrClient = db.createClient(AUTH_FIXTURES.manager);
  const hrClient = db.createClient(AUTH_FIXTURES.hrAdmin);

  // Seed sample attendance for multiple employees
  db.tables.attendance_entries = [
    {
      id: "att-1",
      employee_id: TEST_IDS.employees.employee,
      date: getTodayInIst(),
      code_id: TEST_IDS.codes.noApproval,
      approval_state: "approved",
    },
    {
      id: "att-2",
      employee_id: TEST_IDS.employees.teamLead,
      date: getTodayInIst(),
      code_id: TEST_IDS.codes.noApproval,
      approval_state: "approved",
    },
    {
      id: "att-3",
      employee_id: TEST_IDS.employees.manager,
      date: getTodayInIst(),
      code_id: TEST_IDS.codes.noApproval,
      approval_state: "approved",
    },
  ];

  // Seed sample payroll run
  db.tables.payroll_runs = [
    {
      id: "run-test-1",
      period_start: "2026-08-01",
      period_end: "2026-08-31",
      status: "published",
    },
  ];

  // 1. Employee attempting to read another employee's attendance is rejected / filtered out
  const empReadsAttendance = await empClient
    .from("attendance_entries")
    .select("*");
  const attendanceReadIds = (empReadsAttendance.data ?? []).map(
    (r: { employee_id: string }) => r.employee_id,
  );
  assert.ok(
    attendanceReadIds.includes(TEST_IDS.employees.employee),
    "Employee should see their own attendance",
  );
  assert.ok(
    !attendanceReadIds.includes(TEST_IDS.employees.teamLead),
    "Employee CANNOT read team lead attendance",
  );
  assert.ok(
    !attendanceReadIds.includes(TEST_IDS.employees.manager),
    "Employee CANNOT read manager attendance",
  );

  // 2. Manager attempting to write attendance_codes is rejected by RLS (only HR Admin can write)
  const mgrWriteCode = await mgrClient.from("attendance_codes").insert({
    short_code: "MALICIOUS",
    label: "Manager Unauthorized Code",
  });
  assert.ok(
    mgrWriteCode.error,
    "Manager write to attendance_codes must be rejected by RLS",
  );
  assert.match(mgrWriteCode.error.message, /hr admin/i);

  // HR Admin can write attendance codes
  const hrWriteCode = await hrClient.from("attendance_codes").insert({
    short_code: "HR_VALID",
    label: "HR Valid Code",
  });
  assert.equal(hrWriteCode.error, null);

  // 3. Team Lead attempting to read payroll_runs is rejected by RLS (HR only)
  const tlReadsPayroll = await tlClient.from("payroll_runs").select("*");
  assert.equal(
    tlReadsPayroll.data?.length ?? 0,
    0,
    "Team lead must receive 0 payroll runs due to RLS rejection",
  );

  // HR Admin can read payroll runs
  const hrReadsPayroll = await hrClient.from("payroll_runs").select("*");
  assert.ok(
    (hrReadsPayroll.data?.length ?? 0) > 0,
    "HR Admin must be able to read payroll runs",
  );

  // 4. Regular employee attempting to read salary_rules is rejected by RLS
  const empReadsSalaryRules = await empClient.from("salary_rules").select("*");
  assert.equal(
    empReadsSalaryRules.data?.length ?? 0,
    0,
    "Employee must receive 0 salary rules due to RLS rejection",
  );

  // 5. Team Lead attempting to edit attendance of an employee from another unled/unmanaged team is rejected
  const otherTeamEmpId = "emp-other-team";
  db.tables.employees.push({
    id: otherTeamEmpId,
    team_id: TEST_IDS.teams.coveredByNoManager, // Not Team Alpha!
    name: "Other Employee",
    user_id: "usr-other",
    active: true,
  });

  const tlEditOtherAttendance = await tlClient
    .from("attendance_entries")
    .insert({
      employee_id: otherTeamEmpId,
      date: getTodayInIst(),
      code_id: TEST_IDS.codes.noApproval,
    });
  assert.ok(
    tlEditOtherAttendance.error,
    "Team lead cannot edit attendance of other teams",
  );

  // 6. Employee attempting to edit attendance for past date is rejected by same-day lockout
  const empPastEdit = await empClient.from("attendance_entries").insert({
    employee_id: TEST_IDS.employees.employee,
    date: "2026-01-01", // Past date
    code_id: TEST_IDS.codes.noApproval,
  });
  assert.ok(
    empPastEdit.error,
    "Employee self-marking past date must be rejected by same-day lockout",
  );
});

test("Integration RLS: Direct database functions verification (can_view_employee, can_edit_attendance, can_override)", () => {
  const db = new InMemoryTestDatabase();
  const today = getTodayInIst();

  // Setup seed baseline
  seedDatabase(db);

  const empUserId = AUTH_FIXTURES.employee.userId;
  const tlUserId = AUTH_FIXTURES.teamLead.userId;
  const mgrUserId = AUTH_FIXTURES.manager.userId;
  const skipUserId = AUTH_FIXTURES.skipLevelManager.userId;
  const hrUserId = AUTH_FIXTURES.hrAdmin.userId;

  const targetEmpId = TEST_IDS.employees.employee; // In Team Alpha, led by TL, has skip-level skipUserId

  // --- can_view_employee tests ---
  // Self: true
  assert.equal(db.canViewEmployee(targetEmpId, empUserId), true);
  // Team Lead of Team Alpha: true
  assert.equal(db.canViewEmployee(targetEmpId, tlUserId), true);
  // Unrelated Manager (manager of Team Gamma): false
  assert.equal(db.canViewEmployee(targetEmpId, mgrUserId), false);
  // Assigned Skip-Level Manager: true
  assert.equal(db.canViewEmployee(targetEmpId, skipUserId), true);
  // HR Admin: true
  assert.equal(db.canViewEmployee(targetEmpId, hrUserId), true);

  // --- can_override tests ---
  // Skip-level manager of target: true
  assert.equal(db.canOverride(targetEmpId, skipUserId), true);
  // Other manager: false
  assert.equal(db.canOverride(targetEmpId, mgrUserId), false);
  // Team Lead: false
  assert.equal(db.canOverride(targetEmpId, tlUserId), false);

  // --- can_edit_attendance tests ---
  // Employee marking today: true
  assert.equal(
    db.canEditAttendance(targetEmpId, today, empUserId, today),
    true,
  );
  // Employee marking past date: false (same-day lockout)
  assert.equal(
    db.canEditAttendance(targetEmpId, "2026-05-10", empUserId, today),
    false,
  );
  // Team Lead marking direct report for past date prior to payroll freeze: true (Req 4.3)
  assert.equal(
    db.canEditAttendance(targetEmpId, "2026-05-10", tlUserId, today),
    true,
  );
  // HR Admin marking past date prior to payroll freeze: true
  assert.equal(
    db.canEditAttendance(targetEmpId, "2026-05-10", hrUserId, today),
    true,
  );

  // When a finalized/published payroll run locks the period:
  db.tables.payroll_runs.push({
    id: "run-locked",
    team_id: TEST_IDS.teams.withLead,
    period_start: "2026-05-01",
    period_end: "2026-05-31",
    status: "finalized",
  });
  // Edits inside the locked period must now be rejected for ALL roles!
  assert.equal(
    db.canEditAttendance(targetEmpId, "2026-05-10", tlUserId, today),
    false,
  );
  assert.equal(
    db.canEditAttendance(targetEmpId, "2026-05-10", hrUserId, today),
    false,
  );

  // --- Post-Exit and Settled Alumni lockout tests (R4) ---
  const exitingEmpId = "emp-exiting";
  db.tables.employees.push({
    id: exitingEmpId,
    name: "Exiting Employee",
    user_id: "user-exiting",
    team_id: TEST_IDS.teams.withLead,
    join_date: "2024-01-01",
    last_working_day: "2026-06-15",
    exit_date: "2026-06-15",
    offboarding_status: "notice_period",
    active: true,
  });

  // Allowed on or before LWD:
  assert.equal(
    db.canEditAttendance(exitingEmpId, "2026-06-15", hrUserId, today),
    true,
  );
  // Refused strictly after LWD:
  assert.equal(
    db.canEditAttendance(exitingEmpId, "2026-06-16", hrUserId, today),
    false,
  );
  assert.equal(
    db.canEditAttendance(
      exitingEmpId,
      "2026-06-16",
      "user-exiting",
      "2026-06-16",
    ),
    false,
  );

  // When transitioned to settled_and_archived: refused for all dates and all roles!
  const settledEmp = db.tables.employees.find((e) => e.id === exitingEmpId);
  settledEmp.offboarding_status = "settled_and_archived";
  settledEmp.active = false;
  assert.equal(
    db.canEditAttendance(exitingEmpId, "2026-06-15", hrUserId, today),
    false,
  );
  assert.equal(
    db.canEditAttendance(exitingEmpId, "2026-06-15", "user-exiting", today),
    false,
  );
});

test("Integration RLS: Sensitive PII column grants masking (base_salary, PAN, UAN, ESI)", async () => {
  const db = new InMemoryTestDatabase();
  await seedDatabase(db);

  const empClient = db.createClient(AUTH_FIXTURES.employee);
  const tlClient = db.createClient(AUTH_FIXTURES.teamLead);
  const hrClient = db.createClient(AUTH_FIXTURES.hrAdmin);

  // 1. Team lead viewing direct report employee record
  const tlView = await tlClient
    .from("employees")
    .select("*")
    .eq("id", TEST_IDS.employees.employee)
    .single();
  assert.equal(tlView.error, null);
  assert.equal(tlView.data.name, "Aarav Sharma");
  // Sensitive columns MUST be masked/stripped for non-HR non-owner!
  assert.equal(
    tlView.data.base_salary,
    undefined,
    "Team Lead cannot read base_salary",
  );
  assert.equal(tlView.data.pan, undefined, "Team Lead cannot read PAN");
  assert.equal(tlView.data.uan, undefined, "Team Lead cannot read UAN");
  assert.equal(
    tlView.data.esi_number,
    undefined,
    "Team Lead cannot read ESI number",
  );

  // 2. Employee viewing their own record CAN read their own data
  const empSelf = await empClient
    .from("employees")
    .select("*")
    .eq("id", TEST_IDS.employees.employee)
    .single();
  assert.equal(empSelf.error, null);
  assert.equal(empSelf.data.base_salary, 20000);
  assert.equal(empSelf.data.pan, "ABCDE1234F");

  // 3. HR Admin viewing employee record CAN read full PII
  const hrView = await hrClient
    .from("employees")
    .select("*")
    .eq("id", TEST_IDS.employees.employee)
    .single();
  assert.equal(hrView.error, null);
  assert.equal(hrView.data.base_salary, 20000);
  assert.equal(hrView.data.pan, "ABCDE1234F");
  assert.equal(hrView.data.uan, "100904561234");
  assert.equal(hrView.data.esi_number, "3100123456789");
});
