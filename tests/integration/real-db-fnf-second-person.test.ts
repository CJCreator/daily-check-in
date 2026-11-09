/**
 * D11 / WP 4.6: a full and final settlement needs a second person. Migration 0084 adds the
 * prepared_by / confirmed_by columns and the trigger that checks auth.uid().
 *
 * Covers: preparing records the preparer from the session (a client-sent id is ignored) and
 * locks nothing; the preparer cannot confirm; a different HR user can; settling a draft with no
 * preparer is refused; an employee without fnf.settle cannot prepare; a call with no signed-in
 * user cannot settle without a different recorded preparer; a settled row stays locked; a
 * settlement cannot be inserted as already settled by a browser user.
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

/** The step the server takes on the first call: record the signed-in user as preparer. */
async function prepareAs(tx: any, userId: string) {
  await tx`
    UPDATE public.fnf_settlements
       SET prepared_by_user_id = ${userId}::uuid, updated_at = now()
     WHERE id = ${SETTLEMENT_ID}::uuid`;
}

/** The step the server takes on the second call: lock the settlement. */
async function settleNow(tx: any) {
  await tx`
    UPDATE public.fnf_settlements
       SET status = 'settled', settled_at = now(), updated_at = now()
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
    test("preparing records the preparer from the session and locks nothing", async () => {
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          await prepareAs(tx, f.userId);
          return asOwner(tx, "authenticated", () => readRow(tx));
        },
        { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
      );
      expect(out.status).toBe("draft");
      expect(out.prepared_by_user_id).toBeTruthy();
      expect(out.confirmed_by_user_id).toBeNull();
    });

    test("a preparer id sent by the client is overwritten by auth.uid()", async () => {
      const forged = "00000000-0000-4000-8000-00000000beef";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          await prepareAs(tx, forged);
          const row = await asOwner(tx, "authenticated", () => readRow(tx));
          return { prepared: row.prepared_by_user_id, me: f.userId };
        },
        { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
      );
      expect(out.prepared).toBe(out.me);
      expect(out.prepared).not.toBe(forged);
    });

    test("the preparer cannot confirm their own settlement", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx, f) => {
            await prepareAs(tx, f.userId);
            await settleNow(tx);
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        ),
      ).rejects.toThrow(
        /cannot confirm it. A different HR or Admin user must confirm/,
      );
    });

    test("a different HR user confirms and the settlement is locked with their id", async () => {
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          await prepareAs(tx, f.userId);
          await signInAs(tx, SECOND_HR);
          await settleNow(tx);
          return asOwner(tx, "authenticated", () => readRow(tx));
        },
        { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
      );
      expect(out.status).toBe("settled");
      expect(out.confirmed_by_user_id).toBe(SECOND_HR);
    });

    test("a settled record stays locked after confirmation", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx, f) => {
            await prepareAs(tx, f.userId);
            await signInAs(tx, SECOND_HR);
            await settleNow(tx);
            await tx`UPDATE public.fnf_settlements SET notes = 'changed' WHERE id = ${SETTLEMENT_ID}::uuid`;
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        ),
      ).rejects.toThrow(/permanently locked/);
    });

    test("settling a draft that has no recorded preparer is refused", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await settleNow(tx);
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        ),
      ).rejects.toThrow(/no recorded preparer/);
    });

    test("an employee without fnf.settle cannot prepare a settlement", async () => {
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          // RLS hides the row from a user without fnf.settle, so the update matches nothing.
          await prepareAs(tx, f.userId);
          return asOwner(tx, "authenticated", () => readRow(tx));
        },
        { persona: "employee", extraSeed: draftSettlementAndSecondHr },
      );
      expect(out.prepared_by_user_id).toBeNull();
      expect(out.status).toBe("draft");
    });

    test("with no signed-in user, settling needs a different recorded preparer", async () => {
      await expect(
        asRole(
          "owner",
          async (tx) => {
            await tx`SELECT set_config('request.jwt.claims', '', true)`;
            await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
            await tx`
              UPDATE public.fnf_settlements
                 SET status = 'settled', settled_at = now(), confirmed_by_user_id = ${SECOND_HR}::uuid
               WHERE id = ${SETTLEMENT_ID}::uuid`;
          },
          { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
        ),
      ).rejects.toThrow(/needs a different signed-in HR or Admin user/);
    });

    test("a browser user cannot insert a settlement already marked settled", async () => {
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
      ).rejects.toThrow(/must be prepared first/);
    });

    // 0102: the 0019 DELETE trigger returned NEW (NULL on DELETE), so every delete was a silent no-op.
    test("HR can delete a draft settlement and the row is removed (0102)", async () => {
      const remaining = await asRole(
        "authenticated",
        async (tx) => {
          await tx`DELETE FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
          return asOwner(tx, "authenticated", () => countSettlements(tx));
        },
        { persona: "hr_admin", extraSeed: draftSettlementAndSecondHr },
      );
      expect(remaining).toBe(0);
    });

    test("a settled settlement is still refused on delete (0102)", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            await tx`DELETE FROM public.fnf_settlements WHERE id = ${SETTLEMENT_ID}::uuid`;
          },
          { persona: "hr_admin", extraSeed: settledSettlementAndSecondHr },
        ),
      ).rejects.toThrow(/permanently locked/);
    });
  },
);
