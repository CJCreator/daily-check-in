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
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";

const SETTLEMENT_ID = "00000000-0000-4000-8000-00000000f0c1";
const SECOND_HR = "00000000-0000-4000-8000-00000000f0c2";

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(
  tx: any,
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
async function signInAs(tx: any, userId: string) {
  await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', ${userId}, true)`;
}

/** The server path has no signed-in user: auth.uid() is NULL, as it is for the service role. */
async function noSignedInUser(tx: any) {
  await tx`SELECT set_config('request.jwt.claims', '', true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
}

/**
 * Runs a callback the way the finalize server function does: the connection owner (bypasses the
 * grant matrix, as the service role does) with no signed-in user, so the actor ids are the ones
 * the callback passes in.
 */
function asServer<T>(
  fn: (tx: any, f: Fixture) => Promise<T>,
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
async function draftSettlementAndSecondHr(tx: any, f: Fixture) {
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
async function settledSettlementAndSecondHr(tx: any, f: Fixture) {
  await draftSettlementAndSecondHr(tx, f);
  await tx`
    UPDATE public.fnf_settlements
       SET status = 'settled', settled_at = now(), confirmed_by_user_id = ${SECOND_HR}::uuid
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

async function countSettlements(tx: any): Promise<number> {
  const [row] = await tx`
    SELECT count(*)::int AS n FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
  return row.n as number;
}

/** The server's first call: record the preparer it was given. Locks nothing. */
async function prepareAs(tx: any, userId: string) {
  await tx`
    UPDATE public.fnf_settlements
       SET prepared_by_user_id = ${userId}::uuid, updated_at = now()
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

/** The server's second call: lock the settlement, recording the confirmer it was given. */
async function settleAs(tx: any, confirmerId: string) {
  await tx`
    UPDATE public.fnf_settlements
       SET status = 'settled', settled_at = now(), updated_at = now(),
           confirmed_by_user_id = ${confirmerId}::uuid
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

async function readRow(tx: any) {
  const [row] = await tx`
    SELECT status, prepared_by_user_id, confirmed_by_user_id
      FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
  return row as {
    status: string;
    prepared_by_user_id: string | null;
    confirmed_by_user_id: string | null;
  };
}

describe.skipIf(!testDbUrl)(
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
    });
  },
);
