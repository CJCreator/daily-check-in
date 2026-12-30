/**
 * WP 4.1: leave decisions, withdrawals and timeout sweeps move status only through
 * public.transition_request (migration 0077).
 *
 * Covers the logic bugs it fixes: L4 (a stage approval is not "approved"), L5 (nobody decides their
 * own request, and an HR stage with no one else to act is not auto-approved), L6 (a final stage cannot
 * time out), and L12 (a failure anywhere rolls the whole decision back). Also checks that the SQL
 * authority rules agree with canActorActOnStage (approval-authority.ts).
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";
import { canActorActOnStage } from "../../src/lib/approval-authority";
import type { Role } from "../../src/lib/roles";
import { skipWithoutDb } from "./skip-guard";
import type postgres from "postgres";

/** The transaction handle passed to the real-database helpers. */
type Tx = postgres.TransactionSql;

type Stage = [approverRole: string, timeoutDays: number | null];

const suffix = () => Math.random().toString(36).slice(2, 10).toUpperCase();

/** Chain on a fresh attendance code. Run this while seeding (connection owner, no SET ROLE). */
async function chainWith(tx: Tx, stages: Stage[]): Promise<string> {
  const [{ code_id }] = await tx`
    INSERT INTO public.attendance_codes (short_code, label)
    VALUES (${`T${suffix()}`}, 'Test code') RETURNING id AS code_id`;
  const [{ chain_id }] = await tx`
    INSERT INTO public.approval_chains (code_id) VALUES (${code_id}) RETURNING id AS chain_id`;
  if (stages.length > 0) {
    await tx`INSERT INTO public.approval_chain_stages ${tx(
      stages.map(([approver_role, timeout_days], i) => ({
        chain_id,
        stage_order: i + 1,
        approver_role,
        timeout_days,
      })),
    )}`;
  }
  return chain_id;
}

/** Since 0168 an approval needs the days to be there, so give the requester some. */
async function fund(tx: Tx, requestId: string) {
  await tx`
    INSERT INTO public.leave_balances (employee_id, year, code_id, accrued_days)
    SELECT employee_id, EXTRACT(YEAR FROM date)::integer, code_id, 5
    FROM public.leave_requests WHERE id = ${requestId}
    ON CONFLICT (employee_id, code_id, year) DO NOTHING`;
}

async function attach(tx: Tx, requestId: string, chainId: string) {
  await tx`UPDATE public.leave_requests SET chain_id = ${chainId}, current_stage = 1 WHERE id = ${requestId}`;
  await fund(tx, requestId);
}

async function requestFor(
  tx: Tx,
  employeeId: string,
  date: string,
  codeId: string,
  chainId: string,
): Promise<string> {
  const [{ id }] = await tx`
    INSERT INTO public.leave_requests (employee_id, code_id, date, chain_id, current_stage, status)
    VALUES (${employeeId}, ${codeId}, ${date}, ${chainId}, 1, 'pending')
    RETURNING id`;
  await fund(tx, id);
  return id;
}

/** An active manager of the team (signed-in account, so they count as an approver). */
async function addManagerOf(tx: Tx, teamId: string): Promise<string> {
  const [{ uid }] = await tx`
    INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${`mgr-${suffix()}@example.test`})
    RETURNING id AS uid`;
  const [{ eid }] = await tx`
    INSERT INTO public.employees (user_id, name, email, team_id)
    VALUES (${uid}, 'Fixture Manager', ${`mgr-emp-${suffix()}@example.test`}, ${teamId})
    RETURNING id AS eid`;
  await tx`INSERT INTO public.manager_teams (manager_employee_id, team_id) VALUES (${eid}, ${teamId})`;
  return eid;
}

async function pastDue(tx: Tx, requestId: string) {
  await tx`UPDATE public.leave_requests SET stage_entered_at = now() - interval '10 days' WHERE id = ${requestId}`;
}

/** Call the function as the current role (authenticated or service_role). */
async function transition(
  tx: Tx,
  requestId: string,
  action: string,
  comment: string | null = null,
): Promise<Record<string, unknown>> {
  const [row] = await tx`
    SELECT public.transition_request(${requestId}::uuid, ${action}, ${comment}) AS r`;
  return typeof row.r === "string" ? JSON.parse(row.r) : row.r;
}

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(
  tx: Tx,
  role: "authenticated" | "service_role",
  read: () => Promise<T>,
): Promise<T> {
  await tx`RESET ROLE`;
  try {
    return await read();
  } finally {
    await tx.unsafe(`SET LOCAL ROLE ${role}`);
  }
}

async function stateOf(
  tx: Tx,
  role: "authenticated" | "service_role",
  id: string,
) {
  return asOwner(tx, role, async () => {
    const [row] = await tx`
      SELECT status, visible_status, current_stage FROM public.leave_requests WHERE id = ${id}`;
    return row as {
      status: string;
      visible_status: string;
      current_stage: number;
    };
  });
}

async function eventActions(
  tx: Tx,
  role: "authenticated" | "service_role",
  id: string,
) {
  return asOwner(tx, role, async () => {
    const rows = await tx`
      SELECT action, stage_order FROM public.leave_request_events WHERE request_id = ${id} ORDER BY created_at, id`;
    return rows.map((r) => ({
      action: r.action as string,
      stage_order: r.stage_order as number | null,
    }));
  });
}

async function balanceUsed(
  tx: Tx,
  role: "authenticated" | "service_role",
  employeeId: string,
  codeId: string,
) {
  return asOwner(tx, role, async () => {
    const [row] = await tx`
      SELECT used_days FROM public.leave_balances
      WHERE employee_id = ${employeeId} AND code_id = ${codeId} AND year = 2026`;
    return row ? Number(row.used_days) : 0;
  });
}

class SavepointOutcome extends Error {
  constructor(public readonly outcome: string) {
    super(outcome);
  }
}

/** Seed the owner's request on a chain for the authority matrix (see below). */
const HR_STAGE_CHAIN: Stage[] = [["hr_admin", null]];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: transition_request",
  () => {
    // ---- Authority -------------------------------------------------------------

    test("a team lead can approve their own team's team lead stage, and the request moves to the manager stage", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(tx, id, "approve");
          return { r, state: await stateOf(tx, "authenticated", id) };
        },
        {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await addManagerOf(tx, f.teamId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["team_lead", null],
                ["manager", null],
              ]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("pending");
      expect(out.r.stage_order_completed).toBe(1);
      expect(out.r.next_stage_order).toBe(2);
      expect(out.r.approver_role_of_next_stage).toBe("manager");
      expect(out.r.visible_status).toBe("applied");
      expect(out.state.current_stage).toBe(2);
    });

    test("a team lead cannot approve a team lead stage on another team's request", async () => {
      let id = "";
      await expect(
        asRole("authenticated", (tx) => transition(tx, id, "approve"), {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.colleagueEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["team_lead", null],
                ["manager", null],
              ]),
            );
            id = f.leaveRequestId;
          },
        }),
      ).rejects.toThrow(/can't act on this step/);
    });

    test("a team lead cannot approve a manager stage on their own team's request", async () => {
      let id = "";
      await expect(
        asRole("authenticated", (tx) => transition(tx, id, "approve"), {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["manager", null]]),
            );
            id = f.leaveRequestId;
          },
        }),
      ).rejects.toThrow(/can't act on this step/);
    });

    test("the SQL authority rules agree with canActorActOnStage for every persona, owner and stage role", async () => {
      const personas: Persona[] = [
        "employee",
        "team_lead",
        "manager",
        "hr_admin",
      ];
      const roleOf: Record<Persona, Role[]> = {
        employee: [],
        team_lead: ["team_lead"],
        manager: ["manager"],
        hr_admin: ["hr_admin"],
      };
      const stageRoles = ["team_lead", "manager", "hr_admin"] as const;
      const owners = ["same", "other"] as const;
      const mismatches: string[] = [];

      for (const persona of personas) {
        const cases: Record<string, string> = {};
        await asRole(
          "authenticated",
          async (tx, f) => {
            for (const owner of owners) {
              for (const stageRole of stageRoles) {
                const key = `${owner}/${stageRole}`;
                const requestId = cases[key]!;
                const sql = await tx
                  .savepoint(async (sp: Tx) => {
                    let outcome: string;
                    try {
                      const r = await transition(sp, requestId, "approve");
                      outcome =
                        r.status === "approved"
                          ? "allowed"
                          : `unexpected:${r.status}`;
                    } catch (err) {
                      const message = (err as Error).message;
                      outcome = /can't act on this step/.test(message)
                        ? "refused"
                        : `error:${message}`;
                    }
                    throw new SavepointOutcome(outcome);
                  })
                  .catch((err: unknown) => {
                    if (err instanceof SavepointOutcome) return err.outcome;
                    throw err;
                  });

                const topology =
                  owner === "same"
                    ? {
                        targetTeamId: f.teamId,
                        isTeamLeadOfTeam: persona === "team_lead",
                        isManagerOfTeam: persona === "manager",
                      }
                    : {
                        targetTeamId: f.otherTeamId,
                        isTeamLeadOfTeam: false,
                        isManagerOfTeam: false,
                      };
                const ts = canActorActOnStage(
                  { approver_role: stageRole as Role },
                  { employeeId: f.employeeId, roles: roleOf[persona] },
                  topology,
                )
                  ? "allowed"
                  : "refused";

                if (sql !== ts)
                  mismatches.push(`${persona} ${key}: sql=${sql} ts=${ts}`);
              }
            }
          },
          {
            persona,
            extraSeed: async (tx, f) => {
              for (const owner of owners) {
                const employeeId =
                  owner === "same"
                    ? f.teammateEmployeeId
                    : f.colleagueEmployeeId;
                for (const [i, stageRole] of stageRoles.entries()) {
                  const chain = await chainWith(tx, [[stageRole, null]]);
                  const id = await requestFor(
                    tx,
                    employeeId,
                    `2026-08-${10 + i}`,
                    f.attendanceCodeId,
                    chain,
                  );
                  cases[`${owner}/${stageRole}`] = id;
                }
              }
            },
          },
        );
      }
      expect(mismatches).toEqual([]);
    });

    test("the requester can never approve their own request, even as HR (L5)", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) => transition(tx, f.leaveRequestId, "approve"),
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, [["manager", null]]),
              );
            },
          },
        ),
      ).rejects.toThrow(/cannot approve or reject your own request/);
    });

    test("approve_complete is HR / Admin only", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) => transition(tx, f.leaveRequestId, "approve_complete"),
          {
            persona: "team_lead",
            extraSeed: async (tx, f) => {
              await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, [
                  ["team_lead", null],
                  ["manager", null],
                ]),
              );
            },
          },
        ),
      ).rejects.toThrow(/Only HR Admins can approve every remaining step/);
    });

    // ---- Stage approvals (L4) ---------------------------------------------------

    test("an HR approval at stage 1 leaves the request pending and writes no approved attendance entry (L4)", async () => {
      let id = "";
      let teammate = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const r = await transition(tx, id, "approve");
          const state = await stateOf(tx, "authenticated", id);
          const attendance = await asOwner<Array<{ approval_state: string }>>(
            tx,
            "authenticated",
            () => tx`
          SELECT approval_state FROM public.attendance_entries
          WHERE employee_id = ${teammate} AND date = '2026-09-01'`,
          );
          const balance = await balanceUsed(
            tx,
            "authenticated",
            teammate,
            f.attendanceCodeId,
          );
          return { r, state, attendance, balance };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id, approval_state, leave_request_id)
                   VALUES (${f.teammateEmployeeId}, '2026-09-01', ${f.attendanceCodeId}, 'applied', ${f.leaveRequestId})`;
            await addManagerOf(tx, f.teamId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["hr_admin", null],
                ["manager", null],
              ]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("pending");
      expect(out.r.visible_status).toBe("applied");
      expect(out.state.status).toBe("pending");
      expect(out.state.current_stage).toBe(2);
      expect(out.attendance.map((a) => a.approval_state)).toEqual(["applied"]);
      expect(out.balance).toBe(0);
    });

    test("the final approval consumes the balance and writes an approved attendance entry", async () => {
      let id = "";
      let teammate = "";
      let codeId = "";
      const out = await asRole(
        "authenticated",
        async (tx, _f) => {
          const r = await transition(tx, id, "approve");
          const attendance = await asOwner<
            Array<{ approval_state: string; leave_request_id: string | null }>
          >(
            tx,
            "authenticated",
            () => tx`
          SELECT approval_state, leave_request_id FROM public.attendance_entries
          WHERE employee_id = ${teammate} AND date = '2026-09-01'`,
          );
          return {
            r,
            attendance,
            used: await balanceUsed(tx, "authenticated", teammate, codeId),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            codeId = f.attendanceCodeId;
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["hr_admin", null]]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("approved");
      expect(out.r.visible_status).toBe("approved");
      expect(out.used).toBe(1);
      expect(out.attendance).toHaveLength(1);
      expect(out.attendance[0].approval_state).toBe("approved");
      expect(out.attendance[0].leave_request_id).toBe(id);
    });

    test("a team lead's final approval writes the attendance entry for someone else (self-punch check bypassed for the approver)", async () => {
      let id = "";
      let teammate = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(tx, id, "approve");
          const attendance = await asOwner<Array<{ approval_state: string }>>(
            tx,
            "authenticated",
            () => tx`
          SELECT approval_state FROM public.attendance_entries
          WHERE employee_id = ${teammate} AND date = '2026-09-01'`,
          );
          return { r, attendance };
        },
        {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["team_lead", null]]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("approved");
      expect(out.attendance.map((a) => a.approval_state)).toEqual(["approved"]);
    });

    test("approve_complete approves every remaining stage and records one event per stage", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(
            tx,
            id,
            "approve_complete",
            "Completing the chain",
          );
          return { r, events: await eventActions(tx, "authenticated", id) };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["manager", null],
                ["hr_admin", null],
              ]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("approved");
      // Every event in one transaction shares created_at, so compare the set, not the order.
      const approved = out.events
        .filter((e) => e.action === "approved")
        .map((e) => e.stage_order as number)
        .sort();
      expect(approved).toEqual([1, 2]);
    });

    // ---- Requester and HR stage (L5) -------------------------------------------

    test("an HR stage with nobody else to act, and no later stage, stops the request for review (L5)", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const r = await transition(tx, id, "approve");
          return {
            r,
            events: await eventActions(tx, "authenticated", id),
            state: await stateOf(tx, "authenticated", id),
          };
        },
        {
          persona: "manager",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["manager", null],
                ["hr_admin", null],
              ]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("pending");
      expect(out.r.needs_review).toBe(true);
      expect(out.r.notify_admin).toBe(true);
      expect(out.r.next_stage_order).toBe(2);
      expect(out.r.approver_role_of_next_stage).toBe("hr_admin");
      expect(out.state.status).toBe("pending");
      expect(out.state.current_stage).toBe(2);
      expect(out.events.map((e) => e.action)).toContain("needs_review");
    });

    test("an HR stage whose only HR user is the requester is not auto-approved on timeout (L5, F92)", async () => {
      let id = "";
      const out = await asRole(
        "service_role",
        async (tx) => {
          const r = await transition(tx, id, "timeout");
          return { r, state: await stateOf(tx, "service_role", id) };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            // The requester is the only HR user: they are also the fixture's signed-in HR account.
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["hr_admin", 1],
                ["manager", null],
              ]),
            );
            await addManagerOf(tx, f.teamId);
            await pastDue(tx, f.leaveRequestId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.stage_order_completed).toBeNull();
      expect(out.state.status).toBe("pending");
      expect(out.state.current_stage).toBe(1);
    });

    // ---- Reject and withdraw ----------------------------------------------------

    for (const comment of [null, "", "   "]) {
      test(`reject without a reason is refused (comment: ${JSON.stringify(comment)})`, async () => {
        await expect(
          asRole(
            "authenticated",
            (tx, f) => transition(tx, f.leaveRequestId, "reject", comment),
            {
              persona: "hr_admin",
              extraSeed: async (tx, f) => {
                await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
                await attach(
                  tx,
                  f.leaveRequestId,
                  await chainWith(tx, HR_STAGE_CHAIN),
                );
              },
            },
          ),
        ).rejects.toThrow(/A reason is required to reject a request/);
      });
    }

    test("an approved request cannot be withdrawn; its balance is unchanged (cancellation: 0083)", async () => {
      let refused = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          await tx
            .savepoint(async (sp: Tx) => {
              await transition(sp, f.leaveRequestId, "withdraw");
            })
            .catch((err: Error) => {
              refused = err.message;
            });
          return {
            state: await stateOf(tx, "authenticated", f.leaveRequestId),
            used: await balanceUsed(
              tx,
              "authenticated",
              f.employeeId,
              f.attendanceCodeId,
            ),
          };
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET status = 'approved', visible_status = 'approved' WHERE id = ${f.leaveRequestId}`;
            await tx`UPDATE public.leave_balances SET used_days = 1 WHERE id = ${f.leaveBalanceId}`;
          },
        },
      );
      expect(refused).toMatch(/cancellation request/);
      expect(out.state.status).toBe("approved");
      expect(out.used).toBe(1);
    });

    test("only the requester can withdraw", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) => transition(tx, f.leaveRequestId, "withdraw"),
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            },
          },
        ),
      ).rejects.toThrow(/Request not found/);
    });

    // ---- Stale and partial decisions (concurrency, L12) --------------------------

    test("a second decision on a request that has moved on is refused", async () => {
      let id = "";
      await expect(
        asRole(
          "authenticated",
          async (tx) => {
            const first = await transition(tx, id, "approve");
            expect(first.status).toBe("pending");
            // Same actor, same request, now on the manager stage: this decision is stale.
            return transition(tx, id, "approve");
          },
          {
            persona: "team_lead",
            extraSeed: async (tx, f) => {
              await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
              await addManagerOf(tx, f.teamId);
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, [
                  ["team_lead", null],
                  ["manager", null],
                ]),
              );
              id = f.leaveRequestId;
            },
          },
        ),
      ).rejects.toThrow(/can't act on this step/);
    });

    test("a failure in the final write rolls back the status, the events and the attendance entry (L12)", async () => {
      let id = "";
      let teammate = "";
      const out = await asRole(
        "authenticated",
        async (tx, _f) => {
          const error = await tx
            .savepoint(async (sp: Tx) => {
              await transition(sp, id, "approve");
            })
            .then(
              () => null,
              (err: Error) => err,
            );
          return {
            error,
            state: await stateOf(tx, "authenticated", id),
            events: await eventActions(tx, "authenticated", id),
            attendance: await asOwner<Array<{ approval_state: string }>>(
              tx,
              "authenticated",
              () => tx`
            SELECT approval_state FROM public.attendance_entries WHERE employee_id = ${teammate} AND date = '2026-09-01'`,
            ),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [["hr_admin", null]]),
            );
            // Make the balance write fail, after the status and events have been written.
            await tx`CREATE OR REPLACE FUNCTION public.zz_test_fail_balance() RETURNS trigger LANGUAGE plpgsql AS $$
                   BEGIN RAISE EXCEPTION 'balance write failed'; END $$`;
            await tx`CREATE TRIGGER zz_test_fail_balance BEFORE INSERT OR UPDATE ON public.leave_balances
                   FOR EACH ROW EXECUTE FUNCTION public.zz_test_fail_balance()`;
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.error?.message).toMatch(/balance write failed/);
      expect(out.state.status).toBe("pending");
      expect(out.state.visible_status).toBe("applied");
      expect(out.events).toEqual([]);
      expect(out.attendance).toEqual([]);
    });

    // ---- Timeouts (L6) ------------------------------------------------------------

    test("a browser caller cannot time out a request", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) => transition(tx, f.leaveRequestId, "timeout"),
          {
            persona: "team_lead",
            extraSeed: async (tx, f) => {
              await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
              await addManagerOf(tx, f.teamId);
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, [
                  ["team_lead", 1],
                  ["manager", null],
                ]),
              );
              await pastDue(tx, f.leaveRequestId);
            },
          },
        ),
      ).rejects.toThrow(/Only the approval scheduler/);
    });

    test("the scheduler moves an overdue, non-final stage on", async () => {
      let id = "";
      const out = await asRole(
        "service_role",
        async (tx) => {
          const r = await transition(tx, id, "timeout");
          return { r, events: await eventActions(tx, "service_role", id) };
        },
        {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await addManagerOf(tx, f.teamId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["team_lead", 1],
                ["manager", null],
              ]),
            );
            await pastDue(tx, f.leaveRequestId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.stage_order_completed).toBe(1);
      expect(out.r.next_stage_order).toBe(2);
      expect(out.r.status).toBe("pending");
      expect(out.events.map((e) => e.action)).toContain("auto_approved");
    });

    test("a timeout that is not yet due does nothing", async () => {
      let id = "";
      const out = await asRole(
        "service_role",
        async (tx) => transition(tx, id, "timeout"),
        {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await addManagerOf(tx, f.teamId);
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["team_lead", 1],
                ["manager", null],
              ]),
            );
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.stage_order_completed).toBeNull();
      expect(out.status).toBe("pending");
    });

    test("a timeout on a chain with no final approver leaves the request pending, skips nothing and consumes nothing (0133)", async () => {
      let id = "";
      let teammate = "";
      let codeId = "";
      const out = await asRole(
        "service_role",
        async (tx) => {
          const r = await transition(tx, id, "timeout");
          return {
            r,
            state: await stateOf(tx, "service_role", id),
            used: await balanceUsed(tx, "service_role", teammate, codeId),
            attendance: await asOwner<Array<{ approval_state: string }>>(
              tx,
              "service_role",
              () => tx`
            SELECT approval_state FROM public.attendance_entries WHERE employee_id = ${teammate} AND date = '2026-09-01'`,
            ),
          };
        },
        {
          persona: "team_lead",
          extraSeed: async (tx, f) => {
            teammate = f.teammateEmployeeId;
            codeId = f.attendanceCodeId;
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            // No manager for the team, so the final stage has nobody to act. 0133: a timeout must not
            // auto-approve past the end of a chain; the request stays pending and is escalated instead.
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, [
                ["team_lead", 1],
                ["manager", null],
              ]),
            );
            await pastDue(tx, f.leaveRequestId);
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("pending");
      expect(out.r.skipped_stage_orders ?? []).toEqual([]);
      expect(out.state.status).toBe("pending");
      expect(out.used).toBe(0);
      expect(out.attendance.map((a) => a.approval_state)).not.toEqual([
        "approved",
      ]);
    });

    test("a stage timeout is refused on the final stage by the database (L6)", async () => {
      await expect(
        asRole("service_role", (tx) => chainWith(tx, [["manager", 3]])),
      ).rejects.toThrow(/cannot have an auto-approve timeout/);
    });

    test("the database refuses to give the final stage a timeout after the fact (L6)", async () => {
      await expect(
        asRole("service_role", async (tx) => {
          const chain = await chainWith(tx, [["manager", null]]);
          await tx`UPDATE public.approval_chain_stages SET timeout_days = 2 WHERE chain_id = ${chain} AND stage_order = 1`;
        }),
      ).rejects.toThrow(/cannot have an auto-approve timeout/);
    });

    test("a non-final stage may carry a timeout", async () => {
      const chainId = await asRole("service_role", async (tx) =>
        chainWith(tx, [
          ["team_lead", 2],
          ["manager", null],
        ]),
      );
      expect(chainId).toBeTruthy();
    });

    // ---- Grants -----------------------------------------------------------------

    test("anon cannot execute transition_request", async () => {
      await expect(
        asRole(
          "anon",
          (tx, f) =>
            tx`SELECT public.transition_request(${f.leaveRequestId}::uuid, 'approve', null)`,
        ),
      ).rejects.toThrow(/permission denied/i);

      const [{ anon, authenticated }] = await asRole<
        Array<{ anon: boolean; authenticated: boolean }>
      >(
        "service_role",
        (tx) => tx`
      SELECT has_function_privilege('anon', 'public.transition_request(uuid,text,text)', 'EXECUTE') AS anon,
             has_function_privilege('authenticated', 'public.transition_request(uuid,text,text)', 'EXECUTE') AS authenticated`,
      );
      expect(anon).toBe(false);
      expect(authenticated).toBe(true);
    });

    test("signed-in users cannot run the internal balance and authority helpers directly", async () => {
      const [{ lock_balance, stage_has_approver }] = await asRole<
        Array<{ lock_balance: boolean; stage_has_approver: boolean }>
      >(
        "service_role",
        (tx) => tx`
      SELECT has_function_privilege('authenticated', 'public.lock_leave_balance(uuid,uuid,integer)', 'EXECUTE') AS lock_balance,
             has_function_privilege('authenticated', 'public.stage_has_approver(public.app_role,uuid)', 'EXECUTE') AS stage_has_approver`,
      );
      expect(lock_balance).toBe(false);
      expect(stage_has_approver).toBe(false);
    });
  },
);

/**
 * REM-011 (DB-04, ADR-0013, migration 0099): an approval or force-resolve of a request dated inside
 * a finalized or published payroll run is refused. The leave is recorded as a payroll adjustment in
 * the next period. A draft run does not lock the date.
 */
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: transition_request payroll lock",
  () => {
    const REFUSAL =
      /Payroll for 2026-09-01 is finalized, so this request can't be decided here/;

    /** A payroll run with the given status over the period. */
    async function payrollRunOver(
      tx: Tx,
      status: string,
      periodStart = "2026-09-01",
      periodEnd = "2026-09-30",
    ) {
      await tx`INSERT INTO public.payroll_runs (period_start, period_end, status)
      VALUES (${periodStart}, ${periodEnd}, ${status})`;
    }

    /** Attendance entries for the employee on the date, read as the connection owner. */
    async function attendanceCount(
      tx: Tx,
      role: "authenticated" | "service_role",
      employeeId: string,
      date: string,
    ): Promise<number> {
      return asOwner(tx, role, async () => {
        const [row] = await tx`
        SELECT count(*)::int AS n FROM public.attendance_entries
        WHERE employee_id = ${employeeId} AND date = ${date}`;
        return row.n as number;
      });
    }

    /** Run a call that is expected to fail, inside a savepoint. Returns the message, or null on success. */
    async function refusalOf(
      tx: Tx,
      run: () => Promise<unknown>,
    ): Promise<string | null> {
      await tx.unsafe("SAVEPOINT payroll_lock_check");
      try {
        await run();
        await tx.unsafe("RELEASE SAVEPOINT payroll_lock_check");
        return null;
      } catch (err) {
        await tx.unsafe("ROLLBACK TO SAVEPOINT payroll_lock_check");
        return (err as Error).message;
      }
    }

    for (const status of ["finalized", "published"] as const) {
      test(`approve is refused when a ${status} run covers the request date, and nothing moves`, async () => {
        let id = "";
        const out = await asRole(
          "authenticated",
          async (tx, f) => ({
            error: await refusalOf(tx, () => transition(tx, id, "approve")),
            state: await stateOf(tx, "authenticated", id),
            events: await eventActions(tx, "authenticated", id),
            attendance: await attendanceCount(
              tx,
              "authenticated",
              f.teammateEmployeeId,
              "2026-09-01",
            ),
            used: await balanceUsed(
              tx,
              "authenticated",
              f.teammateEmployeeId,
              f.attendanceCodeId,
            ),
          }),
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
              await attach(
                tx,
                f.leaveRequestId,
                await chainWith(tx, HR_STAGE_CHAIN),
              );
              await payrollRunOver(tx, status);
              id = f.leaveRequestId;
            },
          },
        );
        expect(out.error).toMatch(REFUSAL);
        expect(out.state.status).toBe("pending");
        expect(
          out.events.map((e: { action: string }) => e.action),
        ).not.toContain("approved");
        expect(out.attendance).toBe(0);
        expect(out.used).toBe(0);
      });
    }

    test("approve_complete is refused when a finalized run covers the request date, and the state is unchanged", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          const before = {
            state: await stateOf(tx, "authenticated", id),
            events: await eventActions(tx, "authenticated", id),
          };
          const error = await refusalOf(tx, () =>
            transition(tx, id, "approve_complete"),
          );
          return {
            error,
            before,
            after: {
              state: await stateOf(tx, "authenticated", id),
              events: await eventActions(tx, "authenticated", id),
            },
            attendance: await attendanceCount(
              tx,
              "authenticated",
              f.teammateEmployeeId,
              "2026-09-01",
            ),
            used: await balanceUsed(
              tx,
              "authenticated",
              f.teammateEmployeeId,
              f.attendanceCodeId,
            ),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, HR_STAGE_CHAIN),
            );
            await payrollRunOver(tx, "finalized");
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.error).toMatch(REFUSAL);
      expect(out.after).toEqual(out.before);
      expect(out.after.state.status).toBe("pending");
      expect(
        out.after.events.map((e: { action: string }) => e.action),
      ).not.toContain("approved");
      expect(out.attendance).toBe(0);
      expect(out.used).toBe(0);
    });

    test("force approve and force reject are refused when a finalized run covers the request date", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => {
          const approve = await refusalOf(tx, () =>
            transition(tx, id, "force_approve", "Forced"),
          );
          const reject = await refusalOf(tx, () =>
            transition(tx, id, "force_reject", "Forced"),
          );
          return {
            approve,
            reject,
            state: await stateOf(tx, "authenticated", id),
          };
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            // No chain: the request has no current stage, so only a force can resolve it.
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await payrollRunOver(tx, "finalized");
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.approve).toMatch(REFUSAL);
      expect(out.reject).toMatch(REFUSAL);
      expect(out.state.status).toBe("pending");
    });

    test("approve still works when the only locked run covers a different month", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => ({
          r: await transition(tx, id, "approve"),
          attendance: await attendanceCount(
            tx,
            "authenticated",
            f.teammateEmployeeId,
            "2026-09-01",
          ),
        }),
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, HR_STAGE_CHAIN),
            );
            await payrollRunOver(tx, "finalized", "2026-10-01", "2026-10-31");
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.r.status).toBe("approved");
      expect(out.attendance).toBe(1);
    });

    test("approve still works when the run covering the date is only a draft", async () => {
      let id = "";
      const out = await asRole(
        "authenticated",
        async (tx) => transition(tx, id, "approve"),
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.leave_requests SET employee_id = ${f.teammateEmployeeId} WHERE id = ${f.leaveRequestId}`;
            await attach(
              tx,
              f.leaveRequestId,
              await chainWith(tx, HR_STAGE_CHAIN),
            );
            await payrollRunOver(tx, "draft");
            id = f.leaveRequestId;
          },
        },
      );
      expect(out.status).toBe("approved");
    });
  },
);
