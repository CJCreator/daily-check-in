/**
 * Two-step sign-in inside the database (0162): a password-only HR or Admin session reads only
 * what it needs to finish signing in.
 */
import { describe, expect, test } from "bun:test";

import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

async function signInLevel(tx: any, f: Fixture, aal: "aal1" | "aal2") {
  const claims = JSON.stringify({ sub: f.userId, role: "authenticated", aal });
  await tx`SELECT set_config('request.jwt.claims', ${claims}, true)`;
}

async function visible(tx: any, f: Fixture) {
  const count = async (rows: Promise<unknown[]>) => (await rows).length;
  return {
    colleague: await count(
      tx`SELECT id FROM public.employees WHERE id = ${f.colleagueEmployeeId}`,
    ),
    ownProfile: await count(
      tx`SELECT id FROM public.employees WHERE id = ${f.employeeId}`,
    ),
    ownRoles: await count(
      tx`SELECT role FROM public.user_roles WHERE user_id = ${f.userId}`,
    ),
    payslip: await count(
      tx`SELECT id FROM public.payslips WHERE id = ${f.payslipId}`,
    ),
    ownLeave: await count(
      tx`SELECT id FROM public.leave_requests WHERE id = ${f.leaveRequestId}`,
    ),
  };
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: two-step sign-in",
  () => {
    test("password-only HR sees only their own profile and roles", async () => {
      const seen = await asRole(
        "authenticated",
        async (tx, f) => {
          await signInLevel(tx, f, "aal1");
          return visible(tx, f);
        },
        { persona: "hr_admin" },
      );
      expect(seen).toEqual({
        colleague: 0,
        ownProfile: 1,
        ownRoles: 1,
        payslip: 0,
        ownLeave: 0,
      });
    });

    test("HR who passed the code sees what they saw before", async () => {
      const seen = await asRole("authenticated", visible, {
        persona: "hr_admin",
      });
      expect(seen).toEqual({
        colleague: 1,
        ownProfile: 1,
        ownRoles: 1,
        payslip: 1,
        ownLeave: 1,
      });
    });

    test("staff without a privileged role are not affected", async () => {
      const seen = await asRole("authenticated", async (tx, f) => {
        await signInLevel(tx, f, "aal1");
        return visible(tx, f);
      });
      expect(seen.ownProfile).toBe(1);
      expect(seen.ownLeave).toBe(1);
    });

    test("password-only HR cannot raise a correction request", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx, f) => {
            await signInLevel(tx, f, "aal1");
            await tx`SELECT public.request_regularization(${f.employeeId}, '2026-09-02', (SELECT id FROM public.attendance_codes WHERE short_code = 'P'), 'late')`;
          },
          { persona: "hr_admin" },
        ),
      ).rejects.toThrow("Two-Step Sign-In is required");
    });

    const logo = {
      persona: "hr_admin" as const,
      extraSeed: async (tx: any) => {
        await tx`GRANT SELECT, DELETE ON storage.objects TO authenticated`;
        await tx`INSERT INTO storage.buckets (id, name)
                 VALUES ('branding', 'branding') ON CONFLICT DO NOTHING`;
        await tx`INSERT INTO storage.objects (bucket_id, name)
                 VALUES ('branding', 'logo.png')`;
      },
    };
    const passwordOnly = (tx: any, userId: string) =>
      tx`SELECT set_config('request.jwt.claims',
           ${JSON.stringify({ sub: userId, role: "authenticated", aal: "aal1" })}, true)`;

    test("password-only HR can see the logo but not delete it", async () => {
      const [seen, removed] = await asRole(
        "authenticated",
        async (tx, f) => {
          await passwordOnly(tx, f.userId);
          await tx`SELECT set_config('storage.allow_delete_query', 'true', true)`;
          return [
            await tx`SELECT id FROM storage.objects WHERE name = 'logo.png'`,
            await tx`DELETE FROM storage.objects WHERE name = 'logo.png' RETURNING id`,
          ];
        },
        logo,
      );
      expect(seen).toHaveLength(1);
      expect(removed).toHaveLength(0);
    });

    test("every table signed-in users can reach carries the two-step rule", async () => {
      const missing = await asRole<{ relname: string }[]>(
        "owner",
        (tx) => tx`
          SELECT c.relname FROM pg_class c
          WHERE c.relnamespace = 'public'::regnamespace
            AND c.relkind IN ('r', 'p')
            AND c.relname <> 'company_profile'
            AND (has_any_column_privilege('authenticated', c.oid, 'SELECT')
              OR has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE'))
            AND NOT EXISTS (
              SELECT 1 FROM pg_policy p
              WHERE p.polrelid = c.oid AND NOT p.polpermissive
                AND p.polname = 'two-step sign-in required')
          ORDER BY 1`,
      );
      expect(missing.map((r) => r.relname)).toEqual([]);
    });
  },
);
