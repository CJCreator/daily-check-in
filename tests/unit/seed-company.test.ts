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
  getTestPersonaSeedSpecs,
  getSalaryRulesData,
  assertSeedTargetAllowed,
  getSeedTargetUrls,
  generateDemoPassword,
  getFnfSettingsData,
  getDemoPayrollData,
  getDemoPayrollTransitions,
  getDemoPayrollTargetStatus,
  generateSqlScript,
  generateRollbackSql,
  seedWithSupabaseClient,
  UPSERT_CONFLICT_TARGETS,
  isAlreadyRegisteredError,
  targetHostOf,
  isLocalHost,
  assertLocalTarget,
  expectedRoleCounts,
  parseCliArgs,
} from "../../scripts/seed-company";

// The demo password is random per run (REM-014), so leak checks look for any quoted password value.
const PASSWORD_VALUE = /password["']?\s*[:=]\s*["'`][^"'`]{6,}["'`]/i;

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
    } catch (err) {
      message = (err as Error).message;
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

// -----------------------------------------------------------------------------
// Recording Supabase client: captures every upsert/rpc/auth call the seed makes.
// -----------------------------------------------------------------------------

type Row = Record<string, unknown>;

type Call = {
  table: string;
  action: string;
  rows: Row[];
  options?: { onConflict?: string; ignoreDuplicates?: boolean } | undefined;
};

type Filter = { field: string; val: unknown };

type QueryResult = { data: unknown; error: unknown };

/** The chainable query surface the seed uses; every method returns the same builder. */
interface QueryBuilder {
  select(): QueryBuilder;
  insert(rows: unknown): QueryBuilder;
  update(rows: unknown): QueryBuilder;
  delete(): QueryBuilder;
  upsert(rows: unknown, options?: Call["options"]): QueryBuilder;
  eq(field: string, val: unknown): QueryBuilder;
  is(): QueryBuilder;
  in(): QueryBuilder;
  maybeSingle(): Promise<QueryResult>;
  then(resolve: (v: QueryResult) => void, reject?: (e: unknown) => void): void;
}

function rowsOf(rows: unknown): Row[] {
  return (Array.isArray(rows) ? rows : [rows]) as Row[];
}

function makeRecordingClient(opts: { gotrueMessage?: string } = {}) {
  const calls: Call[] = [];
  const rpcCalls: { fn: string; args: Row; asEmail: string }[] = [];
  const createUserEmails: string[] = [];
  const runStatus = new Map<string, string>();

  const builder = (table: string): QueryBuilder => {
    const state: {
      action: string;
      rows: Row[];
      filters: Filter[];
      single?: boolean;
    } = {
      action: "select",
      rows: [],
      filters: [],
    };
    const result = (): QueryResult => {
      if (state.action === "upsert") {
        if (table === "payroll_runs") {
          for (const r of state.rows)
            runStatus.set(r.id as string, r.status as string);
        }
        return { data: state.rows, error: null };
      }
      if (state.action === "select") {
        if (table === "payroll_runs") {
          const id = state.filters.find((f) => f.field === "id")?.val as
            string | undefined;
          const status = id ? runStatus.get(id) : undefined;
          return {
            data: status ? { id, status } : null,
            error: null,
          };
        }
        return { data: state.single ? null : [], error: null };
      }
      return { data: null, error: null };
    };
    const b: QueryBuilder = {
      select() {
        state.action = "select";
        return b;
      },
      insert(rows: unknown) {
        state.action = "insert";
        state.rows = rowsOf(rows);
        calls.push({ table, action: "insert", rows: state.rows });
        return b;
      },
      update(rows: unknown) {
        state.action = "update";
        state.rows = [rows as Row];
        return b;
      },
      delete() {
        state.action = "delete";
        return b;
      },
      upsert(rows: unknown, options?: Call["options"]) {
        state.action = "upsert";
        state.rows = rowsOf(rows);
        calls.push({ table, action: "upsert", rows: state.rows, options });
        return b;
      },
      eq(field: string, val: unknown) {
        state.filters.push({ field, val });
        return b;
      },
      is() {
        return b;
      },
      in() {
        return b;
      },
      async maybeSingle() {
        state.single = true;
        return result();
      },
      then(resolve, reject) {
        try {
          resolve(result());
        } catch (e) {
          reject?.(e);
        }
      },
    };
    return b;
  };

  const client = {
    from: builder,
    auth: {
      admin: {
        async createUser(attrs: { email: string }) {
          createUserEmails.push(attrs.email);
          return opts.gotrueMessage
            ? { data: null, error: { message: opts.gotrueMessage } }
            : { data: { user: { id: "x" } }, error: null };
        },
      },
    },
  };

  const signIn = async (email: string) => ({
    client: {
      async rpc(fn: string, args: Row) {
        rpcCalls.push({ fn, args, asEmail: email });
        if (fn === "finalize_payroll_run")
          runStatus.set(args._run_id as string, "finalized");
        if (fn === "publish_payroll_run")
          runStatus.set(args._run_id as string, "published");
        return { data: null, error: null };
      },
    },
  });

  return { client, calls, rpcCalls, createUserEmails, runStatus, signIn };
}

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
    expect(verification.checks.length).toBe(20);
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

// =============================================================================
// BE-001: idempotent, clean-stack safe, locally guarded, with test personas
// =============================================================================

describe("BE-001 upsert conflict targets (REQ-029 AC-2, ISS-01, ISS-03)", () => {
  it("every client-mode upsert carries the onConflict target of its table's unique key", async () => {
    const rec = makeRecordingClient();
    const result = await seedWithSupabaseClient(rec.client, {
      withTestPersonas: false,
      signIn: rec.signIn,
    });
    expect(result.success).toBe(true);

    const upserts = rec.calls.filter((c) => c.action === "upsert");
    expect(upserts.length).toBeGreaterThan(10);
    for (const call of upserts) {
      expect(call.options?.onConflict).toBe(
        UPSERT_CONFLICT_TARGETS[call.table],
      );
      expect(call.options?.onConflict).toBeTruthy();
    }

    const byTable = (t: string) => upserts.filter((c) => c.table === t);
    expect(byTable("user_roles")[0]?.options?.onConflict).toBe("user_id,role");
    expect(byTable("manager_teams")[0]?.options?.onConflict).toBe(
      "manager_employee_id,team_id",
    );
    expect(byTable("payslips")[0]?.options?.onConflict).toBe(
      "payroll_run_id,employee_id",
    );
    expect(byTable("leave_balances")[0]?.options?.onConflict).toBe(
      "employee_id,code_id,year",
    );
    expect(byTable("attendance_entries")[0]?.options?.onConflict).toBe(
      "employee_id,date,slot",
    );
    // company_holidays: the date key is only a partial index since 0095, so the PK is the target
    expect(byTable("company_holidays")[0]?.options?.onConflict).toBe("id");
    // Every table that the seed upserts is registered
    const upsertedTables = new Set(upserts.map((c) => c.table));
    for (const table of upsertedTables) {
      expect(Object.keys(UPSERT_CONFLICT_TARGETS)).toContain(table);
    }
  });

  it("treats GoTrue's 'already been registered' as already-exists and continues", async () => {
    expect(
      isAlreadyRegisteredError(
        "A user with this email address has already been registered",
      ),
    ).toBe(true);
    expect(isAlreadyRegisteredError("User already registered")).toBe(true);
    expect(isAlreadyRegisteredError("duplicate key value")).toBe(true);
    expect(isAlreadyRegisteredError("Database error creating new user")).toBe(
      false,
    );
    expect(isAlreadyRegisteredError(undefined)).toBe(false);

    const rec = makeRecordingClient({
      gotrueMessage:
        "A user with this email address has already been registered",
    });
    const result = await seedWithSupabaseClient(rec.client, {
      withTestPersonas: false,
      signIn: rec.signIn,
    });
    expect(result.success).toBe(true);
    expect(rec.createUserEmails.length).toBe(26);
  });

  it("the SQL script uses the real unique keys and keeps user_roles on (user_id, role)", () => {
    const sql = generateSqlScript();
    expect(sql).toContain("ON CONFLICT (user_id, role) DO NOTHING");
    expect(sql).toContain(
      "ON CONFLICT (manager_employee_id, team_id) DO NOTHING",
    );
    expect(sql).toContain("ON CONFLICT (employee_id, code_id, year) DO UPDATE");
    expect(sql).toContain(
      "ON CONFLICT (payroll_run_id, employee_id) DO NOTHING",
    );
    expect(sql).not.toContain("ON CONFLICT (date)");
  });
});

describe("BE-001 payroll lifecycle (ISS-02)", () => {
  it("run data is a draft and every payslip row carries deductions whose components add up", () => {
    const { payrollRuns, payslips } = getDemoPayrollData();
    expect(payrollRuns.length).toBeGreaterThan(0);
    for (const run of payrollRuns) {
      expect(run.status).toBe("draft");
      expect(Reflect.get(run, "published_at")).toBeUndefined();
    }
    expect(payslips.length).toBeGreaterThan(0);
    for (const p of payslips) {
      expect(typeof p.deductions).toBe("number");
      expect(p.deductions).toBeGreaterThan(0);
      expect(p.deductions).toBe(p.total_deductions);
      const components =
        p.deduction_pf +
        p.deduction_esi +
        p.deduction_pt +
        p.deduction_tds +
        p.deduction_other;
      expect(components).toBe(p.deductions);
      expect(p.gross_pay - p.deductions).toBe(p.net_pay);
      expect(p.basic_wage + p.hra + p.special_allowance).toBe(p.gross_pay);
    }
  });

  it("client mode inserts the draft run before its payslips, then finalizes as HR and publishes as the second HR", async () => {
    const rec = makeRecordingClient();
    await seedWithSupabaseClient(rec.client, {
      withTestPersonas: true,
      signIn: rec.signIn,
    });
    const upserts = rec.calls.filter((c) => c.action === "upsert");
    const runIdx = upserts.findIndex((c) => c.table === "payroll_runs");
    const slipIdx = upserts.findIndex((c) => c.table === "payslips");
    expect(runIdx).toBeGreaterThanOrEqual(0);
    expect(slipIdx).toBeGreaterThan(runIdx);
    expect(upserts[runIdx].rows[0].status).toBe("draft");
    for (const row of upserts[slipIdx].rows) {
      expect(row.deductions).toBeGreaterThan(0);
    }

    expect(rec.rpcCalls.map((c) => c.fn)).toEqual([
      "finalize_payroll_run",
      "publish_payroll_run",
    ]);
    expect(rec.rpcCalls[0].asEmail).toBe("kavita.rao@kirotech.in");
    expect(rec.rpcCalls[1].asEmail).toBe("priya.natarajan@kirotech.in");
    expect(rec.rpcCalls[0].asEmail).not.toBe(rec.rpcCalls[1].asEmail);
    expect(rec.runStatus.get(SEED_IDS.payroll.juneRun)).toBe("published");
  });

  it("without a second HR the run stops at finalized (two-person publish rule, 0082)", async () => {
    expect(getDemoPayrollTargetStatus({ withTestPersonas: false })).toBe(
      "finalized",
    );
    expect(getDemoPayrollTargetStatus({ withTestPersonas: true })).toBe(
      "published",
    );
    const transitions = getDemoPayrollTransitions({ withTestPersonas: true });
    expect(transitions[0].actorUserId).not.toBe(transitions[1].actorUserId);

    const rec = makeRecordingClient();
    await seedWithSupabaseClient(rec.client, {
      withTestPersonas: false,
      signIn: rec.signIn,
    });
    expect(rec.rpcCalls.map((c) => c.fn)).toEqual(["finalize_payroll_run"]);
    expect(rec.runStatus.get(SEED_IDS.payroll.juneRun)).toBe("finalized");
  });

  it("a re-run never re-upserts a run that already left draft nor its payslips", async () => {
    const rec = makeRecordingClient();
    await seedWithSupabaseClient(rec.client, {
      withTestPersonas: true,
      signIn: rec.signIn,
    });
    const before = rec.calls.length;
    await seedWithSupabaseClient(rec.client, {
      withTestPersonas: true,
      signIn: rec.signIn,
    });
    const secondRun = rec.calls.slice(before);
    expect(secondRun.some((c) => c.table === "payroll_runs")).toBe(false);
    expect(secondRun.some((c) => c.table === "payslips")).toBe(false);
    expect(rec.rpcCalls.length).toBe(2);
  });

  it("the SQL script inserts the draft run, then payslips with deductions, then the allowed transitions", () => {
    const sql = generateSqlScript({ withTestPersonas: true });
    const runPos = sql.indexOf("INSERT INTO public.payroll_runs");
    const slipPos = sql.indexOf("INSERT INTO public.payslips");
    const finalizePos = sql.indexOf("SET status = 'finalized'");
    const publishPos = sql.indexOf("SET status = 'published'");
    expect(runPos).toBeGreaterThan(0);
    expect(slipPos).toBeGreaterThan(runPos);
    expect(finalizePos).toBeGreaterThan(slipPos);
    expect(publishPos).toBeGreaterThan(finalizePos);
    expect(sql).toContain("'draft'");
    expect(sql).toContain("total_deductions, deductions, net_pay");
    expect(sql).toContain(`"sub":"${SEED_IDS.users.hrAdmin}"`);
    expect(sql).toContain(`"sub":"${SEED_IDS.testPersonas.users.hrSecond}"`);
    expect(generateSqlScript()).not.toContain("SET status = 'published'");
  });
});

describe("BE-001 postgres_direct / SQL modes refuse without logins (ISS-04)", () => {
  it("the SQL script starts with a guard that aborts when seeded auth.users rows are missing", () => {
    const sql = generateSqlScript();
    const guardPos = sql.indexOf("FROM auth.users u WHERE u.id = want.id");
    const firstInsert = sql.indexOf("INSERT INTO");
    expect(guardPos).toBeGreaterThan(0);
    expect(guardPos).toBeLessThan(firstInsert);
    expect(sql).toContain("RAISE EXCEPTION 'Seed refused");
    expect(sql).toContain(`'${SEED_IDS.users.hrAdmin}'::uuid`);
    const withPersonas = generateSqlScript({ withTestPersonas: true });
    expect(withPersonas).toContain(
      `'${SEED_IDS.testPersonas.users.adminOnly}'::uuid`,
    );
  });
});

describe("BE-001 local target guard (ISS-09)", () => {
  it("recognises local hosts and extracts the host without credentials", () => {
    expect(targetHostOf("http://127.0.0.1:54321")).toBe("127.0.0.1");
    expect(targetHostOf("http://localhost:54321")).toBe("localhost");
    expect(
      targetHostOf("postgresql://postgres:secret@127.0.0.1:54322/postgres"),
    ).toBe("127.0.0.1");
    expect(
      targetHostOf(
        "postgresql://postgres:secret@db.abc123.supabase.co:5432/postgres",
      ),
    ).toBe("db.abc123.supabase.co");
    expect(targetHostOf("https://abc123.supabase.co")).toBe(
      "abc123.supabase.co",
    );
    expect(targetHostOf(undefined)).toBeNull();

    expect(isLocalHost("localhost")).toBe(true);
    expect(isLocalHost("127.0.0.1")).toBe(true);
    expect(isLocalHost("::1")).toBe(true);
    expect(isLocalHost("host.docker.internal")).toBe(true);
    expect(isLocalHost("abc123.supabase.co")).toBe(false);
    expect(isLocalHost("db.abc123.supabase.co")).toBe(false);
    expect(isLocalHost(null)).toBe(false);
  });

  it("prints the target host and refuses a remote host unless --allow-remote is passed", () => {
    const logs: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.join(" "));
    };
    try {
      expect(assertLocalTarget("SUPABASE_URL", "http://127.0.0.1:54321")).toBe(
        "127.0.0.1",
      );
      expect(logs.some((l) => l.includes("host=127.0.0.1"))).toBe(true);

      expect(() =>
        assertLocalTarget(
          "DATABASE_URL",
          "postgresql://postgres:secret@db.abc123.supabase.co:5432/postgres",
        ),
      ).toThrow(/Refusing to touch non-local host "db.abc123.supabase.co"/);
      // the credentials never reach the output
      expect(logs.join("\n")).not.toContain("secret");

      expect(
        assertLocalTarget("DATABASE_URL", "https://abc123.supabase.co", {
          allowRemote: true,
        }),
      ).toBe("abc123.supabase.co");
      expect(logs.some((l) => l.includes("host=abc123.supabase.co"))).toBe(
        true,
      );
    } finally {
      console.log = original;
    }
  });

  it("parses the new CLI flags", () => {
    const flags = parseCliArgs(["--with-test-personas", "--allow-remote"]);
    expect(flags.withTestPersonas).toBe(true);
    expect(flags.allowRemote).toBe(true);
    const none = parseCliArgs(["--verify"]);
    expect(none.withTestPersonas).toBe(false);
    expect(none.allowRemote).toBe(false);
    expect(none.isVerify).toBe(true);
  });
});

describe("BE-001 test personas (ISS-05, Q-01)", () => {
  it("defines one admin-only user and one second HR user in the kirotech.in domain", () => {
    const personas = getTestPersonaSeedSpecs();
    expect(personas.length).toBe(2);
    const admin = personas.filter((p) => p.role === "admin");
    const hr = personas.filter((p) => p.role === "hr_admin");
    expect(admin.length).toBe(1);
    expect(hr.length).toBe(1);
    for (const p of personas) {
      expect(p.email.endsWith("@kirotech.in")).toBe(true);
      expect(p.userId).not.toBe(SEED_IDS.users.hrAdmin);
    }
    // ids never collide with the base personas
    const baseIds = new Set(getEmployeesSeedSpecs().map((e) => e.id));
    const baseUserIds = new Set(getEmployeesSeedSpecs().map((e) => e.userId));
    for (const p of personas) {
      expect(baseIds.has(p.id)).toBe(false);
      expect(baseUserIds.has(p.userId)).toBe(false);
    }
  });

  it("--with-test-personas seeds them idempotently and --verify counts them; --rollback removes them", async () => {
    const db = new InMemoryTestDatabase();
    const first = await runSeed({ dbInstance: db, withTestPersonas: true });
    expect(first.employeesCreated).toBe(28);
    const second = await runSeed({ dbInstance: db, withTestPersonas: true });
    expect(second.employeesCreated).toBe(28);
    expect(db.tables.employees.length).toBe(28);
    expect(db.tables.user_roles.filter((r) => r.role === "admin").length).toBe(
      1,
    );
    expect(
      db.tables.user_roles.filter((r) => r.role === "hr_admin").length,
    ).toBe(2);
    expect(db.tables.payroll_runs[0].status).toBe("published");

    expect(expectedRoleCounts(true)).toEqual({
      employee: 20,
      team_lead: 4,
      manager: 1,
      hr_admin: 2,
      admin: 1,
    });
    expect(expectedRoleCounts(false)).toEqual({
      employee: 20,
      team_lead: 4,
      manager: 1,
      hr_admin: 1,
      admin: 0,
    });

    const verification = await verifyCompanyData(db);
    expect(verification.passed).toBe(true);
    const roleCheck = verification.checks.find((c) =>
      c.name.startsWith("Role Distribution"),
    )!;
    expect(roleCheck.name).toContain("hr_admin=2");
    expect(roleCheck.name).toContain("admin=1");
    const signIn = verification.checks.find((c) =>
      c.name.startsWith("Sign-in Probe"),
    )!;
    expect(signIn.name).toContain("28 personas");

    expect(await rollbackCompanyData(db)).toBe(true);
    expect(db.tables.employees.length).toBe(0);
    expect(db.tables.user_roles.length).toBe(0);
    const rollbackSql = generateRollbackSql();
    expect(rollbackSql).toContain(SEED_IDS.testPersonas.users.adminOnly);
    expect(rollbackSql).toContain(SEED_IDS.testPersonas.employees.hrSecond);
    expect(rollbackSql).toContain("DELETE FROM auth.users");
  });

  it("client mode provisions the test persona logins and roles", async () => {
    const rec = makeRecordingClient();
    await seedWithSupabaseClient(rec.client, {
      withTestPersonas: true,
      signIn: rec.signIn,
    });
    expect(rec.createUserEmails).toContain("imran.qureshi@kirotech.in");
    expect(rec.createUserEmails).toContain("priya.natarajan@kirotech.in");
    const roles = rec.calls.find(
      (c) => c.table === "user_roles" && c.action === "upsert",
    )!;
    expect(roles.rows).toContainEqual({
      user_id: SEED_IDS.testPersonas.users.adminOnly,
      role: "admin",
    });
    expect(roles.rows).toContainEqual({
      user_id: SEED_IDS.testPersonas.users.hrSecond,
      role: "hr_admin",
    });
  });
});

describe("BE-001 alumni window and verification probes (ISS-06, REQ-004 AC-2)", () => {
  it("alumni_portal_days is 90 and the SQL upsert keeps it in sync", async () => {
    expect(getFnfSettingsData().alumni_portal_days).toBe(90);
    const db = new InMemoryTestDatabase();
    await runSeed({ dbInstance: db });
    expect(db.tables.fnf_settings[0].alumni_portal_days).toBe(90);
    expect(generateSqlScript()).toContain(
      "alumni_portal_days = EXCLUDED.alumni_portal_days",
    );
  });

  it("verify signs in as every persona, fails when one cannot, and never prints the password", async () => {
    const db = new InMemoryTestDatabase();
    await runSeed({ dbInstance: db });
    const probed: string[] = [];
    const ok = await verifyCompanyData(db, {
      signInProbe: async (email) => {
        probed.push(email);
        return { ok: true };
      },
    });
    expect(ok.passed).toBe(true);
    expect(probed.length).toBe(26);
    expect(new Set(probed).size).toBe(26);
    for (const p of getEmployeesSeedSpecs()) expect(probed).toContain(p.email);

    const failing = await verifyCompanyData(db, {
      signInProbe: async (email) =>
        email === "harish.pillai@kirotech.in"
          ? { ok: false, error: "Invalid login credentials" }
          : { ok: true },
    });
    expect(failing.passed).toBe(false);
    const probe = failing.checks.find((c) =>
      c.name.startsWith("Sign-in Probe"),
    )!;
    expect(probe.passed).toBe(false);
    expect(probe.details).toContain("harish.pillai@kirotech.in");

    const everything = [...ok.checks, ...failing.checks]
      .map((c) => `${c.name} ${c.details ?? ""}`)
      .join("\n");
    expect(everything).not.toMatch(PASSWORD_VALUE);
    expect(generateSqlScript({ withTestPersonas: true })).not.toMatch(
      PASSWORD_VALUE,
    );
    expect(generateRollbackSql()).not.toMatch(PASSWORD_VALUE);
  });
});
