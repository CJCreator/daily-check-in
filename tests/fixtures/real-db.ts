/**
 * Helpers for tests that run against a real Postgres (TEST_DATABASE_URL) instead of the
 * in-memory stand-in. Each call opens its own transaction, seeds the rows it needs, drops
 * to the requested database role with the JWT claims Supabase would set, runs the callback,
 * and rolls everything back — so tests are independent and leave nothing behind.
 *
 * The connection must be able to `SET ROLE` to authenticated / anon / service_role and to
 * insert into auth.users (a superuser, or supabase_admin on a Supabase image).
 */
export const testDbUrl = process.env["TEST_DATABASE_URL"];

/** `owner` stays as the connection's own role (no SET ROLE): for reading catalogs and cron.job. */
export type DbRole = "authenticated" | "anon" | "service_role" | "owner";

/** Who the signed-in user is. `employee` holds no role and leads/manages nothing. */
export type Persona = "employee" | "team_lead" | "manager" | "hr_admin";

export type Fixture = {
  /** A signed-in employee with no privileged role. */
  userId: string;
  employeeId: string;
  teamId: string;
  /** A colleague on a different team whose salary and tax identifiers are populated. */
  colleagueEmployeeId: string;
  colleagueSalary: number;
  /** The colleague's PAN, unique per fixture so tests work against a database that already has people in it. */
  colleaguePan: string;
  /** The team the colleague belongs to (not the user's own). */
  otherTeamId: string;
  /** Someone on the user's own team, with salary set. */
  teammateEmployeeId: string;
  /** Rows a hostile write would target. */
  leaveBalanceId: string;
  leaveRequestId: string;
  payrollRunId: string;
  payslipId: string;
  salaryRuleId: string;
  attendanceCodeId: string;
};

class Rollback extends Error {}

export async function asRole<T>(
  role: DbRole,
  fn: (tx: any, fixture: Fixture) => Promise<T>,
  options: {
    hrAdmin?: boolean;
    persona?: Persona;
    /** Extra rows to plant, as the connection owner, before dropping to the requested role. */
    extraSeed?: (tx: any, fixture: Fixture) => Promise<void>;
  } = {},
): Promise<T> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
  let result!: T;
  try {
    await sql
      .begin(async (tx: any) => {
        // The auth.users trigger promotes the very first sign-up to HR admin when no roles
        // exist yet. Suppress triggers while seeding so fixtures are exactly what we insert,
        // then restore them so the assertions run against real database behaviour.
        await tx`SET LOCAL session_replication_role = replica`;
        const persona: Persona =
          options.persona ?? (options.hrAdmin ? "hr_admin" : "employee");
        const fixture = await seed(tx, persona);
        await options.extraSeed?.(tx, fixture);
        await tx`SET LOCAL session_replication_role = origin`;
        // PostgREST sets both; some Supabase images' auth.uid() reads only the legacy
        // `request.jwt.claim.sub`, and a NULL uid would make every RLS check pass vacuously.
        await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: fixture.userId, role, aal: "aal2" })}, true)`;
        await tx`SELECT set_config('request.jwt.claim.sub', ${fixture.userId}, true)`;
        if (role !== "owner") await tx.unsafe(`SET LOCAL ROLE ${role}`);
        result = await fn(tx, fixture);
        throw new Rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Rollback)) throw err;
      });
  } finally {
    await sql.end();
  }
  return result;
}

async function seed(tx: any, persona: Persona): Promise<Fixture> {
  const [{ user_id }] =
    await tx`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'fixture@example.test') RETURNING id AS user_id`;
  const [{ team_id }] =
    await tx`INSERT INTO public.teams (name) VALUES ('Fixture Team') RETURNING id AS team_id`;
  const [{ other_team_id }] =
    await tx`INSERT INTO public.teams (name) VALUES ('Other Fixture Team') RETURNING id AS other_team_id`;
  const [{ employee_id }] = await tx`
    INSERT INTO public.employees (user_id, name, email, team_id)
    VALUES (${user_id}, 'Fixture Employee', ${`fixture-${user_id}@example.test`}, ${team_id})
    RETURNING id AS employee_id`;

  const colleagueSalary = 987654;
  const digits = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
  const letters = (n: number) =>
    Array.from({ length: n }, () =>
      String.fromCharCode(65 + Math.floor(Math.random() * 26)),
    ).join("");
  // Formats are enforced by check constraints; the unique indexes mean fixed values would collide.
  const colleaguePan = `${letters(5)}${digits(4)}${letters(1)}`;
  const [{ colleague_id }] = await tx`
    INSERT INTO public.employees (name, email, team_id, base_salary, pan, uan, esi_number, monthly_tds)
    VALUES ('Fixture Colleague', ${`colleague-${user_id}@example.test`}, ${other_team_id},
            ${colleagueSalary}, ${colleaguePan}, ${digits(12)}, ${digits(17)}, 5000)
    RETURNING id AS colleague_id`;
  const [{ teammate_id }] = await tx`
    INSERT INTO public.employees (name, email, team_id, base_salary)
    VALUES ('Fixture Teammate', ${`teammate-${user_id}@example.test`}, ${team_id}, 55000)
    RETURNING id AS teammate_id`;

  if (persona === "hr_admin") {
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${user_id}, 'hr_admin')`;
  } else if (persona === "team_lead") {
    await tx`UPDATE public.teams SET lead_employee_id = ${employee_id} WHERE id = ${team_id}`;
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${user_id}, 'team_lead')`;
  } else if (persona === "manager") {
    await tx`INSERT INTO public.manager_teams (manager_employee_id, team_id) VALUES (${employee_id}, ${team_id})`;
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${user_id}, 'manager')`;
  }

  // Rows a hostile write would target. `attendance_codes` and `salary_rules` are seeded by the
  // migrations themselves; the rest belong to the fixture people.
  const [{ code_id }] =
    await tx`SELECT id AS code_id FROM public.attendance_codes WHERE short_code = 'CL'`;
  const [{ rule_id }] =
    await tx`SELECT id AS rule_id FROM public.salary_rules WHERE team_id IS NULL LIMIT 1`;
  const [{ balance_id }] = await tx`
    INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days)
    VALUES (${employee_id}, 2026, ${code_id}, 1) RETURNING id AS balance_id`;
  const [{ request_id }] = await tx`
    INSERT INTO public.leave_requests (employee_id, code_id, date, status)
    VALUES (${employee_id}, ${code_id}, '2026-09-01', 'pending') RETURNING id AS request_id`;
  const [{ run_id }] = await tx`
    INSERT INTO public.payroll_runs (period_start, period_end, status)
    VALUES ('2031-01-01', '2031-01-31', 'draft') RETURNING id AS run_id`;
  const [{ payslip_id }] = await tx`
    INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
    VALUES (${run_id}, ${teammate_id}, '2031-01-01', '2031-01-31') RETURNING id AS payslip_id`;

  return {
    userId: user_id,
    employeeId: employee_id,
    teamId: team_id,
    colleagueEmployeeId: colleague_id,
    colleagueSalary,
    colleaguePan,
    otherTeamId: other_team_id,
    teammateEmployeeId: teammate_id,
    leaveBalanceId: balance_id,
    leaveRequestId: request_id,
    payrollRunId: run_id,
    payslipId: payslip_id,
    salaryRuleId: rule_id,
    attendanceCodeId: code_id,
  };
}
