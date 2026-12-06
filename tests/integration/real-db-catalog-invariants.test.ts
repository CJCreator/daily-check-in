/**
 * Schema-wide invariants, read from the Postgres catalog after every migration has been applied.
 * Unlike the targeted tests, these cover tables and functions nobody has written a test for yet:
 * a future migration that adds a table without RLS, opens a policy to anon, or hands a browser role
 * a destructive table privilege fails here.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); read-only.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** One row of a raw catalog query; callers narrow the fields they read. */
type Row = Record<string, unknown>;

/** The postgres.js transaction handle that asRole passes to each callback. */
type Tx = postgres.TransactionSql;

const catalog = (fn: (tx: Tx) => Promise<Row[]>) => asRole("service_role", fn);

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: schema-wide access invariants",
  () => {
    test("every table in public has row-level security enabled", async () => {
      const rows = await catalog(
        (tx) => tx`
        SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
        ORDER BY 1`,
      );
      expect(rows.map((r) => r.relname)).toEqual([]);
    });

    test("no row policy applies to the anonymous role or to PUBLIC", async () => {
      const rows = await catalog(
        (tx) => tx`
        SELECT tablename || '.' || policyname AS policy FROM pg_policies
        WHERE schemaname = 'public' AND roles && ARRAY['anon', 'public']::name[]
        ORDER BY 1`,
      );
      expect(rows.map((r) => r.policy)).toEqual([]);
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
      expect(rows.map((r) => r.grant_)).toEqual([]);
    });

    test("the audit trail is read-only for signed-in users and invisible to anon", async () => {
      const all = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"];
      const rows = (
        await ownedPrivileges(["anon", "authenticated"], all)
      ).filter((r) => String(r.grant_).startsWith("audit_logs "));
      expect(rows.map((r) => r.grant_)).toEqual([
        "audit_logs authenticated SELECT",
      ]);
    });

    test("has_org_permission() answers only for company-wide grants", async () => {
      const source = await catalog(
        (tx) =>
          tx`SELECT prosrc FROM pg_proc WHERE proname = 'has_org_permission' AND pronamespace = 'public'::regnamespace`,
      );
      expect(source[0].prosrc).toContain("rp.scope = 'org'");
    });

    for (const persona of [
      "employee",
      "team_lead",
      "manager",
      "hr_admin",
    ] as Persona[]) {
      test(`${persona} cannot see cron tokens or deployment configuration`, async () => {
        // Refused outright (no table privilege) or filtered to no rows: both mean the token is not visible.
        const outcome = await asRole(
          "authenticated",
          (tx) => tx`SELECT token FROM public.cron_secrets`,
          { persona },
        ).then(
          (rows) => ({ rows: (rows as unknown[]).length }),
          (e: Error) => ({ denied: e.message }),
        );
        if ("denied" in outcome)
          expect(outcome.denied).toMatch(/permission denied/);
        else expect(outcome.rows).toBe(0);
      });
    }

    test("only HR can read deployment configuration", async () => {
      const seed = async (tx: Tx) => {
        await tx`INSERT INTO public.app_config (key, value) VALUES ('app_base_url', 'https://app.example.test')
               ON CONFLICT (key) DO UPDATE SET value = excluded.value`;
      };
      const read = (persona: Persona) =>
        asRole<Row[]>(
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
