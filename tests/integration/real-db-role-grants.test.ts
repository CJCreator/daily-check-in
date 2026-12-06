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
import type postgres from "postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { buildMatrix } from "../../src/features/access/matrix";
import { ROLE_PERMISSIONS, ROLE_KEYS } from "../../src/lib/permissions";
import {
  supabaseRoleStore,
  type RevokeOutcome,
} from "../../src/lib/role-grants.server";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const suffix = () => Math.random().toString(36).slice(2, 10);
const jitter = () => new Promise((r) => setTimeout(r, Math.random() * 6));

// REM-041 (DB-23): the browser never reads role_permissions directly. The matrix tab gets its rows
// from getPermissionGrants, which applies the same scope the policy used. Runs without a database.
describe("role_permissions reads go through the server", () => {
  test("the access matrix does not select role_permissions from the browser client", () => {
    const source = readFileSync(
      join(
        (import.meta as ImportMeta & { dir: string }).dir,
        "..",
        "..",
        "src",
        "features",
        "access",
        "useAccess.ts",
      ),
      "utf8",
    );
    expect(source).not.toMatch(/from\("role_permissions"\)/);
    expect(source).toMatch(/getPermissionGrants\(\)/);
  });
});

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: permission catalogue for the matrix",
  () => {
    // REM-041 (DB-23): every signed-in user reads the catalogue. The grant rows are scoped to
    // roles.assign holders (and to each user's own roles, see real-db-read-matrix.test.ts), so the
    // full-matrix assertions below run as an HR admin, who holds roles.assign.
    test("a signed-in user can read the permission catalogue", async () => {
      await asRole(
        "authenticated",
        async (tx) => {
          const perms =
            await tx`SELECT key, description FROM public.permissions`;
          expect(perms.length).toBeGreaterThan(20);
          for (const row of perms)
            expect((row.description as string).length).toBeGreaterThan(0);
        },
        { persona: "employee" },
      );
    });

    test("a roles.assign holder reads every permission and every role grant", async () => {
      await asRole(
        "authenticated",
        async (tx) => {
          const perms =
            await tx`SELECT key, description FROM public.permissions`;
          const grants = await tx`
          SELECT role_key, permission_key, scope FROM public.role_permissions`;
          const matrix = buildMatrix(perms, grants);
          expect(matrix).toHaveLength(perms.length);
          for (const row of matrix)
            expect(row.description.length).toBeGreaterThan(0);
          expect(
            new Set(grants.map((g: { role_key: string }) => g.role_key)),
          ).toEqual(new Set(ROLE_KEYS));
        },
        { persona: "hr_admin" },
      );
    });

    test("every grant in the TypeScript matrix exists in the database", async () => {
      await asRole(
        "authenticated",
        async (tx) => {
          const grants = await tx`
        SELECT role_key, permission_key, scope FROM public.role_permissions`;
          const expected = new Set<string>();
          for (const role of ROLE_KEYS) {
            for (const [perm, scope] of Object.entries(
              ROLE_PERMISSIONS[role],
            )) {
              expected.add(`${role}|${perm}|${scope}`);
            }
          }
          const actual = new Set(
            grants.map(
              (g: {
                role_key: string;
                permission_key: string;
                scope: string;
              }) => `${g.role_key}|${g.permission_key}|${g.scope}`,
            ),
          );
          // Later migrations may add grants (for example Admin confirming publish), never drop these.
          for (const grant of expected) expect(actual.has(grant)).toBe(true);
        },
        { persona: "hr_admin" },
      );
    });

    // REM-041: the browser role holds no INSERT on the grant matrix at all (0103), so the write is
    // refused by the privilege check before any trigger or policy runs.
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
        expect(message).toMatch(/permission denied/i);
      });
    });
  },
);

/** A stand-in for the service-role client: rpc() runs the SQL function over a real connection. */
function rpcClient(pool: Pool) {
  return {
    async rpc(_name: string, args: { _user_id: string; _role: string }) {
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

async function otherActiveAdmins(pool: Pool, users: string[]): Promise<number> {
  const [{ n }] = await pool`
    SELECT count(*)::int AS n
    FROM public.user_roles ur
    JOIN public.employees e ON e.user_id = ur.user_id
    WHERE ur.role = 'admin' AND NOT (ur.user_id = ANY(${users}::uuid[]))
      AND e.active = true AND NOT e.is_archived AND e.deleted_at IS NULL
      AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'`;
  return n as number;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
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
        await setup.begin(async (tx: Tx) => {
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

          // Cleanup, not a guarded revoke: the remaining Admin is the last active holder, so the
          // guard (correctly) refuses it. Replica mode skips triggers for these test rows only.
          await pool.begin(async (tx: Tx) => {
            await tx`SET LOCAL session_replication_role = replica`;
            await tx`DELETE FROM public.user_roles
            WHERE user_id = ANY(${users}::uuid[]) AND role = 'admin'`;
          });
        }
        expect(outcomes.some((o) => o.startsWith("deleted/"))).toBe(true);
        expect(outcomes.some((o) => o.startsWith("blocked/"))).toBe(true);
      } finally {
        await pool.end();
        await setup.begin(async (tx: Tx) => {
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

    test("a direct DELETE of an Admin row and a guarded revoke of the other Admin never deadlock (REM-016 lock order)", async () => {
      const { default: postgres } = await import("postgres");
      const setup = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
      // A pool, so the direct statement and the RPC really run on two connections.
      const pool = postgres(testDbUrl!, { max: 4, onnotice: () => {} });
      const store = supabaseRoleStore(rpcClient(pool));
      const tag = suffix();
      const users: string[] = [];
      const employees: string[] = [];

      try {
        await setup.begin(async (tx: Tx) => {
          await tx`SET LOCAL session_replication_role = replica`;
          for (const label of ["direct", "rpc"]) {
            const [{ id: userId }] = await tx`
            INSERT INTO auth.users (id, email)
            VALUES (gen_random_uuid(), ${`lock-order-${label}-${tag}@example.test`})
            RETURNING id`;
            const [{ id: employeeId }] = await tx`
            INSERT INTO public.employees (user_id, name, email)
            VALUES (${userId}, ${`Lock order ${label}`}, ${`lock-order-emp-${label}-${tag}@example.test`})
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

          // The direct path takes the row lock first in a statement, then the guard's lock. The RPC
          // takes the guard's lock first. With the lock taken before any row lock on both paths, the
          // two queue up. Before the fix this interleaving could deadlock.
          // Alternate the start order so both interleavings occur in every run. On odd rounds the
          // guarded RPC starts first, and the direct DELETE waits until an advisory lock is visible
          // in pg_locks (bounded at 200 ms), so the guard is taken first without depending on timing.
          const runDirect = (): Promise<string> =>
            pool
              .begin(async (tx: Tx) => {
                await tx`DELETE FROM public.user_roles
                WHERE user_id = ${users[0]!}::uuid AND role = 'admin'`;
              })
              .then(
                () => "deleted",
                (e: Error) => e.message,
              );
          let direct: Promise<string>;
          let guarded: Promise<RevokeOutcome>;
          if (round % 2 === 1) {
            guarded = store.revokeGuarded(users[1]!, "admin");
            for (let i = 0; i < 40; i += 1) {
              const probe = (await pool`
              SELECT count(*)::int AS held FROM pg_locks
              WHERE locktype = 'advisory' AND granted`) as unknown as {
                held: number;
              }[];
              if (probe[0]!.held > 0) break;
              await new Promise((r) => setTimeout(r, 5));
            }
            direct = runDirect();
          } else {
            direct = runDirect();
            guarded = store.revokeGuarded(users[1]!, "admin");
          }
          const [directOutcome, guardedOutcome] = await Promise.all([
            direct,
            guarded,
          ]);
          outcomes.push(`${directOutcome}/${guardedOutcome}`);

          // Exactly one Admin is removed. The other removal is refused with the last-Admin error,
          // never a deadlock, and one Admin always remains.
          expect(directOutcome).not.toMatch(/deadlock/i);
          const removed = [
            directOutcome === "deleted",
            guardedOutcome === "deleted",
          ].filter(Boolean);
          expect(removed).toHaveLength(1);
          expect(
            directOutcome === "deleted" ? guardedOutcome : directOutcome,
          ).toMatch(/blocked|last active/i);
          const [{ remaining }] = await pool`
          SELECT count(*)::int AS remaining FROM public.user_roles
          WHERE role = 'admin' AND user_id = ANY(${users}::uuid[])`;
          expect(remaining).toBe(1);

          // Cleanup, replica mode, so the guard does not refuse the test's own last row.
          await pool.begin(async (tx: Tx) => {
            await tx`SET LOCAL session_replication_role = replica`;
            await tx`DELETE FROM public.user_roles
            WHERE user_id = ANY(${users}::uuid[]) AND role = 'admin'`;
          });
        }
        expect(outcomes.some((o) => o.startsWith("deleted/"))).toBe(true);
        expect(outcomes.some((o) => o.endsWith("/deleted"))).toBe(true);
      } finally {
        await pool.end();
        await setup.begin(async (tx: Tx) => {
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
      let peerUserId = "";
      let peerEmployeeId = "";
      try {
        await setup.begin(async (tx: Tx) => {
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

        // Deactivating the sole active Admin is refused (migration 0101), so a peer Admin stays active
        // first. A deactivated Admin is not an active holder, so removing the row never lowers the count.
        await setup.begin(async (tx: Tx) => {
          await tx`SET LOCAL session_replication_role = replica`;
          [{ id: peerUserId }] = await tx`
          INSERT INTO auth.users (id, email)
          VALUES (gen_random_uuid(), ${`grant-solo-peer-${tag}@example.test`}) RETURNING id`;
          [{ id: peerEmployeeId }] = await tx`
          INSERT INTO public.employees (user_id, name, email)
          VALUES (${peerUserId}, 'Grant solo peer', ${`grant-solo-peer-emp-${tag}@example.test`})
          RETURNING id`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${peerUserId}, 'admin')`;
        });
        await setup`UPDATE public.employees SET active = false WHERE id = ${employeeId}`;
        expect(await store.revokeGuarded(userId, "admin")).toBe("deleted");
      } finally {
        await pool.end();
        await setup.begin(async (tx: Tx) => {
          await tx`SET LOCAL session_replication_role = replica`;
          if (userId) {
            await tx`DELETE FROM public.user_roles WHERE user_id = ${userId}`;
            await tx`DELETE FROM public.employees WHERE id = ${employeeId}`;
            await tx`DELETE FROM auth.users WHERE id = ${userId}`;
          }
          if (peerUserId) {
            await tx`DELETE FROM public.user_roles WHERE user_id = ${peerUserId}`;
            await tx`DELETE FROM public.employees WHERE id = ${peerEmployeeId}`;
            await tx`DELETE FROM auth.users WHERE id = ${peerUserId}`;
          }
        });
        await setup.end();
      }
    }, 60000);

    test("browser roles cannot call the function", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        const [{ allowed }] = await asRole<Array<{ allowed: boolean }>>(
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

/*
 * REM-016 (DB-14): one last-admin guard covers admin and hr_admin on every write path, for every
 * caller. Migration 0101 puts the guard in triggers on user_roles and employees, so a direct DELETE,
 * a bulk UPDATE, a deactivation, an archive or a hard delete of the last active holder is refused
 * whoever runs it. Each case runs in asRole's rolled-back transaction. Seeding runs in replica mode so
 * the auth.users sign-up trigger does not promote anyone, then the actor role is set. An expected
 * refusal runs under a savepoint so the transaction stays usable. A case skips itself when the
 * database already holds other active holders of the role, because the guard counts every holder.
 */

type Seeded = { userId: string; employeeId: string };

/** The postgres.js handles the helpers run SQL through. */
type Tx = postgres.TransactionSql;
type Pool = postgres.Sql;

async function seedPeople(
  tx: Tx,
  people: Array<{ label: string; roles: string[]; status?: string }>,
): Promise<Seeded[]> {
  await tx`SET LOCAL session_replication_role = replica`;
  const out: Seeded[] = [];
  for (const person of people) {
    const tag = suffix();
    const [{ id: userId }] = await tx`
      INSERT INTO auth.users (id, email)
      VALUES (gen_random_uuid(), ${`guard-${person.label}-${tag}@example.test`}) RETURNING id`;
    const [{ id: employeeId }] = await tx`
      INSERT INTO public.employees (user_id, name, email, offboarding_status)
      VALUES (${userId}, ${`Guard ${person.label}`}, ${`guard-emp-${person.label}-${tag}@example.test`},
              ${person.status ?? "active"})
      RETURNING id`;
    for (const role of person.roles) {
      await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${userId}, ${role}::public.app_role)`;
    }
    out.push({ userId, employeeId });
  }
  await tx`SET LOCAL session_replication_role = origin`;
  return out;
}

/** Active holders of the role outside `exclude`, using the guard's definition (alumni do not count). */
async function otherActiveHolders(
  tx: Tx,
  role: string,
  exclude: string[],
): Promise<number> {
  const [{ n }] = await tx`
    SELECT count(DISTINCT ur.user_id)::int AS n
    FROM public.user_roles ur
    JOIN public.employees e ON e.user_id = ur.user_id
    WHERE ur.role = ${role}::public.app_role
      AND NOT (ur.user_id = ANY(${exclude}::uuid[]))
      AND e.active = true AND NOT COALESCE(e.is_archived, false) AND e.deleted_at IS NULL
      AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'
      AND e.offboarding_status IS DISTINCT FROM 'alumni'`;
  return n as number;
}

/** Runs one write under a savepoint. Returns the error message, or null when the write went through. */
async function attempt(
  tx: Tx,
  run: () => Promise<unknown>,
): Promise<string | null> {
  await tx.unsafe("SAVEPOINT guard_probe");
  try {
    await run();
    await tx.unsafe("RELEASE SAVEPOINT guard_probe");
    return null;
  } catch (e) {
    await tx.unsafe("ROLLBACK TO SAVEPOINT guard_probe");
    return (e as Error).message;
  }
}

async function activeHolderCount(tx: Tx, userIds: string[]): Promise<number> {
  const [{ n }] = await tx`
    SELECT count(*)::int AS n FROM public.user_roles
    WHERE user_id = ANY(${userIds}::uuid[]) AND role IN ('admin', 'hr_admin')`;
  return n as number;
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: last-admin guard covers admin and hr_admin (REM-016)",
  () => {
    for (const actor of ["owner", "service_role"] as const) {
      for (const role of ["admin", "hr_admin"] as const) {
        test(`refuses a direct DELETE of the last active ${role} row (${actor})`, async () => {
          await asRole("owner", async (tx) => {
            const [solo] = await seedPeople(tx, [
              { label: "solo", roles: [role] },
            ]);
            if ((await otherActiveHolders(tx, role, [solo!.userId])) > 0) {
              console.warn(`skipped: other active ${role} holders exist`);
              return;
            }
            if (actor !== "owner") await tx.unsafe(`SET LOCAL ROLE ${actor}`);

            const message = await attempt(
              tx,
              () => tx`
              DELETE FROM public.user_roles
              WHERE user_id = ${solo!.userId} AND role = ${role}::public.app_role`,
            );
            expect(message).toMatch(/last active/i);
            expect(await activeHolderCount(tx, [solo!.userId])).toBe(1);
          });
        });

        test(`refuses deactivating, archiving, settling or hard-deleting the last active ${role} (${actor})`, async () => {
          await asRole("owner", async (tx) => {
            const [solo] = await seedPeople(tx, [
              { label: "solo", roles: [role] },
            ]);
            if ((await otherActiveHolders(tx, role, [solo!.userId])) > 0) {
              console.warn(`skipped: other active ${role} holders exist`);
              return;
            }
            if (actor !== "owner") await tx.unsafe(`SET LOCAL ROLE ${actor}`);

            const probes: Array<() => Promise<unknown>> = [
              () =>
                tx`UPDATE public.employees SET active = false WHERE id = ${solo!.employeeId}`,
              () =>
                tx`UPDATE public.employees SET is_archived = true WHERE id = ${solo!.employeeId}`,
              () =>
                tx`UPDATE public.employees SET deleted_at = now() WHERE id = ${solo!.employeeId}`,
              () =>
                tx`UPDATE public.employees SET offboarding_status = 'settled_and_archived' WHERE id = ${solo!.employeeId}`,
              () =>
                tx`UPDATE public.employees SET offboarding_status = 'alumni' WHERE id = ${solo!.employeeId}`,
              () =>
                tx`DELETE FROM public.employees WHERE id = ${solo!.employeeId}`,
            ];
            for (const probe of probes) {
              expect(await attempt(tx, probe)).toMatch(/last active/i);
            }
            const [{ active }] = await tx`
              SELECT active FROM public.employees WHERE id = ${solo!.employeeId}`;
            expect(active).toBe(true);
            expect(await activeHolderCount(tx, [solo!.userId])).toBe(1);
          });
        });
      }
    }

    test("allows deactivating an Admin while another active Admin remains, and a non-holder", async () => {
      await asRole("owner", async (tx) => {
        const [a, b, plain] = await seedPeople(tx, [
          { label: "admin-a", roles: ["admin"] },
          { label: "admin-b", roles: ["admin"] },
          { label: "plain", roles: [] },
        ]);
        if (
          (await otherActiveHolders(tx, "admin", [a!.userId, b!.userId])) > 0
        ) {
          console.warn("skipped: other active admin holders exist");
          return;
        }
        expect(
          await attempt(
            tx,
            () =>
              tx`UPDATE public.employees SET active = false WHERE id = ${a!.employeeId}`,
          ),
        ).toBeNull();
        expect(
          await attempt(
            tx,
            () =>
              tx`UPDATE public.employees SET active = false WHERE id = ${plain!.employeeId}`,
          ),
        ).toBeNull();
        // B is now the last active Admin.
        expect(
          await attempt(
            tx,
            () =>
              tx`UPDATE public.employees SET active = false WHERE id = ${b!.employeeId}`,
          ),
        ).toMatch(/last active/i);
      });
    });

    test("refuses a bulk DELETE or UPDATE that would remove every active Admin and HR Admin at once", async () => {
      await asRole("owner", async (tx) => {
        const [a, b] = await seedPeople(tx, [
          { label: "bulk-a", roles: ["admin", "hr_admin"] },
          { label: "bulk-b", roles: ["admin", "hr_admin"] },
        ]);
        const ids = [a!.userId, b!.userId];
        for (const role of ["admin", "hr_admin"]) {
          if ((await otherActiveHolders(tx, role, ids)) > 0) {
            console.warn(`skipped: other active ${role} holders exist`);
            return;
          }
        }
        // Statement-level checks: a per-row check that sees the statement's starting snapshot would
        // allow both rows, because each one still sees the other.
        expect(
          await attempt(
            tx,
            () => tx`
            DELETE FROM public.user_roles
            WHERE user_id = ANY(${ids}::uuid[]) AND role IN ('admin', 'hr_admin')`,
          ),
        ).toMatch(/last active/i);
        expect(
          await attempt(
            tx,
            () => tx`
            UPDATE public.user_roles SET role = 'manager'
            WHERE user_id = ANY(${ids}::uuid[]) AND role = 'admin'`,
          ),
        ).toMatch(/last active/i);
        expect(await activeHolderCount(tx, ids)).toBe(4);
      });
    });

    test("an alumnus does not count as a holder: has_role() excludes alumni and the guard follows it", async () => {
      await asRole("owner", async (tx) => {
        const [alumni, active] = await seedPeople(tx, [
          { label: "alumni-admin", roles: ["admin"], status: "alumni" },
          { label: "active-admin", roles: ["admin"] },
        ]);
        if (
          (await otherActiveHolders(tx, "admin", [
            alumni!.userId,
            active!.userId,
          ])) > 0
        ) {
          console.warn("skipped: other active admin holders exist");
          return;
        }
        const [{ held }] = await tx`
          SELECT public.has_role(${alumni!.userId}::uuid, 'admin'::public.app_role) AS held`;
        expect(held).toBe(false);
        // The only other Admin is an alumnus, so the active Admin is the last effective holder.
        expect(
          await attempt(
            tx,
            () => tx`
            DELETE FROM public.user_roles
            WHERE user_id = ${active!.userId} AND role = 'admin'`,
          ),
        ).toMatch(/last active/i);
      });
    });

    test("revoke_role_guarded keeps its Admin contract and refuses the last HR Admin", async () => {
      await asRole("owner", async (tx) => {
        const [a, b, hr, nobody] = await seedPeople(tx, [
          { label: "rrg-a", roles: ["admin"] },
          { label: "rrg-b", roles: ["admin"] },
          { label: "rrg-hr", roles: ["hr_admin"] },
          { label: "rrg-none", roles: [] },
        ]);
        if (
          (await otherActiveHolders(tx, "admin", [a!.userId, b!.userId])) > 0 ||
          (await otherActiveHolders(tx, "hr_admin", [hr!.userId])) > 0
        ) {
          console.warn("skipped: other active holders exist");
          return;
        }
        await tx.unsafe("SET LOCAL ROLE service_role");
        const revoke = (userId: string, role: string) =>
          tx`SELECT public.revoke_role_guarded(${userId}::uuid, ${role}::public.app_role) AS result`;
        expect((await revoke(a!.userId, "admin"))[0].result).toBe(true);
        expect(await attempt(tx, () => revoke(b!.userId, "admin"))).toMatch(
          /last_active_admin/,
        );
        expect((await revoke(nobody!.userId, "admin"))[0].result).toBe(false);
        expect(await attempt(tx, () => revoke(hr!.userId, "hr_admin"))).toMatch(
          /last_active_hr_admin/,
        );
      });
    });
  },
);
