/**
 * Role x write matrix against a real Postgres (TEST_DATABASE_URL). For each hostile write, an
 * employee, a team lead and a manager on the fixture team try it through the data API's role
 * (`authenticated`, RLS on). Every write must be refused — by a missing privilege, an RLS check,
 * or by matching no rows. There are no exceptions: the shift-time exception ended with migration 0098,
 * which moved that write to the setEmployeeShift server function.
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
import type { Sql } from "postgres";
import { skipWithoutDb } from "./skip-guard";

type Row = Record<string, unknown>;

type Outcome = "blocked" | "applied";
type Attack = {
  name: string;
  run: (tx: Sql, f: Fixture) => Promise<{ count: number }>;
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
    name: "change a teammate's shift times (server function only since 0098)",
    run: (tx, f) =>
      tx`UPDATE public.employees SET shift_start_time = '10:00' WHERE id = ${f.teammateEmployeeId}`,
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
    const count = await asRole<number>(
      "authenticated",
      async (tx, f) => (await attack.run(tx, f)).count,
      { persona },
    );
    return count > 0 ? "applied" : "blocked";
  } catch (err: unknown) {
    // Refusals surface as a permission error or an RLS violation; anything else is a broken
    // test (bad SQL, missing fixture) and must fail loudly rather than count as "blocked".
    const message = err instanceof Error ? err.message : "";
    if (/permission denied|row-level security/i.test(message)) {
      return "blocked";
    }
    throw err;
  }
}

const PERSONAS: Persona[] = ["employee", "team_lead", "manager"];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: hostile writes are refused",
  () => {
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
  },
);

/**
 * REM-041 (DB-08, DB-22): the grant matrix is pinned as code. The browser writes one column of one table
 * directly (notifications.read_at, src/lib/notifications.ts); every other write goes through a server function
 * with the service role. If a later migration grants another write, this test names it.
 */
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: the write grant matrix is pinned",
  () => {
    test("anon and authenticated hold no INSERT/UPDATE/DELETE except notifications.read_at", async () => {
      const grants = await asRole<string[]>("owner", async (tx) => {
        const tables = await tx`
        SELECT r.rolname AS role, c.relname AS tbl, p.priv AS priv, '' AS col
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
        CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE')) AS p(priv)
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND has_table_privilege(r.rolname, c.oid, p.priv)`;
        const columns = await tx`
        SELECT r.rolname AS role, c.relname AS tbl, acl.privilege_type AS priv, att.attname AS col
        FROM pg_attribute att
        JOIN pg_class c ON c.oid = att.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(att.attacl) AS acl
        JOIN pg_roles r ON r.oid = acl.grantee
        WHERE n.nspname = 'public' AND r.rolname IN ('anon', 'authenticated')
          AND acl.privilege_type IN ('INSERT', 'UPDATE')`;
        return [...tables, ...columns].map(
          (g: {
            role: string;
            tbl: string;
            col: string | null;
            priv: string;
          }) => `${g.role} ${g.tbl}${g.col ? `(${g.col})` : ""} ${g.priv}`,
        );
      });
      expect([...new Set(grants)].sort()).toEqual([
        "authenticated notifications(read_at) UPDATE",
      ]);
    });

    test("the only permissive non-SELECT policy is the owner's own-notifications update", async () => {
      const policies = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT tablename, policyname FROM pg_policies
        WHERE schemaname = 'public' AND cmd <> 'SELECT' AND permissive = 'PERMISSIVE'
        ORDER BY 1, 2`,
      );
      expect(
        policies.map((p: Row) => `${p.tablename}: ${p.policyname}`),
      ).toEqual(["notifications: own notifications updatable"]);
    });

    // A restrictive policy can only narrow access. Which tables carry it is pinned in
    // real-db-two-step.test.ts.
    test("the only restrictive policy is the two-step rule", async () => {
      const policies = await asRole<Row[]>(
        "owner",
        (tx) => tx`
        SELECT DISTINCT policyname FROM pg_policies
        WHERE schemaname = 'public' AND permissive = 'RESTRICTIVE'
        ORDER BY 1`,
      );
      expect(policies.map((p: Row) => p["policyname"])).toEqual([
        "two-step sign-in required",
      ]);
    });
  },
);

/**
 * REM-041 (DB-18): the employees DELETE guard. A hard delete is refused while a history row still points at the
 * employee, and allowed when nothing does.
 */
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: deleting an employee keeps history",
  () => {
    test("an employee with payroll history cannot be hard-deleted, even by the service role", async () => {
      await expect(
        asRole(
          "service_role",
          (tx, f) =>
            tx`DELETE FROM public.employees WHERE id = ${f.teammateEmployeeId}`,
        ),
      ).rejects.toThrow(/still referenced by .* offboard the employee instead/);
    });

    test("an employee with no history can still be deleted", async () => {
      const deleted = await asRole<Row[]>("service_role", async (tx) => {
        const [{ id }] = await tx`
        INSERT INTO public.employees (name, email) VALUES ('Guard Probe', 'guard-probe@example.test')
        RETURNING id`;
        return tx`DELETE FROM public.employees WHERE id = ${id} RETURNING id`;
      });
      expect(deleted.length).toBe(1);
    });
  },
);
