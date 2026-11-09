/**
 * Role x table read visibility against a real Postgres (TEST_DATABASE_URL). The fixture people are:
 * the signed-in user, a teammate on the same team, and a colleague on another team; the payroll
 * run and the teammate's payslip are drafts. Counts are what each persona may see through the data
 * API's role (`authenticated`, RLS on). Complements the write matrix and the finance tests.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";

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

describe.skipIf(!testDbUrl)("real Postgres: who can see what", () => {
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
});
