/**
 * Audit finding N4 / ADR 0005 addendum: the `handle_new_user()` trigger on auth.users decides who
 * may have an account. These tests pin its behaviours against a real Postgres:
 *
 *  1. A stranger's sign-up is refused ("Sign-ups are closed") while roles exist.
 *  2. A person HR has already onboarded (a PENDING, UNLINKED employee row) is linked to their
 *     employee record and gets no role.
 *  3. With `user_roles` empty a stranger is refused too, and nobody becomes HR admin. Migration
 *     0115 (ISS-17) removed the first-user bootstrap; the first admin of a fresh environment is
 *     created with scripts/grant-admin.ts (docs/runbooks/admin-recovery.md).
 *  4. (REM-013, DB-02 / DB-19) A sign-up never re-points an existing employee link, never links
 *     an active or already-linked row, and e-mail is unique case-insensitively.
 *
 * The real-database cases run only when TEST_DATABASE_URL is set; every case rolls back.
 * The migration-file checks at the bottom run everywhere.
 */
import { describe, expect, test } from "bun:test";
import type { TransactionSql } from "postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const SIGN_UP_SAVEPOINT = "sign_up_attempt";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: account creation trigger",
  () => {
    test("a stranger cannot create an account while roles exist", async () => {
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

    test("no bootstrap: with no roles at all, the first sign-up is refused and nobody becomes HR admin", async () => {
      const { refusal, rolesAfter, usersCreated } = await asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          // Empty user_roles inside this (rolled-back) transaction, whatever the database holds.
          await tx`SET LOCAL session_replication_role = replica`;
          await tx`DELETE FROM public.user_roles`;
          await tx`SET LOCAL session_replication_role = origin`;
          const [{ n }] =
            await tx`SELECT count(*)::int AS n FROM public.user_roles`;
          expect(n).toBe(0);
          // In a savepoint, so the transaction stays usable to inspect what the refusal left behind.
          const refusal: string | null = await tx
            .savepoint(async (sp: TransactionSql) => {
              await sp`INSERT INTO auth.users (id, email)
                     VALUES (gen_random_uuid(), 'first@example.test')`;
            })
            .then(
              () => null,
              (err: Error) => err.message,
            );
          const [{ rolesAfter }] =
            await tx`SELECT count(*)::int AS "rolesAfter" FROM public.user_roles`;
          const [{ usersCreated }] =
            await tx`SELECT count(*)::int AS "usersCreated" FROM auth.users WHERE email = 'first@example.test'`;
          return { refusal, rolesAfter, usersCreated };
        },
      );
      expect(refusal).toMatch(/Sign-ups are closed/);
      expect(rolesAfter).toBe(0);
      expect(usersCreated).toBe(0);
    });

    test("DB-02: a sign-up with an already-linked employee's e-mail cannot re-point that link", async () => {
      const outcome = await asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          await tx`SET LOCAL session_replication_role = replica`;
          const [{ id: victim }] = await tx`INSERT INTO auth.users (id, email)
                 VALUES (gen_random_uuid(), 'linked@example.test') RETURNING id`;
          await tx`INSERT INTO public.employees (name, email, status, user_id)
                 VALUES ('Linked Person', 'linked@example.test', 'active', ${victim})`;
          await tx`SET LOCAL session_replication_role = origin`;

          await tx.unsafe(`SAVEPOINT ${SIGN_UP_SAVEPOINT}`);
          let error: string | null = null;
          try {
            await tx`INSERT INTO auth.users (id, email)
                   VALUES (gen_random_uuid(), 'LINKED@example.test')`;
          } catch (e) {
            error = String((e as Error).message);
            await tx.unsafe(`ROLLBACK TO SAVEPOINT ${SIGN_UP_SAVEPOINT}`);
          }
          const [emp] = await tx`SELECT user_id FROM public.employees
                 WHERE lower(email) = 'linked@example.test'`;
          return { error, stillLinkedToVictim: emp.user_id === victim };
        },
        { hrAdmin: true },
      );
      expect(outcome.error).toMatch(/Sign-ups are closed/);
      expect(outcome.stillLinkedToVictim).toBe(true);
    });

    test("DB-02: an active, unlinked employee is not linked by a sign-up", async () => {
      const outcome = await asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          await tx`INSERT INTO public.employees (name, email, status)
                 VALUES ('Active Unlinked', 'active-unlinked@example.test', 'active')`;
          await tx.unsafe(`SAVEPOINT ${SIGN_UP_SAVEPOINT}`);
          let error: string | null = null;
          try {
            await tx`INSERT INTO auth.users (id, email)
                   VALUES (gen_random_uuid(), 'active-unlinked@example.test')`;
          } catch (e) {
            error = String((e as Error).message);
            await tx.unsafe(`ROLLBACK TO SAVEPOINT ${SIGN_UP_SAVEPOINT}`);
          }
          const [emp] = await tx`SELECT user_id FROM public.employees
                 WHERE email = 'active-unlinked@example.test'`;
          return { error, userId: emp.user_id };
        },
        { hrAdmin: true },
      );
      expect(outcome.error).toMatch(/Sign-ups are closed/);
      expect(outcome.userId).toBeNull();
    });

    test("DB-02: a pending employee is linked once; a second sign-up with the same e-mail is refused", async () => {
      const outcome = await asRole(
        "authenticated",
        async (tx) => {
          await tx.unsafe("RESET ROLE");
          await tx`INSERT INTO public.employees (name, email, status)
                 VALUES ('Once Pending', 'once@example.test', 'pending')`;
          const [{ id: first }] = await tx`INSERT INTO auth.users (id, email)
                 VALUES (gen_random_uuid(), 'once@example.test') RETURNING id`;

          await tx.unsafe(`SAVEPOINT ${SIGN_UP_SAVEPOINT}`);
          let error: string | null = null;
          try {
            await tx`INSERT INTO auth.users (id, email)
                   VALUES (gen_random_uuid(), 'once@example.test')`;
          } catch (e) {
            error = String((e as Error).message);
            await tx.unsafe(`ROLLBACK TO SAVEPOINT ${SIGN_UP_SAVEPOINT}`);
          }
          const [emp] = await tx`SELECT user_id FROM public.employees
                 WHERE email = 'once@example.test'`;
          return { error, linkedToFirst: emp.user_id === first };
        },
        { hrAdmin: true },
      );
      // on_auth_user_created is an AFTER INSERT trigger, so auth.users' unique email check fires first.
      // Either refusal is correct: the second sign-up is refused and the employee stays on the first user.
      expect(outcome.error).toMatch(
        /Sign-ups are closed|duplicate key value violates unique constraint/,
      );
      expect(outcome.linkedToFirst).toBe(true);
    });

    test("DB-19: employee e-mail is unique case-insensitively", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await tx.unsafe("RESET ROLE");
            await tx`INSERT INTO public.employees (name, email)
                   VALUES ('Dup One', 'dup-check@example.test')`;
            await tx`INSERT INTO public.employees (name, email)
                   VALUES ('Dup Two', 'DUP-CHECK@example.test')`;
          },
          { hrAdmin: true },
        ),
      ).rejects.toThrow(/duplicate key value violates unique constraint/);
    });
  },
);

// Migration 0100 content checks. These run without a database.
describe("migration 0100: sign-up linking and e-mail uniqueness (REM-013)", () => {
  const migration = readFileSync(
    join(
      (import.meta as ImportMeta & { dir: string }).dir,
      "..",
      "..",
      "drizzle",
      "migrations",
      "0100_signup_link_pending_only.sql",
    ),
    "utf8",
  );

  test("preflight fails loudly on duplicate e-mails and never deletes or rewrites rows", () => {
    expect(migration).toMatch(/RAISE EXCEPTION/);
    expect(migration).toMatch(
      /GROUP BY lower\(email\)\s+HAVING count\(\*\) > 1/i,
    );
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(migration).not.toMatch(/\bDROP\s+(TABLE|COLUMN)\b/i);
  });

  test("the re-link branch is gated on a pending, unlinked row", () => {
    expect(migration).toMatch(/user_id IS NULL\s+AND status = 'pending'/);
    expect(migration).not.toMatch(/user_id IS DISTINCT FROM NEW\.id/);
  });

  test("REM-013 A: the bootstrap UPDATE only claims a row that is still unlinked", () => {
    // Under READ COMMITTED a concurrent sign-up can select the same unlinked row. The UPDATE must
    // re-check user_id IS NULL after the row lock, so the second sign-up cannot overwrite the first.
    expect(migration).toMatch(
      /UPDATE public\.employees\s+SET user_id = NEW\.id, status = 'active', first_login_at = now\(\)\s+WHERE id = v_existing AND user_id IS NULL;/,
    );
    expect(migration).not.toMatch(
      /SET user_id = NEW\.id, status = 'active', first_login_at = now\(\)\s+WHERE id = v_existing;/,
    );
  });

  test("creates a unique index on lower(email)", () => {
    expect(migration).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS \w+\s+ON public\.employees \(lower\(email\)\)/,
    );
  });
});
