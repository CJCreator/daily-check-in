import { describe, it, expect, beforeEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import {
  runSeed,
  verifyCompanyData,
  rollbackCompanyData,
  SEED_IDS,
  getEmployeesSeedSpecs,
  getSalaryRulesData,
} from "../../scripts/seed-company";

describe("Enterprise Company Onboarding & Seed Engine", () => {
  let db: InMemoryTestDatabase;

  beforeEach(() => {
    db = new InMemoryTestDatabase();
  });

  it("seeds complete company hierarchy, departments, compensation, and leave rules into test database", async () => {
    const result = await runSeed({ dbInstance: db });

    expect(result.success).toBe(true);
    expect(result.employeesCreated).toBe(26);
    expect(result.teamsCreated).toBe(4);
    expect(result.salaryRulesCreated).toBe(2);
    expect(result.leaveRulesCreated).toBe(5);
    expect(result.balancesCreated).toBe(26);
    expect(result.holidaysCreated).toBe(11);

    // Verify Company Profile
    expect(db.tables.company_profile.length).toBe(1);
    const profile = db.tables.company_profile[0];
    expect(profile.legal_name).toBe("Kiro Technologies India Private Limited");
    expect(profile.cin).toBe("U72200KA2024PTC189234");
    expect(profile.gstin).toBe("29AABCK1234A1Z6");
    expect(profile.pan).toBe("AABCK1234A");

    // Verify 4 Teams
    expect(db.tables.teams.length).toBe(4);
    const teamNames = db.tables.teams.map((t) => t.name);
    expect(teamNames).toContain("Frontend Platform");
    expect(teamNames).toContain("Backend Infrastructure");
    expect(teamNames).toContain("DevOps & QA");
    expect(teamNames).toContain("Product & Design");

    // Verify Team Leads appointment (1:1 constraint)
    for (const team of db.tables.teams) {
      expect(team.lead_employee_id).toBeTruthy();
    }

    // Verify 26 Employees
    expect(db.tables.employees.length).toBe(26);

    // Verify 1 Admin/HR user
    const hrUsers = db.tables.user_roles.filter((r) => r.role === "hr_admin");
    expect(hrUsers.length).toBe(1);
    expect(hrUsers[0].user_id).toBe(SEED_IDS.users.hrAdmin);

    // Verify 1 Manager
    const mgrUsers = db.tables.user_roles.filter((r) => r.role === "manager");
    expect(mgrUsers.length).toBe(1);
    expect(mgrUsers[0].user_id).toBe(SEED_IDS.users.manager);

    // Verify 4 Team Leads
    const tlUsers = db.tables.user_roles.filter((r) => r.role === "team_lead");
    expect(tlUsers.length).toBe(4);

    // Verify 20 Members
    const memberUsers = db.tables.user_roles.filter(
      (r) => r.role === "employee",
    );
    expect(memberUsers.length).toBe(20);

    // Verify Manager has 1:Many coverage across all 4 teams
    expect(db.tables.manager_teams.length).toBe(4);
    const coveredTeams = db.tables.manager_teams.filter(
      (mt) => mt.manager_employee_id === SEED_IDS.employees.manager,
    );
    expect(coveredTeams.length).toBe(4);

    // Verify Upward Reporting Hierarchy
    // 1. Members report to their specific Team Lead with Manager as skip-level
    const feMembers = db.tables.employees.filter((e) =>
      SEED_IDS.employees.feMembers.includes(e.id),
    );
    expect(feMembers.length).toBe(5);
    for (const member of feMembers) {
      expect(member.reporting_manager_id).toBe(SEED_IDS.employees.tlFrontend);
      expect(member.skip_level_manager_id).toBe(SEED_IDS.employees.manager);
      expect(member.hr_contact_id).toBe(SEED_IDS.employees.hrAdmin);
      expect(member.team_id).toBe(SEED_IDS.teams.frontend);
    }

    // 2. Team Leads report to Manager with HR Admin as skip-level
    const leads = db.tables.employees.filter((e) =>
      [
        SEED_IDS.employees.tlFrontend,
        SEED_IDS.employees.tlBackend,
        SEED_IDS.employees.tlDevops,
        SEED_IDS.employees.tlProduct,
      ].includes(e.id),
    );
    expect(leads.length).toBe(4);
    for (const lead of leads) {
      expect(lead.reporting_manager_id).toBe(SEED_IDS.employees.manager);
      expect(lead.skip_level_manager_id).toBe(SEED_IDS.employees.hrAdmin);
    }

    // 3. Manager reports to HR Admin
    const manager = db.tables.employees.find(
      (e) => e.id === SEED_IDS.employees.manager,
    );
    expect(manager?.reporting_manager_id).toBe(SEED_IDS.employees.hrAdmin);
  });

  it("defines appropriate Indian statutory compensation and salary rules", async () => {
    await runSeed({ dbInstance: db });

    const specs = getEmployeesSeedSpecs();

    // Verify Base Salary Tiers
    const hr = specs.find((s) => s.role === "hr_admin")!;
    expect(hr.baseSalary).toBe(120000);

    const mgr = specs.find((s) => s.role === "manager")!;
    expect(mgr.baseSalary).toBe(180000);

    const leads = specs.filter((s) => s.role === "team_lead");
    for (const l of leads) {
      expect(l.baseSalary).toBeGreaterThanOrEqual(88000);
      expect(l.baseSalary).toBeLessThanOrEqual(100000);
    }

    // Check ESI gross cutoff: Statutory gross <= ₹21,000 threshold
    const esiEligible = specs.filter((s) => s.isEsiEligible);
    expect(esiEligible.length).toBe(4); // 1 junior intern per department
    for (const e of esiEligible) {
      expect(e.baseSalary).toBeLessThanOrEqual(21000);
      expect(e.esiNumber).toBeTruthy();
    }

    const esiIneligible = specs.filter((s) => !s.isEsiEligible);
    expect(esiIneligible.length).toBe(22);
    for (const e of esiIneligible) {
      expect(e.baseSalary).toBeGreaterThan(21000);
      expect(e.esiNumber).toBeNull();
    }

    // Check PF Capping: Uncapped lead demo vs capped standard
    const deepika = specs.find((s) => s.id === SEED_IDS.employees.tlBackend)!;
    expect(deepika.pfCapped).toBe(false); // Uncapped PF

    // Check Org Default Salary Rule
    const rules = getSalaryRulesData();
    const orgRule = rules.find((r) => r.team_id === null)!;
    expect(orgRule.standard_days_per_period).toBe(30);
    expect(orgRule.basic_percentage).toBe(50);
    expect(orgRule.pf_rate_percentage).toBe(12.0);
    expect(orgRule.pf_wage_ceiling).toBe(15000);
    expect(orgRule.esi_rate_percentage).toBe(0.75);
    expect(orgRule.esi_wage_ceiling).toBe(21000);
    expect(orgRule.pt_amount).toBe(200);
    expect(orgRule.pt_threshold_gross).toBe(15000);
    expect(orgRule.week_off_pattern).toBe("five_day");

    // Check Sparse Team Override for DevOps
    const devopsRule = rules.find((r) => r.team_id === SEED_IDS.teams.devops)!;
    expect(devopsRule.cl_monthly_allowance).toBe(1.5); // Stricter/custom allowance
    expect(devopsRule.standard_days_per_period).toBeNull(); // Inherits 30
    expect(devopsRule.basic_percentage).toBeNull(); // Inherits 50%
  });

  it("passes the comprehensive verification suite (--verify)", async () => {
    await runSeed({ dbInstance: db });
    const verification = await verifyCompanyData(db);

    expect(verification.passed).toBe(true);
    expect(verification.checks.length).toBe(18);
    for (const check of verification.checks) {
      expect(check.passed).toBe(true);
    }
  });

  it("supports clean rollback of seeded demo data (--rollback)", async () => {
    await runSeed({ dbInstance: db });
    expect(db.tables.employees.length).toBe(26);

    const rollbackSuccess = await rollbackCompanyData(db);
    expect(rollbackSuccess).toBe(true);

    expect(db.tables.employees.length).toBe(0);
    expect(db.tables.teams.length).toBe(0);
    expect(db.tables.user_roles.length).toBe(0);
    expect(db.tables.manager_teams.length).toBe(0);
    expect(db.tables.leave_balances.length).toBe(0);
    expect(db.tables.fnf_settlements.length).toBe(0);
    expect(db.tables.fnf_clearances.length).toBe(0);
    expect(db.tables.payroll_runs.length).toBe(0);
    expect(db.tables.payslips.length).toBe(0);
  });
});
