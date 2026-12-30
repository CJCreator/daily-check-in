/**
 * Issue 60 (migration 0167): an Admin decides the only HR person's own leave, and nothing else.
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Options = {
  actorRole?: "admin" | null;
  secondHr?: boolean;
  requesterIsHr?: boolean;
  stage?: "hr_admin" | "manager" | null;
  status?: "pending" | "cancel_requested";
};

/** The signed-in fixture user is the Admin; the fixture colleague is the HR person asking. */
async function decideAs(action: string, options: Options = {}) {
  const {
    actorRole = "admin",
    secondHr = false,
    requesterIsHr = true,
    stage = null,
    status = "pending",
  } = options;
  let requestId = "";
  return asRole(
    "authenticated",
    async (tx, f) => {
      await tx`SELECT public.transition_request(${requestId}, ${action}, 'ok')`;
      await tx`RESET ROLE`;
      const [request] =
        await tx`SELECT status FROM public.leave_requests WHERE id = ${requestId}`;
      const audit = await tx`
        SELECT actor_user_id FROM public.audit_logs
        WHERE action = 'admin_decided_sole_hr_leave' AND entity_id = ${requestId}`;
      return {
        status: request.status as string,
        audited: audit.length === 1 && audit[0].actor_user_id === f.userId,
      };
    },
    {
      extraSeed: async (tx, f: Fixture) => {
        const newUser = async (email: string) => {
          const [{ id }] = await tx`
            INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${email}) RETURNING id`;
          return id as string;
        };
        const hrUser = await newUser(`hr-${f.userId}@example.test`);
        await tx`UPDATE public.employees SET user_id = ${hrUser} WHERE id = ${f.colleagueEmployeeId}`;
        if (requesterIsHr) {
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${hrUser}, 'hr_admin')`;
        }
        if (secondHr) {
          const other = await newUser(`hr2-${f.userId}@example.test`);
          await tx`UPDATE public.employees SET user_id = ${other} WHERE id = ${f.teammateEmployeeId}`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${other}, 'hr_admin')`;
        }
        if (actorRole) {
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, ${actorRole})`;
        }
        let chainId: string | null = null;
        if (stage) {
          const [{ id: codeId }] = await tx`
            INSERT INTO public.attendance_codes (short_code, label)
            VALUES (${`T${Math.random().toString(36).slice(2, 8)}`}, 'Test') RETURNING id`;
          const [chain] = await tx`
            INSERT INTO public.approval_chains (code_id) VALUES (${codeId}) RETURNING id`;
          chainId = chain.id;
          await tx`
            INSERT INTO public.approval_chain_stages (chain_id, stage_order, approver_role)
            VALUES (${chainId}, 1, ${stage})`;
        }
        await tx`
          INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days)
          VALUES (${f.colleagueEmployeeId}, 2026, ${f.attendanceCodeId}, 5)`;
        const [{ id }] = await tx`
          INSERT INTO public.leave_requests
            (employee_id, code_id, date, chain_id, current_stage, status, cancellation_requested_at)
          VALUES (${f.colleagueEmployeeId}, ${f.attendanceCodeId}, '2026-11-10', ${chainId}, 1,
                  ${status === "pending" ? "pending" : "approved"},
                  ${status === "pending" ? null : new Date().toISOString()})
          RETURNING id`;
        requestId = id;
      },
    },
  );
}

describe.skipIf(skipWithoutDb(!!testDbUrl))("sole HR leave (0167)", () => {
  test("Admin approves at the HR step, with an audit entry", async () => {
    expect(await decideAs("approve", { stage: "hr_admin" })).toEqual({
      status: "approved",
      audited: true,
    });
  });

  test("Admin rejects a request that has no step", async () => {
    expect(await decideAs("force_reject")).toEqual({
      status: "rejected",
      audited: true,
    });
  });

  test("Admin decides a cancellation", async () => {
    expect(
      await decideAs("approve_cancellation", { status: "cancel_requested" }),
    ).toEqual({ status: "cancelled", audited: true });
  });

  test("refused when another active HR person exists", async () => {
    await expect(
      decideAs("approve", { stage: "hr_admin", secondHr: true }),
    ).rejects.toThrow("can't act");
  });

  test("refused for someone who is not the HR person", async () => {
    await expect(
      decideAs("approve", { stage: "hr_admin", requesterIsHr: false }),
    ).rejects.toThrow("can't act");
  });

  test("refused at a manager step", async () => {
    await expect(decideAs("approve", { stage: "manager" })).rejects.toThrow(
      "can't act",
    );
  });

  test("refused for someone who is not an Admin", async () => {
    await expect(
      decideAs("approve", { stage: "hr_admin", actorRole: null }),
    ).rejects.toThrow("can't act");
  });

  test("an Admin who is the requester cannot decide their own", async () => {
    await expect(
      asRole(
        "authenticated",
        async (tx, f) =>
          tx`SELECT public.transition_request(${f.leaveRequestId}, 'force_approve', 'ok')`,
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'admin')`;
          },
        },
      ),
    ).rejects.toThrow("your own request");
  });

  test("browsers cannot call the rule function directly", async () => {
    await expect(
      asRole(
        "authenticated",
        async (tx, f) =>
          tx`SELECT public.admin_may_decide_request(${f.leaveRequestId}, ${f.userId})`,
      ),
    ).rejects.toThrow("permission denied");
  });
});
