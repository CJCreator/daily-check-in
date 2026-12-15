/**
 * WP 4.6: payroll runs are immutable once finalized, and publish needs a second person (D11).
 * Migration 0082 adds the triggers and the finalize / publish RPCs.
 *
 * Covers: finalized payslips, run rows and blocker overrides refuse changes and deletes; the
 * preparer id is recorded from the session (a client-supplied value is ignored); the preparer
 * cannot publish their own run; a different HR or Admin user can; an employee cannot publish;
 * a call with no signed-in user is refused.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Every case rolls back.
 */
import type postgres from "postgres";
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const suffix = () => Math.random().toString(36).slice(2, 10);

/** Read as the connection owner, then go back to the role the call runs as. */
async function asOwner<T>(
  tx: postgres.TransactionSql,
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

/** Sign the session in as another user (the JWT claims PostgREST would set). */
async function signInAs(tx: postgres.TransactionSql, userId: string) {
  await tx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated", aal: "aal2" })}, true)`;
  await tx`SELECT set_config('request.jwt.claim.sub', ${userId}, true)`;
}

/** Add an HR or admin user with an employee record, seeded while triggers are off. */
async function addStaff(
  tx: postgres.TransactionSql,
  role: "hr_admin" | "admin" | "employee",
) {
  const [{ uid }] = await tx`
    INSERT INTO auth.users (id, email) VALUES (gen_random_uuid(), ${`staff-${suffix()}@example.test`})
    RETURNING id AS uid`;
  await tx`
    INSERT INTO public.employees (user_id, name, email)
    VALUES (${uid}, 'Fixture Staff', ${`staff-emp-${suffix()}@example.test`})`;
  if (role !== "employee") {
    await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${uid}, ${role}::public.app_role)`;
  }
  return uid as string;
}

/** Finalize as the signed-in user, through the RPC the server function calls. */
async function finalizeAs(tx: postgres.TransactionSql, runId: string) {
  await tx`SELECT public.finalize_payroll_run(${runId}::uuid)`;
}

async function publishAs(tx: postgres.TransactionSql, runId: string) {
  await tx`SELECT public.publish_payroll_run(${runId}::uuid)`;
}

/** Finalize the fixture run while triggers are off, so the attempt under test runs on a locked run. */
const lockedRun =
  (preparer: "fixture" | "none") =>
  async (tx: postgres.TransactionSql, f: Fixture) => {
    await tx`
      UPDATE public.payroll_runs
         SET status = 'finalized', finalized_at = now(),
             prepared_by_user_id = ${preparer === "fixture" ? f.userId : null}
       WHERE id = ${f.payrollRunId}`;
  };

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: payroll finalized immutability (0082)",
  () => {
    // ---- Recording who prepared and who confirmed ------------------------------

    test("finalize records the preparer from the session", async () => {
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          await finalizeAs(tx, f.payrollRunId);
          return asOwner(tx, "authenticated", async () => {
            const [row] = await tx`
            SELECT status, prepared_by_user_id, confirmed_by_user_id
              FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
            return row;
          });
        },
        { persona: "hr_admin" },
      );
      expect(out.status).toBe("finalized");
      expect(out.prepared_by_user_id).toBeTruthy();
      expect(out.confirmed_by_user_id).toBeNull();
    });

    test("a preparer id sent by the client is overwritten by auth.uid()", async () => {
      const out = await asRole(
        "owner",
        async (tx, f) => {
          const forged = "00000000-0000-4000-8000-00000000beef";
          await tx`
          UPDATE public.payroll_runs
             SET status = 'finalized', finalized_at = now(), prepared_by_user_id = ${forged}
           WHERE id = ${f.payrollRunId}`;
          const [row] = await tx`
          SELECT prepared_by_user_id FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
          return {
            forged,
            prepared: row.prepared_by_user_id as string,
            me: f.userId,
          };
        },
        { persona: "hr_admin" },
      );
      expect(out.prepared).toBe(out.me);
      expect(out.prepared).not.toBe(out.forged);
    });

    test("finalizing with no signed-in user is refused", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`SELECT set_config('request.jwt.claims', '', true)`;
            await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
            await tx`
            UPDATE public.payroll_runs SET status = 'finalized' WHERE id = ${f.payrollRunId}`;
          },
          { persona: "hr_admin" },
        ),
      ).rejects.toThrow(/Sign in to finalize/);
    });

    test("a draft run cannot jump straight to published", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`UPDATE public.payroll_runs SET status = 'published' WHERE id = ${f.payrollRunId}`;
          },
          { persona: "hr_admin" },
        ),
      ).rejects.toThrow(/can only be finalized/);
    });

    // ---- Finalized is locked ---------------------------------------------------

    test("a finalized payslip cannot be changed", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`UPDATE public.payslips SET net_pay = 999999 WHERE id = ${f.payslipId}`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(/Cannot modify payslips of a finalized payroll run/);
    });

    test("a finalized payslip cannot be deleted", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`DELETE FROM public.payslips WHERE id = ${f.payslipId}`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(/Cannot delete payslips of a finalized payroll run/);
    });

    test("no payslip can be added to a finalized run", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`
            INSERT INTO public.payslips (payroll_run_id, employee_id, period_start, period_end)
            VALUES (${f.payrollRunId}, ${f.colleagueEmployeeId}, '2031-01-01', '2031-01-31')`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(/Cannot add payslips to a finalized payroll run/);
    });

    test("a finalized run cannot be edited, reverted or deleted", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`UPDATE public.payroll_runs SET rule_snapshot = '{}' WHERE id = ${f.payrollRunId}`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(/Cannot modify a finalized payroll run/);

      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`UPDATE public.payroll_runs SET status = 'draft' WHERE id = ${f.payrollRunId}`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(
        /Use Reopen draft to move a finalized payroll run back to draft/,
      );

      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`DELETE FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(/Cannot delete a finalized payroll run/);
    });

    test("the publish step may still store a payslip's PDF path while the run is finalized", async () => {
      const pdf = await asRole(
        "owner",
        async (tx, f) => {
          await tx`UPDATE public.payslips SET pdf_url = 'teammate/run.pdf' WHERE id = ${f.payslipId}`;
          const [row] =
            await tx`SELECT pdf_url FROM public.payslips WHERE id = ${f.payslipId}`;
          return row.pdf_url as string;
        },
        { persona: "hr_admin", extraSeed: lockedRun("fixture") },
      );
      expect(pdf).toBe("teammate/run.pdf");
    });

    test("a run's blocker overrides cannot change once it is finalized", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`
            INSERT INTO public.payroll_run_overrides (payroll_run_id, leave_request_id, note)
            VALUES (${f.payrollRunId}, ${f.leaveRequestId}, 'late')`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(/Cannot change blocker overrides/);
    });

    // ---- Second-person publish (D11) -------------------------------------------

    test("the preparer cannot publish their own run", async () => {
      await expect(
        asRole("authenticated", (tx, f) => publishAs(tx, f.payrollRunId), {
          persona: "hr_admin",
          extraSeed: lockedRun("fixture"),
        }),
      ).rejects.toThrow(/cannot publish it/);
    });

    test("a run with no recorded preparer cannot be published", async () => {
      await expect(
        asRole("authenticated", (tx, f) => publishAs(tx, f.payrollRunId), {
          persona: "hr_admin",
          extraSeed: lockedRun("none"),
        }),
      ).rejects.toThrow(/finalized before the two-person rule.*Re-run payroll/);
    });

    test("a different HR user confirms, and the confirmer id comes from the session", async () => {
      let confirmer = "";
      const out = await asRole(
        "authenticated",
        async (tx, f) => {
          await signInAs(tx, confirmer);
          await publishAs(tx, f.payrollRunId);
          return asOwner(tx, "authenticated", async () => {
            const [row] = await tx`
            SELECT status, prepared_by_user_id, confirmed_by_user_id
              FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
            return { row, confirmer, preparer: f.userId };
          });
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await lockedRun("fixture")(tx, f);
            confirmer = await addStaff(tx, "hr_admin");
          },
        },
      );
      expect(out.row.status).toBe("published");
      expect(out.row.confirmed_by_user_id).toBe(out.confirmer);
      expect(out.row.prepared_by_user_id).toBe(out.preparer);
    });

    test("an admin can confirm a run another HR user prepared", async () => {
      let admin = "";
      const status = await asRole(
        "authenticated",
        async (tx, f) => {
          await signInAs(tx, admin);
          await publishAs(tx, f.payrollRunId);
          return asOwner(tx, "authenticated", async () => {
            const [row] =
              await tx`SELECT status FROM public.payroll_runs WHERE id = ${f.payrollRunId}`;
            return row.status as string;
          });
        },
        {
          persona: "hr_admin",
          extraSeed: async (tx, f) => {
            await lockedRun("fixture")(tx, f);
            admin = await addStaff(tx, "admin");
          },
        },
      );
      expect(status).toBe("published");
    });

    test("an employee cannot publish, even a run someone else prepared", async () => {
      let employee = "";
      await expect(
        asRole(
          "authenticated",
          async (tx, f) => {
            await signInAs(tx, employee);
            await publishAs(tx, f.payrollRunId);
          },
          {
            persona: "hr_admin",
            extraSeed: async (tx, f) => {
              await lockedRun("fixture")(tx, f);
              employee = await addStaff(tx, "employee");
            },
          },
        ),
      ).rejects.toThrow(/Only HR \/ Admin can publish payroll/);
    });

    test("publish with no signed-in user is refused", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) => {
            await tx`SELECT set_config('request.jwt.claims', '', true)`;
            await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
            await tx`
            UPDATE public.payroll_runs SET status = 'published' WHERE id = ${f.payrollRunId}`;
          },
          { persona: "hr_admin", extraSeed: lockedRun("fixture") },
        ),
      ).rejects.toThrow(
        /Sign in to publish|can only be finalized|Cannot modify/,
      );
    });
  },
);
