/**
 * Seed Script producing the known baseline test state (Specification 1).
 * Supports every configuration variant, every role, attendance code variants,
 * approval chain variants, statutory variations, holidays, and offboarding states.
 */

import { InMemoryTestDatabase } from "./test-db";

export const TEST_IDS = {
  teams: {
    withLead: "team-with-lead-alpha",
    withoutLead: "team-without-lead-beta",
    coveredByManager: "team-managed-gamma",
    coveredByNoManager: "team-unmanaged-delta",
  },
  users: {
    employee: "usr-emp-001",
    teamLead: "usr-tl-002",
    manager: "usr-mgr-003",
    skipLevelManager: "usr-skip-004",
    hrAdmin: "usr-hr-005",
    dualRole: "usr-dual-006",
    exitNotice: "usr-exit-007",
    exitClearance: "usr-exit-008",
    exitDrafted: "usr-exit-009",
    exitArchived: "usr-exit-010",
  },
  employees: {
    employee: "emp-regular-001",
    teamLead: "emp-lead-002",
    manager: "emp-mgr-003",
    skipLevelManager: "emp-skip-004",
    hrAdmin: "emp-hr-005",
    dualRole: "emp-dual-006",
    exitNotice: "emp-exit-notice-007",
    exitClearance: "emp-exit-clearance-008",
    exitDrafted: "emp-exit-drafted-009",
    exitArchived: "emp-exit-archived-010",
  },
  codes: {
    requiresApproval: "code-cl-approval",
    noApproval: "code-present-direct",
    archived: "code-archived-legacy",
    wfh: "code-wfh",
    weekOff: "code-weekoff",
    paidHoliday: "code-paidholiday",
    late: "code-late",
    inc: "code-inc",
  },
  chains: {
    orgDefault: "chain-org-default",
    teamOverride: "chain-team-override",
    endingInTeamLead: "chain-end-tl",
    endingInManager: "chain-end-mgr",
    endingInHrAdmin: "chain-end-hr",
    unassignedNoApprover: "chain-unassigned-orphan",
  },
  rules: {
    orgDefault: "rule-org-default",
    teamOverride: "rule-team-override",
  },
  holidays: {
    mandatory: "hol-republic-day",
    optional: "hol-floating-festival",
  },
};

export async function seedDatabase(
  db:
    | InMemoryTestDatabase
    | ReturnType<InMemoryTestDatabase["createSupabaseClient"]>,
) {
  // 1. Teams
  const teams = [
    {
      id: TEST_IDS.teams.withLead,
      name: "Engineering Alpha (With Lead)",
      lead_employee_id: TEST_IDS.employees.teamLead,
    },
    {
      id: TEST_IDS.teams.withoutLead,
      name: "Research Beta (No Lead)",
      lead_employee_id: null,
    },
    {
      id: TEST_IDS.teams.coveredByManager,
      name: "Operations Gamma (Manager Covered)",
      lead_employee_id: null,
    },
    {
      id: TEST_IDS.teams.coveredByNoManager,
      name: "Advisory Delta (No Manager)",
      lead_employee_id: null,
    },
  ];

  // 2. Employees covering every role, statutory variance, and offboarding state
  const employees = [
    {
      id: TEST_IDS.employees.employee,
      user_id: TEST_IDS.users.employee,
      name: "Aarav Sharma",
      email: "aarav.employee@company.test",
      employee_code: "EMP001",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2024-01-15",
      active: true,
      status: "active",
      offboarding_status: "active",
      base_salary: 20000,
      is_pf_eligible: true,
      pf_capped: true,
      is_esi_eligible: true, // Gross <= 21k
      monthly_tds: 0,
      skip_level_manager_id: TEST_IDS.employees.skipLevelManager, // Has skip-level
      pan: "ABCDE1234F",
      uan: "100904561234",
      esi_number: "3100123456789",
    },
    {
      id: TEST_IDS.employees.teamLead,
      user_id: TEST_IDS.users.teamLead,
      name: "Priya Patel",
      email: "priya.lead@company.test",
      employee_code: "TL002",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2022-03-01",
      active: true,
      status: "active",
      offboarding_status: "active",
      base_salary: 60000,
      is_pf_eligible: true,
      pf_capped: false, // Uncapped PF
      is_esi_eligible: false, // Gross > 21k
      monthly_tds: 2500,
      skip_level_manager_id: null, // Without skip-level
      pan: "FGHIJ5678K",
      uan: "100904561235",
      esi_number: null,
    },
    {
      id: TEST_IDS.employees.manager,
      user_id: TEST_IDS.users.manager,
      name: "Rajesh Iyer",
      email: "rajesh.manager@company.test",
      employee_code: "MGR003",
      team_id: TEST_IDS.teams.coveredByManager,
      join_date: "2020-06-15",
      active: true,
      status: "active",
      offboarding_status: "active",
      base_salary: 120000,
      is_pf_eligible: false, // Ineligible for PF
      pf_capped: false,
      is_esi_eligible: false,
      monthly_tds: 12000,
      skip_level_manager_id: null,
      pan: "KLMNO9012P",
      uan: null,
      esi_number: null,
    },
    {
      id: TEST_IDS.employees.skipLevelManager,
      user_id: TEST_IDS.users.skipLevelManager,
      name: "Sunita Verma",
      email: "sunita.skip@company.test",
      employee_code: "DIR004",
      team_id: TEST_IDS.teams.coveredByManager,
      join_date: "2018-01-10",
      active: true,
      status: "active",
      offboarding_status: "active",
      base_salary: 180000,
      is_pf_eligible: true,
      pf_capped: true,
      is_esi_eligible: false,
      monthly_tds: 22000,
      skip_level_manager_id: null,
      pan: "PQRST3456U",
      uan: "100904561237",
      esi_number: null,
    },
    {
      id: TEST_IDS.employees.hrAdmin,
      user_id: TEST_IDS.users.hrAdmin,
      name: "Kiran Deshmukh",
      email: "kiran.hr@company.test",
      employee_code: "HR005",
      team_id: null,
      join_date: "2019-04-01",
      active: true,
      status: "active",
      offboarding_status: "active",
      base_salary: 90000,
      is_pf_eligible: true,
      pf_capped: true,
      is_esi_eligible: false,
      monthly_tds: 7500,
      skip_level_manager_id: null,
      pan: "UVWXY7890Z",
      uan: "100904561238",
      esi_number: null,
    },
    {
      // Dual Role: Manager of Team Gamma who is also Team Lead of Team Alpha
      id: TEST_IDS.employees.dualRole,
      user_id: TEST_IDS.users.dualRole,
      name: "Vikram Malhotra",
      email: "vikram.dual@company.test",
      employee_code: "DUAL006",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2021-08-01",
      active: true,
      status: "active",
      offboarding_status: "active",
      base_salary: 110000,
      is_pf_eligible: true,
      pf_capped: true,
      is_esi_eligible: false,
      monthly_tds: 10000,
      skip_level_manager_id: null,
      pan: "ABCDE9999K",
      uan: "100904561239",
      esi_number: null,
    },
    // Offboarding status variants
    {
      id: TEST_IDS.employees.exitNotice,
      user_id: TEST_IDS.users.exitNotice,
      name: "Ananya Sen (Notice)",
      email: "ananya.notice@company.test",
      employee_code: "OFF007",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2023-01-01",
      active: true,
      status: "active",
      offboarding_status: "notice_period",
      resignation_date: "2026-08-15",
      last_working_day: "2026-10-15",
      notice_period_days: 60,
      base_salary: 40000,
    },
    {
      id: TEST_IDS.employees.exitClearance,
      user_id: TEST_IDS.users.exitClearance,
      name: "Rohan Gupta (Clearance)",
      email: "rohan.clearance@company.test",
      employee_code: "OFF008",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2022-05-15",
      active: true,
      status: "active",
      offboarding_status: "clearance_pending",
      resignation_date: "2026-07-01",
      last_working_day: "2026-08-31",
      notice_period_days: 60,
      base_salary: 50000,
    },
    {
      id: TEST_IDS.employees.exitDrafted,
      user_id: TEST_IDS.users.exitDrafted,
      name: "Meera Nair (Drafted)",
      email: "meera.drafted@company.test",
      employee_code: "OFF009",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2021-02-01",
      active: true,
      status: "active",
      offboarding_status: "settlement_drafted",
      resignation_date: "2026-06-01",
      last_working_day: "2026-07-31",
      notice_period_days: 60,
      base_salary: 70000,
    },
    {
      id: TEST_IDS.employees.exitArchived,
      user_id: TEST_IDS.users.exitArchived,
      name: "Devendra Kulkarni (Archived)",
      email: "devendra.archived@company.test",
      employee_code: "OFF010",
      team_id: TEST_IDS.teams.withLead,
      join_date: "2019-01-01",
      exit_date: "2026-05-31",
      active: false,
      status: "inactive",
      offboarding_status: "settled_and_archived",
      resignation_date: "2026-03-31",
      last_working_day: "2026-05-31",
      notice_period_days: 60,
      base_salary: 85000,
    },
  ];

  // 3. User Roles
  const userRoles = [
    { id: "ur-1", user_id: TEST_IDS.users.employee, role: "employee" },
    { id: "ur-2", user_id: TEST_IDS.users.teamLead, role: "team_lead" },
    { id: "ur-3", user_id: TEST_IDS.users.manager, role: "manager" },
    { id: "ur-4", user_id: TEST_IDS.users.skipLevelManager, role: "manager" },
    { id: "ur-5", user_id: TEST_IDS.users.hrAdmin, role: "hr_admin" },
    // Dual role holding manager and team_lead roles
    { id: "ur-6a", user_id: TEST_IDS.users.dualRole, role: "manager" },
    { id: "ur-6b", user_id: TEST_IDS.users.dualRole, role: "team_lead" },
    { id: "ur-7", user_id: TEST_IDS.users.exitNotice, role: "employee" },
    { id: "ur-8", user_id: TEST_IDS.users.exitClearance, role: "employee" },
    { id: "ur-9", user_id: TEST_IDS.users.exitDrafted, role: "employee" },
    { id: "ur-10", user_id: TEST_IDS.users.exitArchived, role: "employee" },
  ];

  // 4. Manager to Teams coverage
  const managerTeams = [
    {
      id: "mt-1",
      manager_employee_id: TEST_IDS.employees.manager,
      team_id: TEST_IDS.teams.coveredByManager,
    },
    {
      id: "mt-2",
      manager_employee_id: TEST_IDS.employees.dualRole,
      team_id: TEST_IDS.teams.coveredByManager,
    },
  ];

  // 5. Attendance Codes
  const attendanceCodes = [
    {
      id: TEST_IDS.codes.requiresApproval,
      short_code: "CL",
      label: "Casual Leave",
      color: "#f59e0b",
      requires_approval: true,
      archived: false,
      payroll_treatment: "casual_leave",
    },
    {
      id: TEST_IDS.codes.noApproval,
      short_code: "P",
      label: "Present",
      color: "#10b981",
      requires_approval: false,
      archived: false,
      payroll_treatment: "present",
    },
    {
      id: TEST_IDS.codes.archived,
      short_code: "ARCH_OLD",
      label: "Archived Special Leave",
      color: "#94a3b8",
      requires_approval: true,
      archived: true,
      payroll_treatment: "other",
    },
    {
      id: TEST_IDS.codes.wfh,
      short_code: "WFH",
      label: "Work From Home",
      color: "#3b82f6",
      requires_approval: false,
      archived: false,
      payroll_treatment: "on_duty",
    },
    {
      id: TEST_IDS.codes.weekOff,
      short_code: "WO",
      label: "Week Off",
      color: "#6b7280",
      requires_approval: false,
      archived: false,
      payroll_treatment: "week_off",
    },
    {
      id: TEST_IDS.codes.paidHoliday,
      short_code: "PH",
      label: "Paid Holiday",
      color: "#8b5cf6",
      requires_approval: false,
      archived: false,
      payroll_treatment: "paid_holiday",
    },
    {
      id: TEST_IDS.codes.late,
      short_code: "LA",
      label: "Late Arrival",
      color: "#ec4899",
      requires_approval: false,
      archived: false,
      payroll_treatment: "late",
    },
    {
      id: TEST_IDS.codes.inc,
      short_code: "INC",
      label: "Incomplete Punch",
      color: "#ea580c",
      requires_approval: false,
      archived: false,
      payroll_treatment: "paid_working",
      day_weight: 0.5,
    },
  ];

  // 6. Approval Chains & Stages
  const approvalChains = [
    // Org-default for Casual Leave (ends in manager)
    {
      id: TEST_IDS.chains.orgDefault,
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: null,
    },
    // Team override for Alpha team (ends in hr_admin)
    {
      id: TEST_IDS.chains.teamOverride,
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: TEST_IDS.teams.withLead,
    },
    // Chain ending in team_lead
    {
      id: TEST_IDS.chains.endingInTeamLead,
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: TEST_IDS.teams.withoutLead,
    },
    // Chain ending in manager
    {
      id: TEST_IDS.chains.endingInManager,
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: TEST_IDS.teams.coveredByManager,
    },
    // Chain with unassigned / no active approver at any stage (for Team Delta)
    {
      id: TEST_IDS.chains.unassignedNoApprover,
      code_id: TEST_IDS.codes.requiresApproval,
      team_id: TEST_IDS.teams.coveredByNoManager,
    },
  ];

  const approvalChainStages = [
    // Org default stages: 1: team_lead -> 2: manager
    {
      id: "stage-org-1",
      chain_id: TEST_IDS.chains.orgDefault,
      stage_order: 1,
      approver_role: "team_lead",
      timeout_days: 2,
    },
    {
      id: "stage-org-2",
      chain_id: TEST_IDS.chains.orgDefault,
      stage_order: 2,
      approver_role: "manager",
      timeout_days: null,
    },

    // Team Alpha override stages: 1: team_lead -> 2: hr_admin
    {
      id: "stage-team-1",
      chain_id: TEST_IDS.chains.teamOverride,
      stage_order: 1,
      approver_role: "team_lead",
      timeout_days: 1,
    },
    {
      id: "stage-team-2",
      chain_id: TEST_IDS.chains.teamOverride,
      stage_order: 2,
      approver_role: "hr_admin",
      timeout_days: null,
    },

    // Chain ending in team_lead
    {
      id: "stage-tl-1",
      chain_id: TEST_IDS.chains.endingInTeamLead,
      stage_order: 1,
      approver_role: "team_lead",
      timeout_days: 2,
    },

    // Chain ending in manager
    {
      id: "stage-mgr-1",
      chain_id: TEST_IDS.chains.endingInManager,
      stage_order: 1,
      approver_role: "manager",
      timeout_days: null,
    },

    // Orphaned stage (Team Delta has no lead and no manager assigned!)
    {
      id: "stage-orphan-1",
      chain_id: TEST_IDS.chains.unassignedNoApprover,
      stage_order: 1,
      approver_role: "team_lead",
      timeout_days: 1,
    },
    {
      id: "stage-orphan-2",
      chain_id: TEST_IDS.chains.unassignedNoApprover,
      stage_order: 2,
      approver_role: "manager",
      timeout_days: null,
    },
  ];

  // 7. Salary Rules (Org default + Team override)
  const salaryRules = [
    {
      id: TEST_IDS.rules.orgDefault,
      team_id: null,
      standard_days_per_period: 30,
      cl_monthly_allowance: 1,
      late_arrivals_per_lop: 4,
      basic_percentage: 50,
      pt_amount: 200,
      pt_threshold_gross: 15000,
      max_cl_carry_forward: 3,
      pf_rate_percentage: 12.0,
      pf_wage_ceiling: 15000,
      esi_rate_percentage: 0.75,
      esi_wage_ceiling: 21000,
      week_off_pattern: "five_day",
      custom_week_off_days: [0, 6],
    },
    {
      id: TEST_IDS.rules.teamOverride,
      team_id: TEST_IDS.teams.withLead,
      standard_days_per_period: 30,
      cl_monthly_allowance: 2, // Team override: 2 CL allowance
      late_arrivals_per_lop: 3,
      basic_percentage: 50,
      pt_amount: 200,
      pt_threshold_gross: 15000,
      max_cl_carry_forward: 5,
      pf_rate_percentage: 10.0,
      pf_wage_ceiling: 20000,
      esi_rate_percentage: 0.75,
      esi_wage_ceiling: 25000,
      week_off_pattern: "five_day",
    },
  ];

  // 8. Company Holidays (Mandatory and Optional)
  const companyHolidays = [
    {
      id: TEST_IDS.holidays.mandatory,
      name: "Republic Day",
      date: "2026-01-26",
      is_optional: false,
    },
    {
      id: TEST_IDS.holidays.optional,
      name: "Floating Cultural Festival",
      date: "2026-10-20",
      is_optional: true,
    },
  ];

  // 9. Initial Leave Balances for 2026
  const leaveBalances = [
    {
      id: "lb-emp-1",
      employee_id: TEST_IDS.employees.employee,
      year: 2026,
      carried_forward_days: 2,
      accrued_days: 9,
      used_days: 3,
    },
    {
      id: "lb-emp-2",
      employee_id: TEST_IDS.employees.teamLead,
      year: 2026,
      carried_forward_days: 3,
      accrued_days: 9,
      used_days: 1,
    },
  ];

  // 10. Company profile
  const companyProfile = [
    {
      id: 1,
      legal_name: "Daily Check-In Technologies Private Limited",
      cin: "U72900KA2026PTC123456",
      gstin: "29AAAAA0000A1Z5",
      pan: "AAAAA0000A",
      address_line1: "123 Tech Park, Inner Ring Road",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560071",
      payslip_title: "PAYSLIP",
      signatory_name: "Kiran Deshmukh",
      signatory_designation: "Head of People Operations",
    },
  ];

  // Insert all into the database instance
  if (db instanceof InMemoryTestDatabase) {
    db.tables.teams = teams;
    db.tables.employees = employees;
    db.tables.user_roles = userRoles;
    db.tables.manager_teams = managerTeams;
    db.tables.attendance_codes = attendanceCodes;
    db.tables.approval_chains = approvalChains;
    db.tables.approval_chain_stages = approvalChainStages;
    db.tables.salary_rules = salaryRules;
    db.tables.company_holidays = companyHolidays;
    db.tables.leave_balances = leaveBalances;
    db.tables.company_profile = companyProfile;
  } else {
    // Real Supabase client insertion if provided
    await db.from("company_profile").upsert(companyProfile);
    await db.from("teams").upsert(teams);
    await db.from("employees").upsert(employees);
    await db.from("user_roles").upsert(userRoles);
    await db.from("manager_teams").upsert(managerTeams);
    await db.from("attendance_codes").upsert(attendanceCodes);
    await db.from("approval_chains").upsert(approvalChains);
    await db.from("approval_chain_stages").upsert(approvalChainStages);
    await db.from("salary_rules").upsert(salaryRules);
    await db.from("company_holidays").upsert(companyHolidays);
    await db.from("leave_balances").upsert(leaveBalances);
  }

  return {
    teams,
    employees,
    userRoles,
    attendanceCodes,
    approvalChains,
    approvalChainStages,
    salaryRules,
    companyHolidays,
    leaveBalances,
  };
}
