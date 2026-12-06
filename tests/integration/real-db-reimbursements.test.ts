/**
 * WP 6.7: reimbursement claims (migration 0096).
 *
 * Covers: an employee reads only their own claims and history; an approver reads and decides only
 * claims in their scope; nobody decides their own claim; HR steps in with force_approve and
 * force_reject; a rejection needs a reason; withdrawal is the claimant's, while pending; anon and
 * direct browser writes are denied; the decision function is not callable by anon; a paid claim cannot
 * change; finalize_payroll_run marks a run's claims paid atomically and refuses a claim that is no
 * longer payable; two approvers racing one claim produce exactly one decision.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case but the race rolls back; the race
 * commits its own rows and removes them again.
 */
import { describe, expect, test } from "bun:test";
import type { TransactionSql } from "postgres";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** One row of a raw SQL result; callers narrow the fields they read. */
type Row = Record<string, unknown>;

const suffix = () => Math.random().toString(36).slice(2, 10);

type SeededClaim = { claimId: string; documentId: string };
/** Claims planted by an extraSeed callback, keyed by the name each test reads them under. */
type ClaimBag = Record<string, SeededClaim>;

/** A receipt document and a claim for an employee, planted as the connection owner. */
async function seedClaim(
  tx: TransactionSql,
  employeeId: string,
  opts: {
    status?: string;
    amount?: number;
    expenseDate?: string;
    runId?: string;
    payslipId?: string;
  } = {},
): Promise<SeededClaim> {
  const [{ id: typeId }] =
    await tx`SELECT id FROM public.document_types WHERE key = 'receipt'`;
  const [{ id: categoryId }] =
    await tx`SELECT id FROM public.reimbursement_categories WHERE key = 'travel'`;
  const [{ id: documentId }] = await tx`
    INSERT INTO public.employee_documents
      (employee_id, type_id, title, file_name, storage_path, content_type, size_bytes)
    VALUES (${employeeId}, ${typeId}, 'Receipt', 'receipt.pdf',
            ${`${employeeId}/${crypto.randomUUID()}-receipt.pdf`}, 'application/pdf', 100)
    RETURNING id`;
  const status = opts.status ?? "pending";
  const [{ id: claimId }] = await tx`
    INSERT INTO public.reimbursement_claims
      (employee_id, category_id, amount, expense_date, description, receipt_document_id, status,
       payroll_run_id, payslip_id, paid_on)
    VALUES (${employeeId}, ${categoryId}, ${opts.amount ?? 500}, ${opts.expenseDate ?? "2030-12-10"},
            'Taxi to client', ${documentId}, ${status},
            ${opts.runId ?? null}, ${opts.payslipId ?? null},
            ${status === "paid" ? "2031-02-01" : null})
    RETURNING id`;
  await tx`INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id)
           VALUES (${claimId}, 'submitted', ${employeeId})`;
  return { claimId, documentId };
}

let savepointCounter = 0;
/** Run a statement in a savepoint. Returns the error message, or null when it succeeded. */
async function refused(
  tx: TransactionSql,
  run: () => Promise<unknown>,
): Promise<string | null> {
  const name = `sp_reimb_${++savepointCounter}`;
  await tx.unsafe(`SAVEPOINT ${name}`);
  try {
    await run();
    await tx.unsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    return null;
  } catch (err) {
    await tx.unsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    return (err as Error).message;
  }
}

async function transition(
  tx: TransactionSql,
  claimId: string,
  action: string,
  comment: string | null = null,
) {
  const [row] = await tx`
    SELECT public.transition_reimbursement(${claimId}::uuid, ${action}, ${comment}) AS r`;
  return typeof row.r === "string" ? JSON.parse(row.r) : row.r;
}

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(
  tx: TransactionSql,
  read: () => Promise<T>,
): Promise<T> {
  await tx`RESET ROLE`;
  try {
    return await read();
  } finally {
    await tx.unsafe(`SET LOCAL ROLE authenticated`);
  }
}

const claimRow = (tx: TransactionSql, id: string) =>
  asOwner(tx, async () => {
    const [row] = await tx`
      SELECT status, decided_by, decision_comment, forced, payroll_run_id, payslip_id,
             paid_on::text AS paid_on
      FROM public.reimbursement_claims WHERE id = ${id}`;
    return row as {
      status: string;
      decided_by: string | null;
      decision_comment: string | null;
      forced: boolean;
      payroll_run_id: string | null;
      payslip_id: string | null;
      paid_on: string | null;
    };
  });

const eventActions = (tx: TransactionSql, id: string) =>
  asOwner(tx, async () => {
    const rows = await tx`
      SELECT action FROM public.reimbursement_events WHERE claim_id = ${id} ORDER BY created_at, id`;
    return rows.map((r: Row) => r.action as string);
  });

/** Seed claims for the fixture's own employee, a teammate (same team) and the colleague (other team). */
function claimsSeed(out: {
  own?: SeededClaim;
  teammate?: SeededClaim;
  colleague?: SeededClaim;
}) {
  return async (tx: TransactionSql, f: Fixture) => {
    out.own = await seedClaim(tx, f.employeeId);
    out.teammate = await seedClaim(tx, f.teammateEmployeeId);
    out.colleague = await seedClaim(tx, f.colleagueEmployeeId);
  };
}

const personas: Persona[] = ["employee", "team_lead", "manager", "hr_admin"];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: reimbursement claims",
  () => {
    // ---------------------------------------------------------------- read matrix
    test("an employee reads only their own claims and history", async () => {
      const ids: ClaimBag = {};
      const rows = await asRole(
        "authenticated",
        async (tx) => ({
          claims: await tx`SELECT id FROM public.reimbursement_claims`,
          events: await tx`SELECT claim_id FROM public.reimbursement_events`,
        }),
        { persona: "employee", extraSeed: claimsSeed(ids) },
      );
      expect(rows.claims.map((r: Row) => r.id)).toEqual([ids.own.claimId]);
      expect(rows.events.map((r: Row) => r.claim_id)).toEqual([
        ids.own.claimId,
      ]);
    });

    test("a manager reads claims of the team they manage, not of other teams", async () => {
      const ids: ClaimBag = {};
      const rows = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT id FROM public.reimbursement_claims`,
        { persona: "manager", extraSeed: claimsSeed(ids) },
      );
      const seen = rows.map((r: Row) => r.id);
      expect(seen).toContain(ids.own.claimId);
      expect(seen).toContain(ids.teammate.claimId);
      expect(seen).not.toContain(ids.colleague.claimId);
    });

    test("a team lead reads claims of the team they lead, not of other teams", async () => {
      const ids: ClaimBag = {};
      const rows = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT id FROM public.reimbursement_claims`,
        { persona: "team_lead", extraSeed: claimsSeed(ids) },
      );
      const seen = rows.map((r: Row) => r.id);
      expect(seen).toContain(ids.teammate.claimId);
      expect(seen).not.toContain(ids.colleague.claimId);
    });

    test("HR reads every claim", async () => {
      const ids: ClaimBag = {};
      const rows = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT id FROM public.reimbursement_claims`,
        { persona: "hr_admin", extraSeed: claimsSeed(ids) },
      );
      const seen = rows.map((r: Row) => r.id);
      for (const c of [ids.own, ids.teammate, ids.colleague])
        expect(seen).toContain(c.claimId);
    });

    test("anon can read nothing and cannot call the decision function", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "anon",
        async (tx) => {
          expect(
            await refused(
              tx,
              () => tx`SELECT id FROM public.reimbursement_claims`,
            ),
          ).toMatch(/permission denied/i);
          expect(
            await refused(
              tx,
              () => tx`SELECT id FROM public.reimbursement_events`,
            ),
          ).toMatch(/permission denied/i);
          expect(
            await refused(
              tx,
              () =>
                tx`SELECT public.transition_reimbursement(${ids.own.claimId}::uuid, 'approve', null)`,
            ),
          ).toMatch(/permission denied/i);
        },
        { extraSeed: claimsSeed(ids) },
      );
    });

    test("everyone can read the category list", async () => {
      const rows = await asRole<Row[]>(
        "authenticated",
        (tx) =>
          tx`SELECT key FROM public.reimbursement_categories ORDER BY sort_order`,
      );
      expect(rows.map((r: Row) => r.key)).toEqual([
        "travel",
        "meals",
        "internet_phone",
        "medical",
        "office_supplies",
        "other",
      ]);
    });

    // ---------------------------------------------------------------- no browser writes
    for (const persona of personas) {
      test(`${persona}: direct inserts, updates and deletes are denied`, async () => {
        const ids: ClaimBag = {};
        await asRole(
          "authenticated",
          async (tx, f) => {
            const denied = /permission denied/i;
            expect(
              await refused(
                tx,
                () => tx`INSERT INTO public.reimbursement_claims
                (employee_id, category_id, amount, expense_date, description, receipt_document_id)
                SELECT ${f.employeeId}, c.id, 10, '2030-12-01', 'x', ${ids.own.documentId}
                FROM public.reimbursement_categories c LIMIT 1`,
              ),
            ).toMatch(denied);
            expect(
              await refused(
                tx,
                () =>
                  tx`UPDATE public.reimbursement_claims SET status = 'approved' WHERE id = ${ids.own.claimId}`,
              ),
            ).toMatch(denied);
            expect(
              await refused(
                tx,
                () =>
                  tx`UPDATE public.reimbursement_claims SET amount = 99999 WHERE id = ${ids.own.claimId}`,
              ),
            ).toMatch(denied);
            expect(
              await refused(
                tx,
                () =>
                  tx`DELETE FROM public.reimbursement_claims WHERE id = ${ids.own.claimId}`,
              ),
            ).toMatch(denied);
            expect(
              await refused(
                tx,
                () =>
                  tx`INSERT INTO public.reimbursement_events (claim_id, action) VALUES (${ids.own.claimId}, 'approved')`,
              ),
            ).toMatch(denied);
            expect(
              await refused(
                tx,
                () => tx`DELETE FROM public.reimbursement_events`,
              ),
            ).toMatch(denied);
            expect(
              await refused(
                tx,
                () =>
                  tx`INSERT INTO public.reimbursement_categories (key, label) VALUES ('x', 'X')`,
              ),
            ).toMatch(denied);
          },
          { persona, extraSeed: claimsSeed(ids) },
        );
      });
    }

    test("the decision functions are executable by signed-in users and the service role only", async () => {
      const rows = await asRole<Row[]>(
        "service_role",
        (tx) => tx`
        SELECT p.proname,
               has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
               has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec
        FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN ('transition_reimbursement', 'guard_reimbursement_claim',
                            'log_reimbursement_submitted', 'guard_reimbursement_event')`,
      );
      const byName = Object.fromEntries(rows.map((r: Row) => [r.proname, r]));
      expect(byName["transition_reimbursement"].anon_exec).toBe(false);
      expect(byName["transition_reimbursement"].auth_exec).toBe(true);
      for (const trigger of [
        "guard_reimbursement_claim",
        "log_reimbursement_submitted",
        "guard_reimbursement_event",
      ]) {
        expect(byName[trigger].anon_exec).toBe(false);
        expect(byName[trigger].auth_exec).toBe(false);
      }
    });

    // ---------------------------------------------------------------- decisions
    test("a manager approves a claim of their team: status, decider and history are written", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          const result = await transition(
            tx,
            ids.teammate.claimId,
            "approve",
            "Looks right",
          );
          expect(result).toMatchObject({ status: "approved", forced: false });
          const row = await claimRow(tx, ids.teammate.claimId);
          expect(row.status).toBe("approved");
          expect(row.decided_by).toBe(f.employeeId);
          expect(row.decision_comment).toBe("Looks right");
          expect(await eventActions(tx, ids.teammate.claimId)).toEqual([
            "submitted",
            "approved",
          ]);
        },
        { persona: "manager", extraSeed: claimsSeed(ids) },
      );
    });

    test("a team lead approves a claim of their team", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          const result = await transition(tx, ids.teammate.claimId, "approve");
          expect(result.status).toBe("approved");
        },
        { persona: "team_lead", extraSeed: claimsSeed(ids) },
      );
    });

    test("an approver cannot decide a claim outside their scope", async () => {
      for (const persona of ["manager", "team_lead"] as Persona[]) {
        const ids: ClaimBag = {};
        await asRole(
          "authenticated",
          async (tx) => {
            for (const action of ["approve", "reject"]) {
              expect(
                await refused(tx, () =>
                  transition(tx, ids.colleague.claimId, action, "no"),
                ),
              ).toMatch(/can't act on this claim/i);
            }
            expect((await claimRow(tx, ids.colleague.claimId)).status).toBe(
              "pending",
            );
          },
          { persona, extraSeed: claimsSeed(ids) },
        );
      }
    });

    test("a plain employee cannot approve or reject anyone's claim", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          for (const claim of [ids.teammate, ids.colleague]) {
            expect(
              await refused(tx, () => transition(tx, claim.claimId, "approve")),
            ).toMatch(/can't act on this claim/i);
          }
        },
        { persona: "employee", extraSeed: claimsSeed(ids) },
      );
    });

    test("nobody decides their own claim, whatever their role", async () => {
      for (const persona of ["team_lead", "manager", "hr_admin"] as Persona[]) {
        const ids: ClaimBag = {};
        await asRole(
          "authenticated",
          async (tx) => {
            for (const action of [
              "approve",
              "reject",
              "force_approve",
              "force_reject",
            ]) {
              expect(
                await refused(tx, () =>
                  transition(tx, ids.own.claimId, action, "x"),
                ),
              ).toMatch(/cannot approve or reject your own claim/i);
            }
            expect((await claimRow(tx, ids.own.claimId)).status).toBe(
              "pending",
            );
          },
          { persona, extraSeed: claimsSeed(ids) },
        );
      }
    });

    test("a rejection needs a reason and records it", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          expect(
            await refused(tx, () =>
              transition(tx, ids.teammate.claimId, "reject", "  "),
            ),
          ).toMatch(/reason is required/i);
          const result = await transition(
            tx,
            ids.teammate.claimId,
            "reject",
            "Receipt unreadable",
          );
          expect(result.status).toBe("rejected");
          const row = await claimRow(tx, ids.teammate.claimId);
          expect(row.decision_comment).toBe("Receipt unreadable");
          expect(await eventActions(tx, ids.teammate.claimId)).toEqual([
            "submitted",
            "rejected",
          ]);
        },
        { persona: "manager", extraSeed: claimsSeed(ids) },
      );
    });

    test("a decided claim cannot be decided again", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          await transition(tx, ids.teammate.claimId, "approve");
          for (const action of ["approve", "reject"]) {
            expect(
              await refused(tx, () =>
                transition(tx, ids.teammate.claimId, action, "late"),
              ),
            ).toMatch(/already resolved/i);
          }
          expect((await claimRow(tx, ids.teammate.claimId)).status).toBe(
            "approved",
          );
        },
        { persona: "manager", extraSeed: claimsSeed(ids) },
      );
    });

    test("HR steps in on any claim with force_approve and force_reject", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          const approved = await transition(
            tx,
            ids.colleague.claimId,
            "force_approve",
          );
          expect(approved).toMatchObject({ status: "approved", forced: true });
          expect((await claimRow(tx, ids.colleague.claimId)).forced).toBe(true);
          const rejected = await transition(
            tx,
            ids.teammate.claimId,
            "force_reject",
            "Not allowed",
          );
          expect(rejected).toMatchObject({ status: "rejected", forced: true });
        },
        { persona: "hr_admin", extraSeed: claimsSeed(ids) },
      );
    });

    test("only HR can force-resolve", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          expect(
            await refused(tx, () =>
              transition(tx, ids.teammate.claimId, "force_approve"),
            ),
          ).toMatch(/Only HR Admins can force-resolve/i);
        },
        { persona: "manager", extraSeed: claimsSeed(ids) },
      );
    });

    test("the claimant withdraws their own pending claim, and only that", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          expect(
            await refused(tx, () =>
              transition(tx, ids.teammate.claimId, "withdraw"),
            ),
          ).toMatch(/Claim not found/i);
          const result = await transition(tx, ids.own.claimId, "withdraw");
          expect(result.status).toBe("withdrawn");
          expect(await eventActions(tx, ids.own.claimId)).toEqual([
            "submitted",
            "withdrawn",
          ]);
          expect(
            await refused(tx, () =>
              transition(tx, ids.own.claimId, "withdraw"),
            ),
          ).toMatch(/Only a pending claim/i);
        },
        { persona: "employee", extraSeed: claimsSeed(ids) },
      );
    });

    test("an approved claim cannot be withdrawn", async () => {
      const own: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          expect(
            await refused(tx, () =>
              transition(tx, own.claim.claimId, "withdraw"),
            ),
          ).toMatch(/Only a pending claim/i);
        },
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            own.claim = await seedClaim(tx, f.employeeId, {
              status: "approved",
            });
          },
        },
      );
    });

    test("an unknown action is refused", async () => {
      const ids: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          expect(
            await refused(tx, () => transition(tx, ids.own.claimId, "pay")),
          ).toMatch(/Unknown action/i);
        },
        { persona: "hr_admin", extraSeed: claimsSeed(ids) },
      );
    });

    // ---------------------------------------------------------------- paid claims are final
    test("a paid claim cannot change, even for the table owner", async () => {
      const paid: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          await tx`RESET ROLE`;
          const denied = (sql: string) =>
            refused(tx, () => tx.unsafe(sql, [paid.claim.claimId]));
          expect(
            await denied(
              `UPDATE public.reimbursement_claims SET status = 'rejected' WHERE id = $1`,
            ),
          ).toMatch(/paid reimbursement claim cannot change/i);
          expect(
            await denied(
              `UPDATE public.reimbursement_claims SET decision_comment = 'x' WHERE id = $1`,
            ),
          ).toMatch(/paid reimbursement claim cannot change/i);
          expect(
            await denied(
              `UPDATE public.reimbursement_claims SET amount = 1 WHERE id = $1`,
            ),
          ).toMatch(/cannot be edited/i);
          expect(
            await denied(
              `DELETE FROM public.reimbursement_claims WHERE id = $1`,
            ),
          ).toMatch(/cannot be deleted/i);
          expect(
            await refused(tx, () =>
              tx.unsafe(`UPDATE public.reimbursement_events SET comment = 'x'`),
            ),
          ).toMatch(/append-only/i);
          void f;
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            paid.claim = await seedClaim(tx, f.teammateEmployeeId, {
              status: "paid",
              runId: f.payrollRunId,
              payslipId: f.payslipId,
            });
          },
        },
      );
    });

    test("the paid decision and the pay-out cannot go through the decision function", async () => {
      const paid: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx) => {
          for (const action of [
            "approve",
            "reject",
            "force_approve",
            "force_reject",
          ]) {
            expect(
              await refused(tx, () =>
                transition(tx, paid.claim.claimId, action, "x"),
              ),
            ).toMatch(/already resolved/i);
          }
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            paid.claim = await seedClaim(tx, f.teammateEmployeeId, {
              status: "paid",
              runId: f.payrollRunId,
              payslipId: f.payslipId,
            });
          },
        },
      );
    });

    test("a pending claim cannot jump to paid, and a paid claim needs its run and payslip", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          await tx`RESET ROLE`;
          expect(
            await refused(
              tx,
              () =>
                tx`UPDATE public.reimbursement_claims
                 SET status = 'paid', payroll_run_id = ${f.payrollRunId}, payslip_id = ${f.payslipId},
                     paid_on = '2031-02-01'
                 WHERE id = ${seeded.pending.claimId}`,
            ),
          ).toMatch(/must be approved before it is paid/i);
          expect(
            await refused(
              tx,
              () =>
                tx`UPDATE public.reimbursement_claims SET status = 'paid'
                 WHERE id = ${seeded.approved.claimId}`,
            ),
          ).toMatch(/reimbursement_claims_paid_fields/i);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.pending = await seedClaim(tx, f.teammateEmployeeId);
            seeded.approved = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
            });
          },
        },
      );
    });

    // ---------------------------------------------------------------- finalize pays claims
    /** Plants a draft-run payslip for the teammate that lists the given claims. */
    async function listOnPayslip(
      tx: TransactionSql,
      payslipId: string,
      items: { id: string; amount: number }[],
      total?: number,
    ) {
      const json = items.map((i) => ({
        claim_id: i.id,
        amount: i.amount,
        expense_date: "2030-12-10",
        category: "Travel",
        description: "Taxi to client",
      }));
      const sum = total ?? items.reduce((s, i) => s + i.amount, 0);
      await tx`UPDATE public.payslips
             SET reimbursements = ${sum}, reimbursement_items = ${tx.json(json)}
             WHERE id = ${payslipId}`;
    }

    test("finalize marks the run's claims paid with the run and payslip, history and audit rows", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          await tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`;
          for (const c of [seeded.a, seeded.b]) {
            const row = await claimRow(tx, c.claimId);
            expect(row.status).toBe("paid");
            expect(row.payroll_run_id).toBe(f.payrollRunId);
            expect(row.payslip_id).toBe(f.payslipId);
            expect(row.paid_on).not.toBeNull();
            expect(await eventActions(tx, c.claimId)).toEqual([
              "submitted",
              "paid",
            ]);
          }
          // The claim approved but not on the payslip waits for the next run.
          expect((await claimRow(tx, seeded.waiting.claimId)).status).toBe(
            "approved",
          );
          const run = await asOwner(tx, async () => {
            const [r] =
              await tx`SELECT status FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
            return r;
          });
          expect(run.status).toBe("finalized");
          const audit = await asOwner<Row[]>(
            tx,
            () => tx`SELECT entity_id, action FROM public.audit_logs
                   WHERE action = 'reimbursement_paid'
                     AND entity_id IN (${seeded.a.claimId}, ${seeded.b.claimId})`,
          );
          expect(audit.length).toBe(2);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.a = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
              amount: 500.5,
            });
            seeded.b = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
              amount: 99.5,
            });
            seeded.waiting = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
            });
            await listOnPayslip(tx, f.payslipId, [
              { id: seeded.a.claimId, amount: 500.5 },
              { id: seeded.b.claimId, amount: 99.5 },
            ]);
          },
        },
      );
    });

    test("a claim that is not payable aborts the finalize and leaves everything as it was", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          expect(
            await refused(
              tx,
              () =>
                tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`,
            ),
          ).toMatch(/no longer payable/i);
          const run = await asOwner(tx, async () => {
            const [r] =
              await tx`SELECT status FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
            return r;
          });
          expect(run.status).toBe("draft");
          // The good claim listed before the bad one was not left half paid.
          expect((await claimRow(tx, seeded.good.claimId)).status).toBe(
            "approved",
          );
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.good = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
            });
            // A claim that is still pending (or was paid by another run) must not be paid here.
            seeded.pending = await seedClaim(tx, f.teammateEmployeeId);
            await listOnPayslip(tx, f.payslipId, [
              { id: seeded.good.claimId, amount: 500 },
              { id: seeded.pending.claimId, amount: 500 },
            ]);
          },
        },
      );
    });

    test("a claim already paid by another run cannot be paid again", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          expect(
            await refused(
              tx,
              () =>
                tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`,
            ),
          ).toMatch(/no longer payable/i);
          const row = await claimRow(tx, seeded.paid.claimId);
          expect(row.status).toBe("paid");
          expect(row.payroll_run_id).toBe(seeded.otherRunId);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            const [{ id: otherRunId }] = await tx`
            INSERT INTO public.payroll_runs (period_start, period_end, status)
            VALUES ('2031-02-01', '2031-02-28', 'finalized') RETURNING id`;
            const [{ id: otherSlip }] = await tx`
            INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
            VALUES (${otherRunId}, ${f.teammateEmployeeId}, '2031-02-01', '2031-02-28') RETURNING id`;
            seeded.otherRunId = otherRunId;
            seeded.paid = await seedClaim(tx, f.teammateEmployeeId, {
              status: "paid",
              runId: otherRunId,
              payslipId: otherSlip,
            });
            await listOnPayslip(tx, f.payslipId, [
              { id: seeded.paid.claimId, amount: 500 },
            ]);
          },
        },
      );
    });

    test("a payslip whose reimbursements do not match its claims cannot be finalized", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          expect(
            await refused(
              tx,
              () =>
                tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`,
            ),
          ).toMatch(/do not match its claims/i);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.a = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
            });
            await listOnPayslip(
              tx,
              f.payslipId,
              [{ id: seeded.a.claimId, amount: 500 }],
              700,
            );
          },
        },
      );
    });

    test("a claim listed for another employee's payslip cannot be paid on it", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          expect(
            await refused(
              tx,
              () =>
                tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`,
            ),
          ).toMatch(/no longer payable/i);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.other = await seedClaim(tx, f.colleagueEmployeeId, {
              status: "approved",
            });
            await listOnPayslip(tx, f.payslipId, [
              { id: seeded.other.claimId, amount: 500 },
            ]);
          },
        },
      );
    });

    test("a claim dated after the period end cannot be paid by that run", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          expect(
            await refused(
              tx,
              () =>
                tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`,
            ),
          ).toMatch(/no longer payable/i);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.late = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
              expenseDate: "2031-03-01",
            });
            await listOnPayslip(tx, f.payslipId, [
              { id: seeded.late.claimId, amount: 500 },
            ]);
          },
        },
      );
    });

    test("a run with no claims still finalizes", async () => {
      await asRole(
        "authenticated",
        async (tx, f) => {
          await tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`;
          const run = await asOwner(tx, async () => {
            const [r] =
              await tx`SELECT status FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
            return r;
          });
          expect(run.status).toBe("finalized");
        },
        { persona: "hr_admin" },
      );
    });

    test("a finalized run's payslip, with its reimbursements, is immutable", async () => {
      const seeded: ClaimBag = {};
      await asRole(
        "authenticated",
        async (tx, f) => {
          await tx`SELECT public.finalize_payroll_run(${f.payrollRunId}::uuid)`;
          await tx`RESET ROLE`;
          expect(
            await refused(
              tx,
              () =>
                tx`UPDATE public.payslips SET reimbursements = 0, net_pay = 1 WHERE id = ${f.payslipId}`,
            ),
          ).toMatch(/Cannot modify payslips of a finalized payroll run/i);
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            seeded.a = await seedClaim(tx, f.teammateEmployeeId, {
              status: "approved",
            });
            await listOnPayslip(tx, f.payslipId, [
              { id: seeded.a.claimId, amount: 500 },
            ]);
          },
        },
      );
    });
  },
);

// ------------------------------------------------------------------ the race (committed rows)
describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: two approvers racing one claim",
  () => {
    test("exactly one decision is recorded; the other approver is refused", async () => {
      const { default: postgres } = await import("postgres");
      const admin = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
      const tag = suffix();
      const created: {
        users: string[];
        employees: string[];
        team?: string;
        document?: string;
        claim?: string;
      } = { users: [], employees: [] };

      async function person(
        tx: TransactionSql,
        label: string,
        teamId: string,
        manager: boolean,
      ) {
        const [{ id: userId }] = await tx`
        INSERT INTO auth.users (id, email)
        VALUES (gen_random_uuid(), ${`race-${label}-${tag}@example.test`}) RETURNING id`;
        const [{ id: employeeId }] = await tx`
        INSERT INTO public.employees (user_id, name, email, team_id)
        VALUES (${userId}, ${`Race ${label}`}, ${`race-emp-${label}-${tag}@example.test`}, ${teamId})
        RETURNING id`;
        if (manager) {
          await tx`INSERT INTO public.manager_teams (manager_employee_id, team_id) VALUES (${employeeId}, ${teamId})`;
          await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${userId}, 'manager')`;
        }
        created.users.push(userId);
        created.employees.push(employeeId);
        return { userId: userId as string, employeeId: employeeId as string };
      }

      let claimId = "";
      let managerA!: { userId: string; employeeId: string };
      let managerB!: { userId: string; employeeId: string };
      try {
        await admin.begin(async (tx: TransactionSql) => {
          await tx`SET LOCAL session_replication_role = replica`;
          const [{ id: teamId }] =
            await tx`INSERT INTO public.teams (name) VALUES (${`Race team ${tag}`}) RETURNING id`;
          created.team = teamId;
          const claimant = await person(tx, "claimant", teamId, false);
          managerA = await person(tx, "a", teamId, true);
          managerB = await person(tx, "b", teamId, true);
          const seeded = await seedClaim(tx, claimant.employeeId);
          created.document = seeded.documentId;
          created.claim = seeded.claimId;
          claimId = seeded.claimId;
        });

        const actAs = async (
          who: { userId: string },
          action: string,
          comment: string | null,
          hold: boolean,
        ) => {
          const sql = postgres(testDbUrl!, { max: 1, onnotice: () => {} });
          try {
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            const run = sql
              .begin(async (tx: TransactionSql) => {
                await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: who.userId, role: "authenticated", aal: "aal2" })}, true)`;
                await tx`SELECT set_config('request.jwt.claim.sub', ${who.userId}, true)`;
                await tx.unsafe("SET LOCAL ROLE authenticated");
                const result = await transition(tx, claimId, action, comment);
                if (hold) await gate;
                return result;
              })
              .then(
                (value: unknown) => ({ ok: true as const, value }),
                (error: Error) => ({
                  ok: false as const,
                  error: error.message,
                }),
              );
            return { run, release, close: () => sql.end() };
          } catch (e) {
            await sql.end();
            throw e;
          }
        };

        // A decides first and holds its transaction open (holding the row lock); B decides meanwhile.
        const a = await actAs(managerA, "approve", null, true);
        await new Promise((r) => setTimeout(r, 300));
        const b = await actAs(managerB, "reject", "Duplicate receipt", false);
        await new Promise((r) => setTimeout(r, 300));
        a.release();
        const [resultA, resultB] = await Promise.all([a.run, b.run]);
        await a.close();
        await b.close();

        expect(resultA.ok).toBe(true);
        expect(resultB.ok).toBe(false);
        if (!resultB.ok) expect(resultB.error).toMatch(/already resolved/i);

        const [row] = await admin`
        SELECT status, decided_by FROM public.reimbursement_claims WHERE id = ${claimId}`;
        expect(row.status).toBe("approved");
        expect(row.decided_by).toBe(managerA.employeeId);
        const events = await admin`
        SELECT action FROM public.reimbursement_events WHERE claim_id = ${claimId} ORDER BY created_at, id`;
        expect(events.map((e: Row) => e.action)).toEqual([
          "submitted",
          "approved",
        ]);
      } finally {
        await admin.begin(async (tx: TransactionSql) => {
          await tx`SET LOCAL session_replication_role = replica`;
          if (created.claim) {
            await tx`DELETE FROM public.reimbursement_events WHERE claim_id = ${created.claim}`;
            await tx`DELETE FROM public.reimbursement_claims WHERE id = ${created.claim}`;
          }
          if (created.document)
            await tx`DELETE FROM public.employee_documents WHERE id = ${created.document}`;
          if (created.employees.length) {
            await tx`DELETE FROM public.manager_teams WHERE manager_employee_id = ANY(${created.employees}::uuid[])`;
            await tx`DELETE FROM public.employees WHERE id = ANY(${created.employees}::uuid[])`;
          }
          if (created.users.length) {
            await tx`DELETE FROM public.user_roles WHERE user_id = ANY(${created.users}::uuid[])`;
            await tx`DELETE FROM auth.users WHERE id = ANY(${created.users}::uuid[])`;
          }
          if (created.team)
            await tx`DELETE FROM public.teams WHERE id = ${created.team}`;
        });
        await admin.end();
      }
    });
  },
);
