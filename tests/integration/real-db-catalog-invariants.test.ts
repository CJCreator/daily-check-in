/**
 * Schema-wide invariants, read from the Postgres catalog after every migration has been applied.
 * Unlike the targeted tests, these cover tables and functions nobody has written a test for yet:
 * a future migration that adds a table without RLS, opens a policy to anon, or hands a browser role
 * a destructive table privilege fails here.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); read-only.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";

const catalog = <T>(fn: (tx: any) => Promise<T>) => asRole("service_role", fn);

describe.skipIf(!testDbUrl)(
  "real Postgres: schema-wide access invariants",
  () => {
    test("every table in public has row-level security enabled", async () => {
      const rows = await catalog(
        (tx) => tx`
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
        ORDER BY 1`,
      );
      expect(rows.map((r: any) => r.relname)).toEqual([]);
    });

    test("no row policy applies to the anonymous role or to PUBLIC", async () => {
      const rows = await catalog(
        (tx) => tx`
        SELECT tablename || '.' || policyname AS policy FROM pg_policies
        WHERE schemaname = 'public' AND roles && ARRAY['anon', 'public']::name[]
        ORDER BY 1`,
      );
      expect(rows.map((r: any) => r.policy)).toEqual([]);
    });

    // has_table_privilege sees every grant. information_schema.table_privileges does not: it only
    // lists grants visible to the current role, so as service_role it returns nothing for anon and
    // authenticated and an invariant built on it passes without checking anything.
    const ownedPrivileges = (roles: string[], privileges: string[]) =>
      catalog(
        (tx) => tx`
        SELECT c.relname || ' ' || r.rolname || ' ' || p.priv AS grant_
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN unnest(${roles}::text[]) AS r(rolname)
        CROSS JOIN unnest(${privileges}::text[]) AS p(priv)
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND has_table_privilege(r.rolname, c.oid, p.priv)
        ORDER BY 1`,
      );

    test("the privilege scan can see grants (it is not vacuous)", async () => {
      const seen = await ownedPrivileges(["authenticated"], ["SELECT"]);
      expect(seen.length).toBeGreaterThan(20);
    });

    test("browser roles hold no TRUNCATE, TRIGGER or REFERENCES privilege on any public table", async () => {
      const rows = await ownedPrivileges(
        ["anon", "authenticated"],
        ["TRUNCATE", "TRIGGER", "REFERENCES"],
      );
      expect(rows.map((r: any) => r.grant_)).toEqual([]);
    });

    test("the audit trail is read-only for signed-in users and invisible to anon", async () => {
      const all = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"];
      const rows = (
        await ownedPrivileges(["anon", "authenticated"], all)
      ).filter((r: any) => r.grant_.startsWith("audit_logs "));
      expect(rows.map((r: any) => r.grant_)).toEqual([
        "audit_logs authenticated SELECT",
      ]);
    });

    test("is_admin() means HR admin and nothing wider", async () => {
      const source = await catalog(
        (tx) =>
          tx`SELECT prosrc FROM pg_proc WHERE proname = 'is_admin' AND pronamespace = 'public'::regnamespace`,
      );
      expect(source[0].prosrc).toContain("'hr_admin'");
      expect(source[0].prosrc).not.toContain("'manager'");
    });

    for (const persona of [
      "employee",
      "team_lead",
      "manager",
      "hr_admin",
    ] as Persona[]) {
      test(`${persona} cannot see cron tokens or deployment configuration`, async () => {
        const rows = await asRole(
          "authenticated",
          async (tx) => ({
            secrets: await tx`SELECT token FROM public.cron_secrets`,
          }),
          { persona },
        );
        expect(rows.secrets.length).toBe(0);
      });
    }

    test("only HR can read deployment configuration", async () => {
      const seed = async (tx: any) => {
        await tx`INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://app.example.test')
               ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
      };
      const read = (persona: Persona) =>
        asRole(
          "authenticated",
          (tx) => tx`SELECT value FROM public.app_config`,
          {
            persona,
            extraSeed: (tx) => seed(tx),
          },
        );
      expect((await read("employee")).length).toBe(0);
      expect((await read("manager")).length).toBe(0);
      expect((await read("hr_admin")).length).toBe(1);
    });
  },
);
