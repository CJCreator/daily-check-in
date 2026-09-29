/**
 * Role x write matrix against a real Postgres (TEST_DATABASE_URL). For each hostile write, an
 * employee, a team lead and a manager on the fixture team try it through the data API's role
 * (`authenticated`, RLS on). Every write must be refused — by a missing privilege, an RLS check,
 * or by matching no rows — except the one recorded exception below.
 *
 * Origin: audit finding N5 (a manager could rewrite payroll-relevant employee fields) and the
 * Batch 5.1 / earlier-audit D16 requirement for a complete role x restricted-action matrix.
 */
import { describe, expect, test } from "bun:test";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";

type Outcome = "blocked" | "applied";
type Attack = {
  name: string;
  run: (tx: any, f: Fixture) => Promise<{ count: number }>;
  /** Personas for which the write is allowed. Everyone else must be blocked. */
  allowed?: Persona[];
};

const ATTACKS: Attack[] = [
  {
    name: "grant self the hr_admin role",
    run: (tx, f) =>
      tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'hr_admin')`,
  },
  {
    name: "promote own role row to hr_admin",
    run: (tx, f) =>
      tx`UPDATE public.user_roles SET role = 'hr_admin' WHERE user_id = ${f.userId}`,
  },
  {
    name: "link self as manager of another team",
    run: (tx, f) =>
      tx`INSERT INTO public.manager_teams (manager_employee_id, team_id) VALUES (${f.employeeId}, ${f.otherTeamId})`,
  },
  {
    name: "make self lead of another team",
    run: (tx, f) =>
      tx`UPDATE public.teams SET lead_employee_id = ${f.employeeId} WHERE id = ${f.otherTeamId}`,
  },
  {
    name: "zero the PF rate in the salary rules",
    run: (tx, f) =>
      tx`UPDATE public.salary_rules SET pf_rate_percentage = 0 WHERE id = ${f.salaryRuleId}`,
  },
  {
    name: "publish a payroll run",
    run: (tx, f) =>
      tx`UPDATE public.payroll_runs SET status = 'published' WHERE id = ${f.payrollRunId}`,
  },
  {
    name: "change a teammate's net pay on a payslip",
    run: (tx, f) =>
      tx`UPDATE public.payslips SET net_pay = 999999 WHERE id = ${f.payslipId}`,
  },
  {
    name: "delete a payslip",
    run: (tx, f) => tx`DELETE FROM public.payslips WHERE id = ${f.payslipId}`,
  },
  {
    name: "raise own leave balance",
    run: (tx, f) =>
      tx`UPDATE public.leave_balances SET accrued_days = 100 WHERE id = ${f.leaveBalanceId}`,
  },
  {
    name: "approve own leave request",
    run: (tx, f) =>
      tx`UPDATE public.leave_requests SET status = 'approved' WHERE id = ${f.leaveRequestId}`,
  },
  {
    name: "change a teammate's join_date (payroll pro-ration)",
    run: (tx, f) =>
      tx`UPDATE public.employees SET join_date = '2000-01-01' WHERE id = ${f.teammateEmployeeId}`,
  },
  {
    name: "zero a teammate's notice period (F&F recovery)",
    run: (tx, f) =>
      tx`UPDATE public.employees SET notice_period_days = 0 WHERE id = ${f.teammateEmployeeId}`,
  },
  {
    name: "set a teammate's skip-level manager to self (approval routing)",
    run: (tx, f) =>
      tx`UPDATE public.employees SET skip_level_manager_id = ${f.employeeId} WHERE id = ${f.teammateEmployeeId}`,
  },
  {
    name: "set a teammate's reporting manager to self (approval routing)",
    run: (tx, f) =>
      tx`UPDATE public.employees SET reporting_manager_id = ${f.employeeId} WHERE id = ${f.teammateEmployeeId}`,
  },
  {
    name: "move self to another team",
    run: (tx, f) =>
      tx`UPDATE public.employees SET team_id = ${f.otherTeamId} WHERE id = ${f.employeeId}`,
  },
  {
    name: "delete a teammate's employee record",
    run: (tx, f) =>
      tx`DELETE FROM public.employees WHERE id = ${f.teammateEmployeeId}`,
  },
  {
    name: "insert an employee into own team",
    run: (tx, f) =>
      tx`INSERT INTO public.employees (name, email, team_id) VALUES ('X', 'x@example.test', ${f.teamId})`,
  },
  {
    name: "change a teammate's shift times (recorded exception: manager)",
    run: (tx, f) =>
      tx`UPDATE public.employees SET shift_start_time = '10:00' WHERE id = ${f.teammateEmployeeId}`,
    // The HR work-hours dashboard writes these two columns from the browser; the row policy lets a
    // team's manager do the same for their own people. Judged acceptable: it affects no pay figure.
    allowed: ["manager"],
  },
  {
    name: "change an attendance code's payroll treatment",
    run: (tx, f) =>
      tx`UPDATE public.attendance_codes SET payroll_treatment = 'paid_working' WHERE id = ${f.attendanceCodeId}`,
  },
  {
    name: "delete the audit trail",
    run: (tx) => tx`DELETE FROM public.audit_logs`,
  },
  {
    name: "overwrite a cron secret",
    run: (tx) => tx`UPDATE public.cron_secrets SET token = 'x'`,
  },
];

async function attempt(persona: Persona, attack: Attack): Promise<Outcome> {
  try {
    const count = await asRole(
      "authenticated",
      async (tx, f) => (await attack.run(tx, f)).count,
      { persona },
    );
    return count > 0 ? "applied" : "blocked";
  } catch (err: any) {
    // Refusals surface as a permission error or an RLS violation; anything else is a broken
    // test (bad SQL, missing fixture) and must fail loudly rather than count as "blocked".
    if (/permission denied|row-level security/i.test(err.message)) {
      return "blocked";
    }
    throw err;
  }
}

const PERSONAS: Persona[] = ["employee", "team_lead", "manager"];

describe.skipIf(!testDbUrl)("real Postgres: hostile writes are refused", () => {
  for (const attack of ATTACKS) {
    for (const persona of PERSONAS) {
      const expected: Outcome = attack.allowed?.includes(persona)
        ? "applied"
        : "blocked";
      test(`${persona} — ${attack.name}: ${expected}`, async () => {
        expect(await attempt(persona, attack)).toBe(expected);
      });
    }
  }
});
