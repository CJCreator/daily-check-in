/**
 * Audit finding N4 / ADR 0005 addendum: the `handle_new_user()` trigger on auth.users decides who
 * may have an account. These tests pin its three behaviours against a real Postgres:
 *
 *  1. Once any role exists, a stranger's sign-up is refused ("Sign-ups are closed").
 *  2. A person HR has already onboarded is linked to their employee record and gets no role.
 *  3. Only while `user_roles` is empty does the first sign-up become HR admin (the bootstrap).
 *
 * Runs only when TEST_DATABASE_URL is set; every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";

describe.skipIf(!testDbUrl)("real Postgres: account creation trigger", () => {
  test("a stranger cannot create an account once roles exist", async () => {
    await expect(
      asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          await tx`INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), 'stranger@example.test')`;
        },
        { hrAdmin: true },
      ),
    ).rejects.toThrow(/Sign-ups are closed/);
  });

  test("an onboarded person is linked to their employee record and gains no role", async () => {
    const { linked, roles } = await asRole(
      "authenticated",
      async (tx) => {
        await tx.unsafe("RESET ROLE");
        await tx`INSERT INTO public.employees (name, email, status)
                 VALUES ('Invited Person', 'invited@example.test', 'pending')`;
        const [{ id }] = await tx`INSERT INTO auth.users (id, email)
                 VALUES (gen_random_uuid(), 'invited@example.test') RETURNING id`;
        const [emp] =
          await tx`SELECT user_id FROM public.employees WHERE email = 'invited@example.test'`;
        const roles =
          await tx`SELECT role FROM public.user_roles WHERE user_id = ${id}`;
        return { linked: emp.user_id === id, roles };
      },
      { hrAdmin: true },
    );
    expect(linked).toBe(true);
    expect(roles.length).toBe(0);
  });

  test("bootstrap: with no roles at all, the first sign-up becomes HR admin", async () => {
    const roles = await asRole("authenticated", async (tx) => {
      await tx.unsafe("RESET ROLE");
      // Empty user_roles inside this (rolled-back) transaction, whatever the database holds.
      await tx`SET LOCAL session_replication_role = replica`;
      await tx`DELETE FROM public.user_roles`;
      await tx`SET LOCAL session_replication_role = origin`;
      const [{ n }] =
        await tx`SELECT count(*)::int AS n FROM public.user_roles`;
      expect(n).toBe(0);
      const [{ id }] = await tx`INSERT INTO auth.users (id, email)
               VALUES (gen_random_uuid(), 'first@example.test') RETURNING id`;
      return tx`SELECT role FROM public.user_roles WHERE user_id = ${id}`;
    });
    expect(roles.map((r: any) => r.role)).toEqual(["hr_admin"]);
  });
});
