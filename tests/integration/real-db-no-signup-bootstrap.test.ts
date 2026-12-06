/**
 * ISS-17 / REQ-008 AC-7, migration 0115: there is no first-user bootstrap any more.
 *
 * Before 0115, while `public.user_roles` was empty, the `handle_new_user()` trigger on auth.users
 * made the first auth user an HR admin (creating an employee row for a stranger if needed), and
 * `signup_open()` told the sign-in page to offer "Create the admin account". These tests pin the
 * new behaviour against a real Postgres:
 *
 *  1. On an empty user_roles, the first auth user whose email matches an employee record is
 *     linked to it and receives no role at all.
 *  2. On an empty user_roles, a first auth user without an employee record is refused.
 *  3. `signup_open()` is false even when user_roles is empty.
 *  4. Linking a new auth user to an existing employee record by email (case-insensitive) still
 *     works, and grants no role.
 *
 * Runs only when TEST_DATABASE_URL is set. Every case runs inside one transaction that rolls
 * back (tests/fixtures/real-db.ts), so the emptied user_roles and the auth users created here are
 * never visible to other sessions and the seeded data is left untouched.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/**
 * Empties user_roles inside the fixture transaction, whatever the database holds. extraSeed runs
 * with triggers off, so the last-HR-admin guard does not refuse the delete; the transaction rolls
 * back at the end of the test.
 */
async function emptyUserRoles(tx: postgres.TransactionSql): Promise<void> {
  await tx`DELETE FROM public.user_roles`;
}

/** A per-run address, so concurrent runs never contend on the auth.users email index. */
function uniqueEmail(label: string): string {
  return `${label}-${crypto.randomUUID()}@example.test`;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: no sign-up bootstrap (migration 0115)",
  () => {
    test("on an empty user_roles, the first auth user with an employee record is linked and gains no role", async () => {
      const email = uniqueEmail("first-onboarded");
      const result = await asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          const [{ before }] =
            await tx`SELECT count(*)::int AS before FROM public.user_roles`;
          await tx`INSERT INTO public.employees (name, email, status)
                   VALUES ('First Onboarded', ${email}, 'pending')`;
          const [{ id }] = await tx`INSERT INTO auth.users (id, email)
                   VALUES (gen_random_uuid(), ${email}) RETURNING id`;
          const [emp] =
            await tx`SELECT user_id FROM public.employees WHERE email = ${email}`;
          const own =
            await tx`SELECT role FROM public.user_roles WHERE user_id = ${id}`;
          const [{ after }] =
            await tx`SELECT count(*)::int AS after FROM public.user_roles`;
          return {
            before,
            linked: emp.user_id === id,
            roles: own.map((r: { role: string }) => r["role"]),
            after,
          };
        },
        { extraSeed: emptyUserRoles },
      );
      expect(result.before).toBe(0);
      expect(result.linked).toBe(true);
      expect(result.roles).toEqual([]);
      expect(result.after).toBe(0);
    });

    test("on an empty user_roles, a first auth user without an employee record is refused", async () => {
      const email = uniqueEmail("first-stranger");
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await tx.unsafe("RESET ROLE");
            const [{ n }] =
              await tx`SELECT count(*)::int AS n FROM public.user_roles`;
            expect(n).toBe(0);
            await tx`INSERT INTO auth.users (id, email)
                     VALUES (gen_random_uuid(), ${email})`;
          },
          { extraSeed: emptyUserRoles },
        ),
      ).rejects.toThrow(/Sign-ups are closed/);
    });

    test("signup_open() is false even when user_roles is empty", async () => {
      const rows = await asRole(
        "anon",
        (tx) => tx`SELECT public.signup_open() AS open`,
        { extraSeed: emptyUserRoles },
      );
      expect((rows as { open: boolean }[]).map((r) => r.open)).toEqual([false]);
    });

    test("a new auth user is linked to a pending employee record by email, case-insensitively, and gains no role", async () => {
      const email = uniqueEmail("provisioned");
      const { linked, roles } = await asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          // Provisioned by HR, still pending, no login yet; stored with different casing. 0115 links
          // only pending rows, so an active row with no login is not claimed by a sign-up.
          await tx`INSERT INTO public.employees (name, email, status)
                   VALUES ('Provisioned Person', ${email.toUpperCase()}, 'pending')`;
          const [{ id }] = await tx`INSERT INTO auth.users (id, email)
                   VALUES (gen_random_uuid(), ${email}) RETURNING id`;
          const [emp] =
            await tx`SELECT user_id FROM public.employees WHERE lower(email) = ${email}`;
          const roles =
            await tx`SELECT role FROM public.user_roles WHERE user_id = ${id}`;
          return { linked: emp.user_id === id, roles };
        },
        { hrAdmin: true },
      );
      expect(linked).toBe(true);
      expect(roles.length).toBe(0);
    });
  },
);
