/**
 * BE-AL-08: transition_request refuses an approval that would overdraw a leave
 * balance (migration 0152), while skipping the check for LWP (unpaid leave) and
 * for any leave code with no pre-existing balance row.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Tx = postgres.TransactionSql;

const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();

async function chainForCode(tx: Tx, codeId: string): Promise<string> {
  const [{ chain_id }] = await tx`
    INSERT INTO public.approval_chains (code_id) VALUES (${codeId})
    ON CONFLICT (code_id) DO UPDATE SET updated_at = now()
    RETURNING id AS chain_id`;
  await tx`DELETE FROM public.approval_chain_stages WHERE chain_id = ${chain_id}`;
  await tx`INSERT INTO public.approval_chain_stages (chain_id, stage_order, approver_role, timeout_days)
    VALUES (${chain_id}, 1, 'hr_admin', NULL)`;
  return chain_id;
}

async function createCode(
  tx: Tx,
  shortCode: string,
  treatment: "leave_deduction" | "unpaid_loss_of_pay",
): Promise<string> {
  const [{ id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label, day_weight, payroll_treatment, self_punchable, archived)
    VALUES (${shortCode}, ${`Test ${shortCode}`}, 1.0, ${treatment}, false, false)
    ON CONFLICT (short_code) DO UPDATE SET payroll_treatment = EXCLUDED.payroll_treatment
    RETURNING id`;
  return id as string;
}

async function createPendingRequest(
  tx: Tx,
  employeeId: string,
  codeId: string,
  chainId: string,
  date: string,
  slot: "full_day" | "first_half" | "second_half" = "full_day",
): Promise<string> {
  const [{ id }] = await tx`
    INSERT INTO public.leave_requests (employee_id, code_id, date, slot, chain_id, current_stage, status)
    VALUES (${employeeId}, ${codeId}, ${date}, ${slot}, ${chainId}, 1, 'pending')
    RETURNING id`;
  return id as string;
}

async function transition(
  tx: Tx,
  requestId: string,
  action = "approve",
): Promise<Record<string, unknown>> {
  const [row] = await tx`
    SELECT public.transition_request(${requestId}::uuid, ${action}, NULL) AS r`;
  return typeof row.r === "string" ? JSON.parse(row.r) : row.r;
}

async function asOwner<T>(tx: Tx, read: () => Promise<T>): Promise<T> {
  await tx`RESET ROLE`;
  try {
    return await read();
  } finally {
    await tx`SET LOCAL ROLE authenticated`;
  }
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: leave balance floor in transition_request (0152)",
  () => {
    test("refuses a second approval that would overdraw a 1-day balance", async () => {
      let req1 = "";
      let req2 = "";
      let codeId = "";
      let teammate = "";

      const out = await asRole(
        "authenticated",
        async (tx) => {
          const first = await transition(tx, req1);
          const err = await tx
            .savepoint((sp: Tx) => transition(sp, req2))
            .then(
              () => null,
              (e: Error) => e.message,
            );
          const [req2Row] = await asOwner<Array<{ status: string }>>(
            tx,
            () => tx`
            SELECT status FROM public.leave_requests WHERE id = ${req2}`,
          );
          const [balRow] = await asOwner<Array<{ used_days: string | number }>>(
            tx,
            () => tx`
            SELECT used_days FROM public.leave_balances
            WHERE employee_id = ${teammate} AND code_id = ${codeId} AND year = 2026`,
          );
          return {
            first,
            err,
            req2Status: req2Row.status as string,
            usedDays: Number(balRow.used_days),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            codeId = await createCode(tx, `SL${suffix()}`, "leave_deduction");
            const chainId = await chainForCode(tx, codeId);
            await tx`
              INSERT INTO public.leave_balances (employee_id, year, code_id, carried_forward_days, accrued_days, used_days)
              VALUES (${teammate}, 2026, ${codeId}, 0, 1, 0)`;
            req1 = await createPendingRequest(
              tx,
              teammate,
              codeId,
              chainId,
              "2026-09-02",
            );
            req2 = await createPendingRequest(
              tx,
              teammate,
              codeId,
              chainId,
              "2026-09-03",
            );
          },
        },
      );

      expect(out.first.status).toBe("approved");
      expect(out.err).toMatch(/insufficient leave balance/i);
      expect(out.req2Status).toBe("pending");
      expect(out.usedDays).toBe(1);
    });

    test("half-day request fits 0.5 remaining balance while full-day is refused", async () => {
      let fullReq = "";
      let halfReq = "";
      let codeId = "";
      let teammate = "";

      const out = await asRole(
        "authenticated",
        async (tx) => {
          const fullErr = await tx
            .savepoint((sp: Tx) => transition(sp, fullReq))
            .then(
              () => null,
              (e: Error) => e.message,
            );
          const halfRes = await transition(tx, halfReq);
          const [balRow] = await asOwner<Array<{ used_days: string | number }>>(
            tx,
            () => tx`
            SELECT used_days FROM public.leave_balances
            WHERE employee_id = ${teammate} AND code_id = ${codeId} AND year = 2026`,
          );
          return {
            fullErr,
            halfStatus: halfRes.status as string,
            usedDays: Number(balRow.used_days),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            codeId = await createCode(tx, `SL${suffix()}`, "leave_deduction");
            const chainId = await chainForCode(tx, codeId);
            await tx`
              INSERT INTO public.leave_balances (employee_id, year, code_id, carried_forward_days, accrued_days, used_days)
              VALUES (${teammate}, 2026, ${codeId}, 0, 1, 0.5)`;
            fullReq = await createPendingRequest(
              tx,
              teammate,
              codeId,
              chainId,
              "2026-09-04",
              "full_day",
            );
            halfReq = await createPendingRequest(
              tx,
              teammate,
              codeId,
              chainId,
              "2026-09-05",
              "first_half",
            );
          },
        },
      );

      expect(out.fullErr).toMatch(/insufficient leave balance/i);
      expect(out.halfStatus).toBe("approved");
      expect(out.usedDays).toBe(1);
    });

    test("LWP (unpaid leave) is never blocked by the balance floor, even after a balance row exists", async () => {
      let req1 = "";
      let req2 = "";
      let lwpCodeId = "";
      let teammate = "";

      const out = await asRole(
        "authenticated",
        async (tx) => {
          const first = await transition(tx, req1);
          const second = await transition(tx, req2);
          const [balRow] = await asOwner<Array<{ used_days: string | number }>>(
            tx,
            () => tx`
            SELECT used_days FROM public.leave_balances
            WHERE employee_id = ${teammate} AND code_id = ${lwpCodeId} AND year = 2026`,
          );
          return {
            first: first.status as string,
            second: second.status as string,
            usedDays: Number(balRow.used_days),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            lwpCodeId = await createCode(tx, "LWP", "unpaid_loss_of_pay");
            const chainId = await chainForCode(tx, lwpCodeId);
            req1 = await createPendingRequest(
              tx,
              teammate,
              lwpCodeId,
              chainId,
              "2026-09-06",
            );
            req2 = await createPendingRequest(
              tx,
              teammate,
              lwpCodeId,
              chainId,
              "2026-09-07",
            );
          },
        },
      );

      expect(out.first).toBe("approved");
      expect(out.second).toBe("approved");
      expect(out.usedDays).toBe(2);
    });

    test("skips the floor check when the leave code has no balance row", async () => {
      let reqId = "";

      const out = await asRole(
        "authenticated",
        async (tx) => transition(tx, reqId),
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            const codeId = await createCode(
              tx,
              `NB${suffix()}`,
              "leave_deduction",
            );
            const chainId = await chainForCode(tx, codeId);
            reqId = await createPendingRequest(
              tx,
              f.teammateEmployeeId,
              codeId,
              chainId,
              "2026-09-08",
            );
          },
        },
      );

      expect(out.status).toBe("approved");
    });
  },
);
