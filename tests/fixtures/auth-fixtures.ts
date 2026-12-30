/**
 * Auth Fixtures (Specification 3).
 *
 * Provides pre-authenticated sessions for one user per role:
 * - Employee (Aarav Sharma)
 * - Team Lead (Priya Patel)
 * - Manager (Rajesh Iyer)
 * - Skip-Level Manager (Sunita Verma)
 * - HR/Admin (Kiran Deshmukh)
 * - Dual Role (Vikram Malhotra - Manager + Team Lead)
 *
 * Sessions contain valid JWT payload claims, mock headers, and user contexts
 * reusable across tests without executing the UI login flow each time.
 *
 * Password sign-in (asUser, Supabase branch) requires the environment variable
 * E2E_DEMO_PASSWORD. Set it to the demo password printed by
 * scripts/seed-company.ts ("Demo Password (shown once)") for the run that
 * created the accounts. The password is generated per seed run and is never
 * stored in the repository, so no password default exists here. Accounts that
 * already existed before a re-seed keep their earlier password.
 */

import { TEST_IDS } from "./seed";
import type { TestUserSession } from "./test-db";

/**
 * HR and Admin sessions carry `aal: "aal2"`: migration 0141 refuses HR/Admin RPCs on a
 * password-only (aal1) token. Everyone else stays aal1, like a real employee sign-in.
 */
function createMockJwt(
  sub: string,
  role: string,
  email: string,
  aal: "aal1" | "aal2" = "aal1",
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      role,
      email,
      aal,
      exp: Math.floor(Date.now() / 1000) + 3600 * 24 * 7, // 7 days
      iat: Math.floor(Date.now() / 1000),
      iss: "supabase",
    }),
  ).toString("base64url");
  const signature = Buffer.from("mock_test_signature").toString("base64url");
  return `${header}.${payload}.${signature}`;
}

export const AUTH_FIXTURES: Record<
  | "employee"
  | "teamLead"
  | "manager"
  | "skipLevelManager"
  | "hrAdmin"
  | "dualRole"
  | "admin",
  TestUserSession
> = {
  employee: {
    userId: TEST_IDS.users.employee,
    employeeId: TEST_IDS.employees.employee,
    role: "employee",
    name: "Aarav Sharma",
    email: "aarav.employee@company.test",
    teamId: TEST_IDS.teams.withLead,
    token: createMockJwt(
      TEST_IDS.users.employee,
      "employee",
      "aarav.employee@company.test",
    ),
  },
  teamLead: {
    userId: TEST_IDS.users.teamLead,
    employeeId: TEST_IDS.employees.teamLead,
    role: "team_lead",
    name: "Priya Patel",
    email: "priya.lead@company.test",
    teamId: TEST_IDS.teams.withLead,
    token: createMockJwt(
      TEST_IDS.users.teamLead,
      "team_lead",
      "priya.lead@company.test",
    ),
  },
  manager: {
    userId: TEST_IDS.users.manager,
    employeeId: TEST_IDS.employees.manager,
    role: "manager",
    name: "Rajesh Iyer",
    email: "rajesh.manager@company.test",
    teamId: TEST_IDS.teams.coveredByManager,
    token: createMockJwt(
      TEST_IDS.users.manager,
      "manager",
      "rajesh.manager@company.test",
    ),
  },
  skipLevelManager: {
    userId: TEST_IDS.users.skipLevelManager,
    employeeId: TEST_IDS.employees.skipLevelManager,
    role: "manager",
    name: "Sunita Verma",
    email: "sunita.skip@company.test",
    teamId: TEST_IDS.teams.coveredByManager,
    token: createMockJwt(
      TEST_IDS.users.skipLevelManager,
      "manager",
      "sunita.skip@company.test",
    ),
  },
  hrAdmin: {
    userId: TEST_IDS.users.hrAdmin,
    employeeId: TEST_IDS.employees.hrAdmin,
    role: "hr_admin",
    name: "Kiran Deshmukh",
    email: "kiran.hr@company.test",
    teamId: null,
    token: createMockJwt(
      TEST_IDS.users.hrAdmin,
      "hr_admin",
      "kiran.hr@company.test",
      "aal2",
    ),
  },
  admin: {
    userId: TEST_IDS.users.hrAdmin,
    employeeId: TEST_IDS.employees.hrAdmin,
    role: "admin",
    name: "Kiran Deshmukh",
    email: "kiran.hr@company.test",
    teamId: null,
    token: createMockJwt(
      TEST_IDS.users.hrAdmin,
      "admin",
      "kiran.hr@company.test",
      "aal2",
    ),
  },
  dualRole: {
    userId: TEST_IDS.users.dualRole,
    employeeId: TEST_IDS.employees.dualRole,
    role: "manager", // also has team_lead in user_roles
    name: "Vikram Malhotra",
    email: "vikram.dual@company.test",
    teamId: TEST_IDS.teams.withLead,
    token: createMockJwt(
      TEST_IDS.users.dualRole,
      "manager",
      "vikram.dual@company.test",
    ),
  },
};

/**
 * Returns mock HTTP authorization headers for a given session.
 */
export function getAuthHeaders(session: TestUserSession): HeadersInit {
  return {
    Authorization: `Bearer ${session.token}`,
    "Content-Type": "application/json",
  };
}

export const E2E_DEMO_PASSWORD_ENV = "E2E_DEMO_PASSWORD";

/**
 * Reads the e2e demo password from E2E_DEMO_PASSWORD. Throws when the variable
 * is unset or blank. The value is never included in the error message.
 */
export function getE2EDemoPassword(): string {
  const value = process.env[E2E_DEMO_PASSWORD_ENV]?.trim();
  if (!value) {
    throw new Error(
      `${E2E_DEMO_PASSWORD_ENV} is not set. Export it with the "Demo Password (shown once)" value printed by scripts/seed-company.ts before running password sign-in helpers (asUser).`,
    );
  }
  return value;
}

/**
 * Returns an authenticated Supabase client (or InMemoryTestDatabase client)
 * scoped to the specified user by email (F70).
 */
export async function asUser(
  email: string,
  dbInstance?: import("./test-db").InMemoryTestDatabase,
) {
  if (dbInstance) {
    const emp = dbInstance.tables.employees.find(
      (e) => e.email?.toLowerCase() === email.toLowerCase(),
    );
    if (!emp) {
      throw new Error(
        `asUser: Employee with email ${email} not found in test database`,
      );
    }
    const roleRow = dbInstance.tables.user_roles.find(
      (r) => r.user_id === emp.user_id,
    );
    const session: TestUserSession = {
      userId: emp.user_id,
      employeeId: emp.id,
      role: roleRow?.role ?? "employee",
      name: emp.name,
      email: emp.email,
      teamId: emp.team_id ?? null,
      token: createMockJwt(emp.user_id, roleRow?.role ?? "employee", emp.email),
    };
    return dbInstance.createClient(session);
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anonKey =
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY;

  if (supabaseUrl && anonKey) {
    const password = getE2EDemoPassword();
    const { createClient } = await import("@supabase/supabase-js");
    const client = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      throw new Error(
        `asUser: Failed to sign in as ${email}: ${error.message}`,
      );
    }
    return client;
  }

  throw new Error(
    "asUser requires either an InMemoryTestDatabase or SUPABASE_URL + ANON_KEY environment variables.",
  );
}
