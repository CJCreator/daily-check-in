/**
 * Roles & access (WP 3.5): the catalogue tables the matrix reads, and the last-Admin guard.
 *
 * The guard is the SQL function public.revoke_role_guarded (migration 0098). The race runs the
 * production store (supabaseRoleStore in src/lib/role-grants.server.ts) over a stand-in for the
 * service-role client whose rpc() calls the function on real pooled connections, each call its own
 * autocommitted transaction, which is how PostgREST executes it. The function counts every active
 * Admin in the database, so the race needs the database to hold no active Admin besides the two the
 * test creates; when other active Admins exist the race tests skip themselves rather than touch
 * other people's rows. The tests commit their own rows and remove them again. Audit rows are not
 * written here, so nothing in audit_logs needs deleting (it is append-only).
 *
 * Runs only with TEST_DATABASE_URL set.
 */
import { describe, expect, test } from "bun:test";

import { buildMatrix } from "../../src/features/access/matrix";
import { ROLE_PERMISSIONS, ROLE_KEYS } from "../../src/lib/permissions";
import { supabaseRoleStore } from "../../src/lib/role-grants.server";
import { asRole, testDbUrl } from "../fixtures/real-db";

const suffix = () => Math.random().toString(36).slice(2, 10);
const jitter = () => new Promise((r) => setTimeout(r, Math.random() * 6));

describe.skipIf(!testDbUrl)(
  "real Postgres: permission catalogue for the matrix",
  () => {
    test("a signed-in user can read every permission and every role grant", async () => {
      await asRole("authenticated", async (tx) => {
        const perms = await tx`SELECT key, description FROM public.permissions`;
        const grants = await tx`
        SELECT role_key, permission_key, scope FROM public.role_permissions`;
        expect(perms.length).toBeGreaterThan(20);
        const matrix = buildMatrix(perms, grants);
        expect(matrix).toHaveLength(perms.length);
        for (const row of matrix)
          expect(row.description.length).toBeGreaterThan(0);
        expect(new Set(grants.map((g: any) => g.role_key))).toEqual(
          new Set(ROLE_KEYS),
        );
      });
    });

    test("every grant in the TypeScript matrix exists in the database", async () => {
      await asRole("authenticated", async (tx) => {
        const grants = await tx`
        SELECT role_key, permission_key, scope FROM public.role_permissions`;
        const expected = new Set<string>();
        for (const role of ROLE_KEYS) {
          for (const [perm, scope] of Object.entries(ROLE_PERMISSIONS[role])) {
            expected.add(`${role}|${perm}|${scope}`);
          }
        }
        const actual = new Set(
          grants.map(
            (g: any) => `${g.role_key}|${g.permission_key}|${g.scope}`,
          ),
        );
        // Later migrations may add grants (for example Admin confirming publish), never drop these.
        for (const grant of expected) expect(actual.has(grant)).toBe(true);
      });
    });

    test("a browser user cannot change the catalogue", async () => {
      await asRole("authenticated", async (tx) => {
        await tx.unsafe("SAVEPOINT sp_cat");
        let message: string | null = null;
        try {
          await tx`INSERT INTO public.role_permissions (role_key, permission_key, scope)
                 VALUES ('employee', 'roles.assign', 'org')`;
        } catch (e) {
          message = (e as Error).message;
        }
        await tx.unsafe("ROLLBACK TO SAVEPOINT sp_cat");
        expect(message).not.toBeNull();
      });
    });
  },
);

/** A stand-in for the service-role client: rpc() runs the SQL function over a real connection. */
function rpcClient(pool: any) {
  return {
    async rpc(name: string, args: { _user_id: string; _role: string }) {
      await jitter();
      try {
        const rows = await pool`
          SELECT public.revoke_role_guarded(${args._user_id}::uuid, ${args._role}::public.app_role) AS result`;
        return { data: rows[0].result, error: null };
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    },
  } as never;
}

async function otherActiveAdmins(pool: any, users: string[]): Promise<number> {
  const [{ n }] = await pool`
    SELECT count(*)::int AS n
    FROM public.user_roles ur
    JOIN public.employees e ON e.user_id = ur.user_id
    WHERE ur.role = 'admin' AND NOT (ur.user_id = ANY(${users}::uuid[]))
      AND e.active = true AND NOT e.is_archived AND e.deleted_at IS NULL
      AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'`;
  return n as number;
}

describe.skipIf(!testDbUrl)(
  "real Postgres: revoke_role_guarded (last-Admin guard)",
  () => {
    test("two Admins revoking each other at once: exactly one succeeds, never zero Admins", async () => {
      const { default: postgres } = await import("postgres");
      const setup = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
      // A pool, so the two racers really use two connections.
      const pool = postgres(testDbUrl!, { max: 4, onnotice: () => {} });
      const store = supabaseRoleStore(rpcClient(pool));
      const tag = suffix();
      const users: string[] = [];
      const employees: string[] = [];

      try {
        await setup.begin(async (tx: any) => {
          await tx`SET LOCAL session_replication_role = replica`;
          for (const label of ["a", "b"]) {
            const [{ id: userId }] = await tx`
            INSERT INTO auth.users (id, email)
            VALUES (gen_random_uuid(), ${`grant-race-${label}-${tag}@example.test`})
            RETURNING id`;
            const [{ id: employeeId }] = await tx`
            INSERT INTO public.employees (user_id, name, email)
            VALUES (${userId}, ${`Grant race ${label}`}, ${`grant-race-emp-${label}-${tag}@example.test`})
            RETURNING id`;
            users.push(userId);
            employees.push(employeeId);
          }
        });
        if ((await otherActiveAdmins(pool, users)) > 0) {
          console.warn(
            "skipped: the database already holds other active Admins",
          );
          return;
        }

        const outcomes: string[] = [];
        for (let round = 0; round < 40; round += 1) {
          await pool`
          INSERT INTO public.user_roles (user_id, role)
          SELECT u, 'admin'::public.app_role FROM unnest(${users}::uuid[]) AS u
          ON CONFLICT (user_id, role) DO NOTHING`;

          const [resultA, resultB] = await Promise.all([
            store.revokeGuarded(users[0]!, "admin"),
            store.revokeGuarded(users[1]!, "admin"),
          ]);
          outcomes.push(`${resultA}/${resultB}`);

          const [{ remaining }] = await pool`
          SELECT count(*)::int AS remaining FROM public.user_roles
          WHERE role = 'admin' AND user_id = ANY(${users}::uuid[])`;
          // Exactly one revoke succeeds and the other is refused; one Admin always stays.
          expect(
            [resultA, resultB].filter((r) => r === "deleted"),
          ).toHaveLength(1);
          expect(
            [resultA, resultB].filter((r) => r === "blocked"),
          ).toHaveLength(1);
          expect(remaining).toBe(1);

          await pool`
          DELETE FROM public.user_roles
          WHERE user_id = ANY(${users}::uuid[]) AND role = 'admin'`;
        }
        expect(outcomes.some((o) => o.startsWith("deleted/"))).toBe(true);
        expect(outcomes.some((o) => o.startsWith("blocked/"))).toBe(true);
      } finally {
        await pool.end();
        await setup.begin(async (tx: any) => {
          await tx`SET LOCAL session_replication_role = replica`;
          if (users.length) {
            await tx`DELETE FROM public.user_roles WHERE user_id = ANY(${users}::uuid[])`;
          }
          if (employees.length) {
            await tx`DELETE FROM public.employees WHERE id = ANY(${employees}::uuid[])`;
          }
          if (users.length) {
            await tx`DELETE FROM auth.users WHERE id = ANY(${users}::uuid[])`;
          }
        });
        await setup.end();
      }
    }, 120000);

    test("the sole active Admin is refused and the row stays; other roles and absent rows behave", async () => {
      const { default: postgres } = await import("postgres");
      const setup = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
      const pool = postgres(testDbUrl!, { max: 2, onnotice: () => {} });
      const store = supabaseRoleStore(rpcClient(pool));
      const tag = suffix();
      let userId = "";
      let employeeId = "";
      try {
        await setup.begin(async (tx: any) => {
          await tx`SET LOCAL session_replication_role = replica`;
          [{ id: userId }] = await tx`
          INSERT INTO auth.users (id, email)
          VALUES (gen_random_uuid(), ${`grant-solo-${tag}@example.test`}) RETURNING id`;
          [{ id: employeeId }] = await tx`
          INSERT INTO public.employees (user_id, name, email)
          VALUES (${userId}, 'Grant solo', ${`grant-solo-emp-${tag}@example.test`})
          RETURNING id`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${userId}, 'admin'), (${userId}, 'manager')`;
        });
        if ((await otherActiveAdmins(pool, [userId])) > 0) {
          console.warn(
            "skipped: the database already holds other active Admins",
          );
          return;
        }
        expect(await store.revokeGuarded(userId, "admin")).toBe("blocked");
        const rows = await pool`
        SELECT 1 FROM public.user_roles WHERE user_id = ${userId} AND role = 'admin'`;
        expect(rows).toHaveLength(1);

        // Not guarded for other roles, and nothing to remove is reported as absent.
        expect(await store.revokeGuarded(userId, "manager")).toBe("deleted");
        expect(await store.revokeGuarded(userId, "manager")).toBe("absent");

        // A deactivated Admin is not an active holder, so removing the row never lowers the count.
        await setup`UPDATE public.employees SET active = false WHERE id = ${employeeId}`;
        expect(await store.revokeGuarded(userId, "admin")).toBe("deleted");
      } finally {
        await pool.end();
        await setup.begin(async (tx: any) => {
          await tx`SET LOCAL session_replication_role = replica`;
          if (userId) {
            await tx`DELETE FROM public.user_roles WHERE user_id = ${userId}`;
            await tx`DELETE FROM public.employees WHERE id = ${employeeId}`;
            await tx`DELETE FROM auth.users WHERE id = ${userId}`;
          }
        });
        await setup.end();
      }
    }, 60000);

    test("browser roles cannot call the function", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        const [{ allowed }] = await asRole(
          "service_role",
          (tx) => tx`
          SELECT has_function_privilege(${role}, p.oid, 'EXECUTE') AS allowed
          FROM pg_proc p WHERE p.proname = 'revoke_role_guarded' AND p.pronamespace = 'public'::regnamespace`,
        );
        expect(allowed).toBe(false);
      }
    });
  },
);
