/**
 * Role x table read visibility against a real Postgres (TEST_DATABASE_URL). The fixture people are:
 * the signed-in user, a teammate on the same team, and a colleague on another team; the payroll
 * run and the teammate's payslip are drafts. Counts are what each persona may see through the data
 * API's role (`authenticated`, RLS on). Complements the write matrix and the finance tests.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Row = { table: string; sql: string } & Record<Persona, number>;

const MATRIX: Row[] = [
  {
    table: "payslips (a teammate's, draft run)",
    sql: "SELECT 1 FROM public.payslips WHERE period_start = '2031-01-01'",
    employee: 0,
    team_lead: 0,
    manager: 0,
    hr_admin: 1,
  },
  {
    table: "payroll_runs (draft)",
    sql: "SELECT 1 FROM public.payroll_runs WHERE period_start = '2031-01-01'",
    employee: 0,
    team_lead: 0,
    manager: 0,
    hr_admin: 1,
  },
  {
    table: "salary_rules",
    sql: "SELECT 1 FROM public.salary_rules",
    employee: 0,
    team_lead: 0,
    manager: 0,
    hr_admin: 1,
  },
  {
    table: "leave_requests (own)",
    sql: "SELECT 1 FROM public.leave_requests WHERE employee_id IN (SELECT id FROM public.employees WHERE name = 'Fixture Employee')",
    employee: 1,
    team_lead: 1,
    manager: 1,
    hr_admin: 1,
  },
  {
    table: "leave_balances (own)",
    sql: "SELECT 1 FROM public.leave_balances WHERE employee_id IN (SELECT id FROM public.employees WHERE name = 'Fixture Employee')",
    employee: 1,
    team_lead: 1,
    manager: 1,
    hr_admin: 1,
  },
  {
    // Self; a lead and a manager also see their own team's other member; HR sees all three.
    table: "employees",
    sql: "SELECT 1 FROM public.employees WHERE email LIKE '%@example.test'",
    employee: 1,
    team_lead: 2,
    manager: 2,
    hr_admin: 3,
  },
  {
    table: "teams",
    sql: "SELECT 1 FROM public.teams WHERE name IN ('Fixture Team', 'Other Fixture Team')",
    employee: 1,
    team_lead: 1,
    manager: 1,
    hr_admin: 2,
  },
  {
    // Everyone sees only their own role row; HR sees all of them.
    table: "user_roles",
    sql: "SELECT 1 FROM public.user_roles WHERE user_id = auth.uid()",
    employee: 0,
    team_lead: 1,
    manager: 1,
    hr_admin: 1,
  },
];

const PERSONAS: Persona[] = ["employee", "team_lead", "manager", "hr_admin"];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: who can see what",
  () => {
    for (const row of MATRIX) {
      for (const persona of PERSONAS) {
        test(`${persona} sees ${row[persona]} row(s) of ${row.table}`, async () => {
          const rows = await asRole<unknown[]>(
            "authenticated",
            (tx) => tx.unsafe(row.sql),
            {
              persona,
            },
          );
          expect(rows.length).toBe(row[persona]);
        });
      }
    }
  },
);

/**
 * REM-041 (DB-23): role_permissions shows the grant matrix only to roles.assign holders and to the roles the
 * caller holds. The permissions catalogue stays readable by every signed-in user.
 */
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: the role grant matrix is scoped",
  () => {
    test("an employee with no role sees no role_permissions rows, but still sees the permission catalogue", async () => {
      const grants = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT role_key FROM public.role_permissions`,
        { persona: "employee" },
      );
      expect(grants.length).toBe(0);
      const catalogue = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT 1 FROM public.permissions`,
        { persona: "employee" },
      );
      expect(catalogue.length).toBeGreaterThan(0);
    });

    test("a team lead sees only the team_lead rows", async () => {
      const roleKeys = await asRole<{ role_key: string }[]>(
        "authenticated",
        (tx) => tx`SELECT DISTINCT role_key FROM public.role_permissions`,
        { persona: "team_lead" },
      );
      expect(roleKeys.map((r) => r.role_key)).toEqual(["team_lead"]);
    });

    // getPermissionGrants (access.functions.ts) lets a teams.manage holder in, and without roles.assign
    // it returns only the grant rows for the roles the caller holds. The policy the browser role runs
    // under gives the same rows, so this checks the database facts that result is built from.
    test("a teams.manage-only caller gets only their own role's grants, as getPermissionGrants returns", async () => {
      await asRole(
        "authenticated",
        async (tx) => {
          const [tm] =
            await tx`SELECT public.has_org_permission('teams.manage') AS ok`;
          const [ra] =
            await tx`SELECT public.has_org_permission('roles.assign') AS ok`;
          expect(tm.ok).toBe(true);
          expect(ra.ok).toBe(false);

          const visible =
            await tx`SELECT role_key FROM public.role_permissions`;
          await tx`RESET ROLE`;
          const [{ n }] = await tx`
            SELECT count(*)::int AS n FROM public.role_permissions WHERE role_key = 'manager'`;
          const [{ total }] = await tx`
            SELECT count(*)::int AS total FROM public.role_permissions`;
          await tx.unsafe("SET LOCAL ROLE authenticated");

          expect(
            new Set(visible.map((r: { role_key: string }) => r.role_key)),
          ).toEqual(new Set(["manager"]));
          expect(visible.length).toBe(n);
          expect(n).toBeGreaterThan(0);
          expect(n).toBeLessThan(total);
        },
        {
          persona: "manager",
          extraSeed: async (tx) => {
            await tx`
              INSERT INTO public.role_permissions (role_key, permission_key, scope)
              VALUES ('manager', 'teams.manage', 'org')
              ON CONFLICT (role_key, permission_key) DO UPDATE SET scope = 'org'`;
          },
        },
      );
    });

    test("an HR admin (roles.assign) sees every row", async () => {
      const [{ total }] = await asRole<{ total: number }[]>(
        "owner",
        (tx) => tx`SELECT count(*)::int AS total FROM public.role_permissions`,
      );
      const seen = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT 1 FROM public.role_permissions`,
        { persona: "hr_admin" },
      );
      expect(seen.length).toBe(total);
      expect(total).toBeGreaterThan(0);
    });
  },
);
