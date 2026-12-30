/**
 * Issue 60 (migration 0167): an Admin decides the only HR person's own leave, and nothing else.
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

type Options = {
  secondHr?: boolean;
  requesterIsHr?: boolean;
  stage?: "hr_admin" | "manager" | null;
  status?: "pending" | "cancel_requested";
  kind?: "leave" | "regularization";
  /** Someone manages the requester's team, so a manager step has an approver. */
  managed?: boolean;
  /** A second person with the HR role who no longer counts. */
  goneHr?: "inactive" | "suspended";
  actor?: "admin" | "team_lead" | null;
};

/** The signed-in fixture user is the Admin; the fixture colleague is the HR person asking. */
async function decideAs(action: string, options: Options = {}) {
  const {
    actor = "admin",
    kind = "leave",
    managed = false,
    goneHr,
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
        if (actor) {
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, ${actor})`;
        }
        if (managed) {
          const boss = await newUser(`mgr-${f.userId}@example.test`);
          await tx`UPDATE public.employees SET user_id = ${boss} WHERE id = ${f.teammateEmployeeId}`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${boss}, 'manager')`;
          await tx`
            INSERT INTO public.manager_teams (manager_employee_id, team_id)
            VALUES (${f.teammateEmployeeId}, ${f.otherTeamId})`;
        }
        if (goneHr) {
          const gone = await newUser(`gone-${f.userId}@example.test`);
          await tx`UPDATE public.employees SET user_id = ${gone} WHERE id = ${f.teammateEmployeeId}`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${gone}, 'hr_admin')`;
          if (goneHr === "inactive") {
            await tx`UPDATE public.employees SET active = false WHERE id = ${f.teammateEmployeeId}`;
          } else {
            await tx`UPDATE public.employees SET status = 'suspended' WHERE id = ${f.teammateEmployeeId}`;
          }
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
            (employee_id, code_id, date, chain_id, current_stage, status, cancellation_requested_at, request_kind)
          VALUES (${f.colleagueEmployeeId}, ${f.attendanceCodeId}, '2026-11-10', ${chainId}, 1,
                  ${status === "pending" ? "pending" : "approved"},
                  ${status === "pending" ? null : new Date().toISOString()}, ${kind})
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

  for (const [why, options] of [
    ["a second active HR person exists", { secondHr: true }],
    ["the caller is not an Admin", { actor: null }],
  ] as const) {
    test(`a cancellation is refused when ${why}`, async () => {
      await expect(
        decideAs("approve_cancellation", {
          status: "cancel_requested",
          ...options,
        }),
      ).rejects.toThrow("can't act");
    });
  }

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
    await expect(
      decideAs("approve", { stage: "manager", managed: true }),
    ).rejects.toThrow("can't act");
  });

  test("refused for someone who is not an Admin", async () => {
    await expect(
      decideAs("approve", { stage: "hr_admin", actor: null }),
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

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "sole HR attendance correction (0171)",
  () => {
    const correction = (options: Options = {}) =>
      decideAs("approve", {
        kind: "regularization",
        stage: "hr_admin",
        ...options,
      });
    const done = { status: "approved", audited: true };

    test("Admin approves at the HR step, with an audit entry", async () => {
      expect(await correction()).toEqual(done);
    });

    test("Admin rejects a correction that has no step", async () => {
      expect(
        await decideAs("force_reject", { kind: "regularization" }),
      ).toEqual({ status: "rejected", audited: true });
    });

    test("Admin decides a manager step nobody can act on", async () => {
      expect(await correction({ stage: "manager" })).toEqual(done);
    });

    test("refused at a step a manager can act on", async () => {
      await expect(
        correction({ stage: "manager", managed: true }),
      ).rejects.toThrow("can't act");
    });

    test("refused when a second active HR person exists", async () => {
      await expect(correction({ secondHr: true })).rejects.toThrow("can't act");
    });

    for (const goneHr of ["inactive", "suspended"] as const) {
      test(`a ${goneHr} HR person does not count as active`, async () => {
        expect(await correction({ goneHr })).toEqual(done);
      });
    }

    for (const actor of ["team_lead", null] as const) {
      test(`refused for ${actor ?? "a plain employee"}`, async () => {
        await expect(correction({ actor })).rejects.toThrow("can't act");
      });
    }

    test("nobody decides their own", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx, f) =>
            tx`SELECT public.transition_request(${f.leaveRequestId}, 'force_approve', 'ok')`,
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'admin')`;
              await tx`UPDATE public.leave_requests SET request_kind = 'regularization' WHERE id = ${f.leaveRequestId}`;
            },
          },
        ),
      ).rejects.toThrow("your own request");
    });

    test("browsers cannot call the guard directly", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx, f) =>
            tx`SELECT public.admin_stands_in_for_sole_hr(${f.employeeId}, ${f.userId})`,
        ),
      ).rejects.toThrow("permission denied");
    });
  },
);
