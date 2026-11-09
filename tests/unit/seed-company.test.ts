import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import * as seedModule from "../../scripts/seed-company";
import {
  runSeed,
  verifyCompanyData,
  rollbackCompanyData,
  SEED_IDS,
  getEmployeesSeedSpecs,
  getSalaryRulesData,
  assertSeedTargetAllowed,
  getSeedTargetUrls,
  generateDemoPassword,
} from "../../scripts/seed-company";

const SEED_ENV_KEYS = [
  "ALLOW_SEED",
  "DATABASE_URL",
  "LOVABLE_DB_MIGRATION_URL",
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

describe("Seed safety guards", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of SEED_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of SEED_ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it("allows local targets without ALLOW_SEED", () => {
    const local = {
      DATABASE_URL: "postgres://postgres:pw@localhost:5432/app",
      SUPABASE_URL: "http://127.0.0.1:54321",
    };
    expect(() => assertSeedTargetAllowed(local)).not.toThrow();
    expect(() =>
      assertSeedTargetAllowed({
        DATABASE_URL: "postgresql://u:p@[::1]:5432/db",
      }),
    ).not.toThrow();
  });

  it("refuses a non-local URL without ALLOW_SEED=1", () => {
    expect(() =>
      assertSeedTargetAllowed({
        SUPABASE_URL: "https://abcdefgh.supabase.co",
      }),
    ).toThrow(/ALLOW_SEED/);
    expect(() =>
      assertSeedTargetAllowed({
        DATABASE_URL: "postgres://u:p@db.example.com:5432/app",
      }),
    ).toThrow(/ALLOW_SEED/);
  });

  it("accepts only the exact value ALLOW_SEED=1 as an override", () => {
    const remote = { SUPABASE_URL: "https://abcdefgh.supabase.co" };
    expect(() =>
      assertSeedTargetAllowed({ ...remote, ALLOW_SEED: "1" }),
    ).not.toThrow();
    expect(() =>
      assertSeedTargetAllowed({ ...remote, ALLOW_SEED: "true" }),
    ).toThrow(/ALLOW_SEED/);
    expect(() =>
      assertSeedTargetAllowed({ ...remote, ALLOW_SEED: "yes" }),
    ).toThrow(/ALLOW_SEED/);
  });

  it("refuses an unparseable URL and does not echo it", () => {
    let message = "";
    try {
      assertSeedTargetAllowed({ DATABASE_URL: "not a url s3cret-token" });
    } catch (err: any) {
      message = err.message;
    }
    expect(message).toMatch(/ALLOW_SEED/);
    expect(message).not.toContain("s3cret-token");
  });

  it("never reads LOVABLE_DB_MIGRATION_URL as a seed target", () => {
    const env = {
      LOVABLE_DB_MIGRATION_URL: "postgres://u:p@prod.example.com:5432/app",
    };
    expect(getSeedTargetUrls(env)).toEqual([]);
    expect(() => assertSeedTargetAllowed(env)).not.toThrow();
  });

  it("guards the Postgres and Supabase targets used by the seed", () => {
    expect(
      getSeedTargetUrls({
        DATABASE_URL: "postgres://u:p@localhost/app",
        SUPABASE_URL: "https://abcdefgh.supabase.co",
      }),
    ).toEqual(["postgres://u:p@localhost/app", "https://abcdefgh.supabase.co"]);
    expect(
      getSeedTargetUrls({ VITE_SUPABASE_URL: "https://abcdefgh.supabase.co" }),
    ).toEqual(["https://abcdefgh.supabase.co"]);
  });

  it("runSeed refuses a non-local target before connecting", async () => {
    process.env.DATABASE_URL = "postgres://u:p@db.example.com:5432/app";
    await expect(runSeed({})).rejects.toThrow(/ALLOW_SEED/);
    await expect(runSeed({ dryRun: true })).rejects.toThrow(/ALLOW_SEED/);
  });

  it("rollback refuses a non-local Supabase target without ALLOW_SEED", async () => {
    process.env.SUPABASE_URL = "https://abcdefgh.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "dummy-key";
    await expect(rollbackCompanyData()).rejects.toThrow(/ALLOW_SEED/);
  });

  it("generates a random password that meets the complexity rules", () => {
    const pw = generateDemoPassword();
    expect(pw.length).toBeGreaterThanOrEqual(20);
    expect(pw).toMatch(/[A-Z]/);
    expect(pw).toMatch(/[a-z]/);
    expect(pw).toMatch(/[0-9]/);
    expect(pw).toMatch(/[^A-Za-z0-9]/);
    expect(generateDemoPassword()).not.toBe(pw);
  });

  it("exports no hard-coded password constant", () => {
    expect(
      (seedModule as Record<string, unknown>).DEMO_PASSWORD,
    ).toBeUndefined();
    const source = fs.readFileSync(
      path.resolve(
        (import.meta as ImportMeta & { dir: string }).dir,
        "../../scripts/seed-company.ts",
      ),
      "utf-8",
    );
    // Pattern guard: fails if any quoted string is assigned to or keyed as a
    // demo/DEMO password in the seed script (no literal value is stored here).
    expect(source).not.toMatch(/DEMO_PASSWORD\s*=\s*["'`][^"'`]+["'`]/);
    expect(source).not.toMatch(/password:\s*["'`][^"'`]{6,}["'`]/i);
    expect(source).not.toContain("LOVABLE_DB_MIGRATION_URL");
  });
});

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
