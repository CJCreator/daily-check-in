/**
 * D11 / WP 4.6: a full and final settlement needs a second person. Migration 0084 adds the
 * prepared_by / confirmed_by columns and the trigger that checks who is confirming.
 *
 * REM-041 (DB-08): the browser role holds no INSERT, UPDATE or DELETE on fnf_settlements (0103).
 * Preparing and confirming now run in finalizeAndSettleFnf (fnf.functions.ts) through the service
 * role, which passes the signed-in user's id explicitly. So the cases below are in two groups:
 *   - the browser role is refused for every write, and
 *   - the server path (the connection owner with no signed-in user, which is what the service
 *     role looks like to the triggers) still gets every second-person rule from 0084 and 0102.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type { Sql } from "postgres";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const SETTLEMENT_ID = "00000000-0000-4000-8000-00000000f0c1";
const SECOND_HR = "00000000-0000-4000-8000-00000000f0c2";

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(
  tx: Sql,
  role: "authenticated",
  read: () => Promise<T>,
): Promise<T> {
  await tx`RESET ROLE`;
  try {
    return await read();
  } finally {
    await tx.unsafe(`SET LOCAL ROLE ${role}`);
  }
}

/** Sign the session in as another user (the JWT claims PostgREST would set). */
async function signInAs(tx: Sql, userId: string) {
  await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2" })}, true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', ${userId}, true)`;
}

/** The server path has no signed-in user: auth.uid() is NULL, as it is for the service role. */
async function noSignedInUser(tx: Sql) {
  await tx`SELECT set_config('request.jwt.claims', '', true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
}

/**
 * Runs a callback the way the finalize server function does: the connection owner (bypasses the
 * grant matrix, as the service role does) with no signed-in user, so the actor ids are the ones
 * the callback passes in.
 */
function asServer<T>(
  fn: (tx: Sql, f: Fixture) => Promise<T>,
  options: Parameters<typeof asRole>[2] = {},
): Promise<T> {
  return asRole(
    "owner",
    async (tx, f) => {
      await noSignedInUser(tx);
      return fn(tx, f);
    },
    options,
  );
}

/** Seed a draft settlement for the fixture employee and a second HR user, with triggers off. */
async function draftSettlementAndSecondHr(tx: Sql, f: Fixture) {
  await tx`
    INSERT INTO public.fnf_settlements (id, employee_id, resignation_date, last_working_day, status)
    VALUES (${SETTLEMENT_ID}::uuid, ${f.employeeId}::uuid, '2026-04-01', '2026-06-15', 'draft')`;
  await tx`INSERT INTO auth.users (id, email) VALUES (${SECOND_HR}::uuid, 'second-hr@example.test')`;
  await tx`
    INSERT INTO public.employees (user_id, name, email)
    VALUES (${SECOND_HR}::uuid, 'Second HR', 'second-hr-emp@example.test')`;
  await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${SECOND_HR}::uuid, 'hr_admin'::public.app_role)`;
}

/** Same as the draft seed, but the settlement is already settled (seeded with triggers off). */
async function settledSettlementAndSecondHr(tx: Sql, f: Fixture) {
  await draftSettlementAndSecondHr(tx, f);
  await tx`
    UPDATE public.fnf_settlements
       SET status = 'settled', settled_at = now(), confirmed_by_user_id = ${SECOND_HR}::uuid
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

async function countSettlements(tx: Sql): Promise<number> {
  const [row] = await tx`
    SELECT count(*)::int AS n FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
  return row.n as number;
}

/** The server's first call: record the preparer it was given. Locks nothing. */
async function prepareAs(tx: Sql, userId: string) {
  await tx`
    UPDATE public.fnf_settlements
       SET prepared_by_user_id = ${userId}::uuid, updated_at = now()
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

/** The server's second call: lock the settlement, recording the confirmer it was given. */
async function settleAs(tx: Sql, confirmerId: string) {
  await tx`
    UPDATE public.fnf_settlements
       SET status = 'settled', settled_at = now(), updated_at = now(),
           confirmed_by_user_id = ${confirmerId}::uuid
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

async function readRow(tx: Sql) {
  const [row] = await tx`
    SELECT status, prepared_by_user_id, confirmed_by_user_id
      FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
  return row as {
    status: string;
    prepared_by_user_id: string | null;
    confirmed_by_user_id: string | null;
  };
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: F&F second-person confirm (0084)",
  () => {
    describe("browser role is refused every write (REM-041)", () => {
      test("a direct UPDATE that prepares a settlement is refused", async () => {
        await expect(
          asRole(
            "authenticated",
            async (tx, f) => {
              await prepareAs(tx, f.userId);
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/permission denied/i);
      });

      test("a direct UPDATE that confirms a settlement is refused", async () => {
        await expect(
          asRole(
            "authenticated",
            async (tx, f) => {
              await prepareAs(tx, f.userId);
              await signInAs(tx, SECOND_HR);
              await settleAs(tx, SECOND_HR);
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/permission denied/i);
      });

      test("a browser user cannot insert a settlement, even one not yet marked settled", async () => {
        await expect(
          asRole(
            "authenticated",
            async (tx, f) => {
              await tx`
              INSERT INTO public.fnf_settlements (id, employee_id, resignation_date, last_working_day, status)
              VALUES (${SETTLEMENT_ID}::uuid, ${f.employeeId}::uuid, '2026-04-01', '2026-06-15', 'settled')`;
            },
            { persona: "hr_admin" },
          ),
        ).rejects.toThrow(/permission denied/i);
      });

      test("a browser user cannot delete a settlement", async () => {
        await expect(
          asRole(
            "authenticated",
            async (tx) => {
              await tx`DELETE FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/permission denied/i);
      });
    });

    describe("server path keeps the second-person rules (0084, 0102)", () => {
      test("preparing records the preparer the server passes and locks nothing", async () => {
        const out = await asServer(
          async (tx, f) => {
            await prepareAs(tx, f.userId);
            return readRow(tx);
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        );
        expect(out.status).toBe("draft");
        expect(out.prepared_by_user_id).toBeTruthy();
        expect(out.confirmed_by_user_id).toBeNull();
      });

      test("the preparer cannot confirm their own settlement", async () => {
        await expect(
          asServer(
            async (tx, f) => {
              await prepareAs(tx, f.userId);
              await settleAs(tx, f.userId);
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/needs a different signed-in HR or Admin user/);
      });

      test("a different HR user confirms and the settlement is locked with their id", async () => {
        const out = await asServer(
          async (tx, f) => {
            await prepareAs(tx, f.userId);
            await settleAs(tx, SECOND_HR);
            return readRow(tx);
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        );
        expect(out.status).toBe("settled");
        expect(out.confirmed_by_user_id).toBe(SECOND_HR);
      });

      test("a settled record stays locked after confirmation", async () => {
        await expect(
          asServer(
            async (tx, f) => {
              await prepareAs(tx, f.userId);
              await settleAs(tx, SECOND_HR);
              await tx`UPDATE public.fnf_settlements SET notes = 'changed' WHERE id = ${SETTLEMENT_ID}::uuid`;
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/permanently locked/);
      });

      test("with no signed-in user, settling needs a different recorded preparer", async () => {
        await expect(
          asRole(
            "owner",
            async (tx) => {
              await noSignedInUser(tx);
              await tx`
              UPDATE public.fnf_settlements
                 SET status = 'settled', settled_at = now(), confirmed_by_user_id = ${SECOND_HR}::uuid
               WHERE id = ${SETTLEMENT_ID}::uuid`;
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/needs a different signed-in HR or Admin user/);
      });

      // 0102: the 0019 DELETE trigger returned NEW (NULL on DELETE), so every delete was a silent no-op.
      test("HR can delete a draft settlement and the row is removed (0102)", async () => {
        const remaining = await asServer(
          async (tx) => {
            await tx`DELETE FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
            return countSettlements(tx);
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        );
        expect(remaining).toBe(0);
      });

      test("a settled settlement is still refused on delete (0102)", async () => {
        await expect(
          asServer(
            async (tx) => {
              await tx`DELETE FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
            },
            { persona: "hr_admin", extraSeed: settledSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/permanently locked/);
      });

      // Restored from the pre-REM-041 suite. On the server contract the confirmer's id comes from
      // context.userId, so a draft with no recorded preparer is refused by the 0084 no-uid branch.
      test("settling a draft that has no recorded preparer is refused", async () => {
        await expect(
          asServer(
            async (tx) => {
              await settleAs(tx, SECOND_HR);
            },
            { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
          ),
        ).rejects.toThrow(/needs a different signed-in HR or Admin user/);
      });
    });
  },
);

/**
 * REM-041 (DB-08 / finding a): fnf.settle is company-wide. finalizeAndSettleFnf gates on
 * requireOrgPermission (has_org_permission), not requirePermission (can with no employee), because
 * the write that follows runs as the service role, where the database cannot re-check the scope.
 */
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: fnf.settle is checked at org scope on the server path",
  () => {
    test("an employee without fnf.settle cannot prepare a settlement", async () => {
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const [{ ok }] =
            await tx`SELECT public.has_org_permission('fnf.settle') AS ok`;
          // The server gate refuses before any write. The browser role also has no UPDATE.
          expect(ok).toBe(false);
          // A managed savepoint rolls itself back when the refused write throws, so the
          // transaction is never left aborted or open.
          await expect(
            tx.savepoint((sp: Sql) => prepareAs(sp, f.userId)),
          ).rejects.toThrow(/permission denied/i);
          return asOwner(tx, "authenticated", () => readRow(tx));
        },
        { persona: "employee", extraSeed: draftSettlementAndSecondHr },
      );
      expect(out.prepared_by_user_id).toBeNull();
      expect(out.status).toBe("draft");
    });

    test("an org-scope HR admin passes the org check that finalize uses", async () => {
      const ok = await asRole(
        "authenticated",
        async (tx) => {
          const [row] =
            await tx`SELECT public.has_org_permission('fnf.settle') AS ok`;
          return row.ok;
        },
        { persona: "hr_admin" },
      );
      expect(ok).toBe(true);
    });

    test("a team-scope fnf.settle holder passes the any-scope check but is refused by the org check", async () => {
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const [any] = await tx`SELECT public.can('fnf.settle') AS ok`;
          const [org] =
            await tx`SELECT public.has_org_permission('fnf.settle') AS ok`;
          return { any: any.ok, org: org.ok };
        },
        {
          persona: "team_lead",
          extraSeed: async (tx) => {
            await tx`
              INSERT INTO public.role_permissions (role_key, permission_key, scope)
              VALUES ('team_lead', 'fnf.settle', 'team')
              ON CONFLICT (role_key, permission_key) DO UPDATE SET scope = 'team'`;
          },
        },
      );
      expect(out.any).toBe(true);
      expect(out.org).toBe(false);
    });
  },
);

// These read the source, so they run without a database (like role-grants.test.ts does).
describe("finalize server contract (source checks, no database)", () => {
  test("finalizeAndSettleFnf gates on requireOrgPermission for fnf.settle", () => {
    const src = readFileSync(
      join(
        (import.meta as ImportMeta & { dir: string }).dir,
        "..",
        "..",
        "src",
        "lib",
        "fnf.functions.ts",
      ),
      "utf8",
    );
    const start = src.indexOf("export const finalizeAndSettleFnf =");
    expect(start).toBeGreaterThan(-1);
    const handler = src.slice(start, src.indexOf("// ---", start));
    expect(handler).toMatch(
      /requireOrgPermission\(\s*context\.supabase,\s*"fnf\.settle"/,
    );
    expect(handler).not.toMatch(/requirePermission\(/);
    // The actor id is the authenticated user, never a field of the client input.
    expect(handler).toMatch(
      /finalizeAndSettleFnfCore\(db, data\.settlement_id, context\.userId\)/,
    );
  });

  test("finalizeAndSettleFnfCore is called only by the finalize handler in src", () => {
    const srcRoot = join(
      (import.meta as ImportMeta & { dir: string }).dir,
      "..",
      "..",
      "src",
    );
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name)) files.push(full);
      }
    };
    walk(srcRoot);
    // A call or an import list entry, not a word in a comment.
    const codeRef = /\bfinalizeAndSettleFnfCore\b\s*[(,}]/;
    const callers = files
      .filter((f) => codeRef.test(readFileSync(f, "utf8")))
      .map((f) => relative(srcRoot, f).replace(/\\/g, "/"))
      .sort();
    // The definition (fnf.server.ts) and the one handler in fnf.functions.ts are the only src
    // references.
    expect(callers).toEqual(["lib/fnf.functions.ts", "lib/fnf.server.ts"]);
    const server = readFileSync(join(srcRoot, "lib", "fnf.server.ts"), "utf8");
    // fnf.server.ts holds the definition only, no call.
    expect(server.match(/\bfinalizeAndSettleFnfCore\b\s*[(,}]/g) ?? []).toEqual(
      ["finalizeAndSettleFnfCore("],
    );
    expect(server).toMatch(/export async function finalizeAndSettleFnfCore\(/);
    const src = readFileSync(join(srcRoot, "lib", "fnf.functions.ts"), "utf8");
    const refs = src.match(/finalizeAndSettleFnfCore\(/g) ?? [];
    // One call from the handler.
    expect(refs.length).toBe(1);
  });
});
