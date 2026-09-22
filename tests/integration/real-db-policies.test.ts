/**
 * Access-control tests that do NOT use the in-memory stand-in.
 *
 *  1. Always runs: reads the real migration SQL and the browser data layer, so a policy that
 *     re-opens team structure or tax identifiers to every signed-in user fails the build.
 *  2. Runs when TEST_DATABASE_URL points at a Postgres with all migrations applied: executes
 *     real queries as a plain employee (role `authenticated`, RLS on) and checks what comes back.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const migrationsDir = join(root, "drizzle", "migrations");

const migrations = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort()
  .map((f) => ({ file: f, sql: readFileSync(join(migrationsDir, f), "utf8") }));

/** Every `CREATE POLICY ... ON public.<table> FOR SELECT ... USING (true)` in order. */
function openSelectPolicies(table: string) {
  const re = new RegExp(
    `CREATE POLICY\\s+"([^"]+)"\\s+ON\\s+public\\.${table}\\s+FOR SELECT\\s+TO authenticated\\s+USING\\s*\\(\\s*true\\s*\\)`,
    "gi",
  );
  const found: { file: string; name: string; index: number }[] = [];
  migrations.forEach((m, index) => {
    for (const match of m.sql.matchAll(re))
      found.push({ file: m.file, name: match[1]!, index });
  });
  return found;
}

function dropped(name: string, table: string): number {
  return migrations.findIndex((m) =>
    new RegExp(
      `DROP POLICY IF EXISTS\\s+"${name}"\\s+ON\\s+public\\.${table}`,
      "i",
    ).test(m.sql),
  );
}

describe("migrations: sensitive tables are not open to every signed-in user", () => {
  for (const table of ["teams", "manager_teams"]) {
    test(`${table}: no USING (true) SELECT policy survives`, () => {
      for (const policy of openSelectPolicies(table)) {
        const droppedAt = migrations.findIndex(
          (m, i) =>
            i > policy.index &&
            new RegExp(
              `DROP POLICY IF EXISTS\\s+"${policy.name}"\\s+ON\\s+public\\.${table}`,
              "i",
            ).test(m.sql),
        );
        expect(
          droppedAt,
          `"${policy.name}" on ${table} (from ${policy.file}) is never dropped`,
        ).toBeGreaterThan(-1);
      }
      expect(
        dropped("teams readable by authenticated", "teams"),
      ).toBeGreaterThan(-1);
    });
  }

  test("browser role cannot select tax identifiers from company_profile", () => {
    const sql = migrations.map((m) => m.sql).join("\n");
    expect(sql).toMatch(
      /REVOKE SELECT ON public\.company_profile FROM authenticated/,
    );
    const grant =
      /GRANT SELECT \(([^)]*)\) ON public\.company_profile TO authenticated/i.exec(
        sql,
      );
    expect(grant).not.toBeNull();
    for (const col of ["gstin", "pan", "cin"]) {
      expect(grant![1]!.split(/[\s,]+/)).not.toContain(col);
    }
  });

  test("browser data layer never selects * from company_profile", () => {
    const data = readFileSync(join(root, "src", "lib", "data.ts"), "utf8");
    expect(data).not.toMatch(/from\("company_profile"\)\s*\.select\("\*"\)/);
  });
});

const dbUrl = process.env["TEST_DATABASE_URL"];

describe.skipIf(!dbUrl)(
  "live database: plain employee visibility (TEST_DATABASE_URL)",
  () => {
    async function asPlainEmployee<T>(
      fn: (sql: any) => Promise<T>,
    ): Promise<T> {
      const { default: postgres } = await import("postgres");
      const sql = postgres(dbUrl!, { max: 1 });
      try {
        return await sql.begin(async (tx: any) => {
          const [emp] = await tx`
          SELECT e.user_id FROM public.employees e
          WHERE e.user_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = e.user_id AND r.role IN ('hr_admin','manager'))
            AND NOT EXISTS (SELECT 1 FROM public.manager_teams mt WHERE mt.manager_employee_id = e.id)
            AND NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.lead_employee_id = e.id)
          LIMIT 1`;
          if (!emp)
            throw new Error("No plain employee found in the test database");
          await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: emp.user_id, role: "authenticated" })}, true)`;
          await tx`SET LOCAL ROLE authenticated`;
          return fn(tx);
        });
      } finally {
        await sql.end();
      }
    }

    test("tax identifiers are refused", async () => {
      await expect(
        asPlainEmployee(
          (tx) => tx`SELECT gstin, pan, cin FROM public.company_profile`,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("only their own team is listed, and no other team's managers", async () => {
      const { teams, links, own } = await asPlainEmployee(async (tx) => ({
        teams: await tx`SELECT id FROM public.teams`,
        links: await tx`SELECT team_id FROM public.manager_teams`,
        own: await tx`SELECT team_id FROM public.employees WHERE user_id = auth.uid()`,
      }));
      const ownTeams = new Set(own.map((r: any) => r.team_id));
      for (const t of teams) expect(ownTeams.has(t.id)).toBe(true);
      for (const l of links) expect(ownTeams.has(l.team_id)).toBe(true);
    });
  },
);
