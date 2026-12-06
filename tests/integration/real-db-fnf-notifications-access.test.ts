/**
 * Who can see settlements, clearances and notifications, and who can change them, against a real
 * Postgres. This completes the role x table matrix the 2026-09-17 audit asked for (D16), which named
 * leave requests, payslips, notifications and the F&F tables.
 *
 * The rules under test: an employee sees their own settlement and its clearances only once it is
 * settled; nobody else's, and managers and team leads see none; HR sees all. Notifications are private
 * to their recipient, HR included. Nobody but HR writes F&F rows, and nobody can address a notification
 * to someone else.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL); every case rolls back.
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

const PERSONAS: Persona[] = ["employee", "team_lead", "manager", "hr_admin"];
const MARK_DATE = "2031-02-01"; // tags the rows this file plants

/** A settlement for each of: the signed-in employee, their teammate, and a colleague on another team. */
function plantSettlements(ownStatus: "draft" | "settled") {
  return async (tx: TransactionSql, f: Fixture) => {
    const rows: [string, string][] = [
      [f.employeeId, ownStatus],
      [f.teammateEmployeeId, "settled"],
      [f.colleagueEmployeeId, "settled"],
    ];
    for (const [employeeId, status] of rows) {
      const [{ id }] = await tx`INSERT INTO public.fnf_settlements
        (employee_id, status, resignation_date, last_working_day)
        VALUES (${employeeId}, ${status}, ${MARK_DATE}, ${MARK_DATE}) RETURNING id`;
      await tx`INSERT INTO public.fnf_clearances (settlement_id, checkpoint_name, department)
        VALUES (${id}, 'Laptop returned', 'IT')`;
    }
  };
}

const settlementsSeen = (persona: Persona, ownStatus: "draft" | "settled") =>
  asRole(
    "authenticated",
    async (tx) => ({
      settlements: (
        await tx`SELECT 1 FROM public.fnf_settlements WHERE resignation_date = ${MARK_DATE}`
      ).length,
      clearances: (
        await tx`SELECT 1 FROM public.fnf_clearances c
                 JOIN public.fnf_settlements s ON s.id = c.settlement_id WHERE s.resignation_date = ${MARK_DATE}`
      ).length,
    }),
    { persona, extraSeed: plantSettlements(ownStatus) },
  );

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: final settlement visibility",
  () => {
    const expected: Record<Persona, number> = {
      employee: 1,
      team_lead: 1,
      manager: 1,
      hr_admin: 3,
    };
    for (const persona of PERSONAS) {
      test(`${persona} sees ${expected[persona]} settled settlement(s) and clearance(s): their own, never a colleague's`, async () => {
        const seen = await settlementsSeen(persona, "settled");
        expect(seen.settlements).toBe(expected[persona]);
        expect(seen.clearances).toBe(expected[persona]);
      });
    }

    test("an employee cannot see their own settlement while it is still a draft", async () => {
      const seen = await settlementsSeen("employee", "draft");
      expect(seen).toEqual({ settlements: 0, clearances: 0 });
    });

    test("HR still sees drafts", async () => {
      const seen = await settlementsSeen("hr_admin", "draft");
      expect(seen.settlements).toBe(3);
    });
  },
);

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: only HR writes F&F rows",
  () => {
    for (const persona of ["employee", "team_lead", "manager"] as Persona[]) {
      test(`${persona} cannot create, change or delete a settlement`, async () => {
        const outcome = await asRole(
          "authenticated",
          async (tx, f) => {
            const results: string[] = [];
            const attempt = async (
              label: string,
              run: () => Promise<{ count: number }>,
            ) => {
              await tx.unsafe("SAVEPOINT s");
              try {
                const r = await run();
                results.push(
                  r.count > 0 ? `${label}: applied` : `${label}: no-op`,
                );
              } catch {
                results.push(`${label}: refused`);
              }
              await tx.unsafe("ROLLBACK TO SAVEPOINT s");
            };
            await attempt(
              "insert",
              () =>
                tx`INSERT INTO public.fnf_settlements (employee_id, resignation_date, last_working_day)
               VALUES (${f.employeeId}, ${MARK_DATE}, ${MARK_DATE})`,
            );
            await attempt(
              "update",
              () =>
                tx`UPDATE public.fnf_settlements SET status = 'settled' WHERE employee_id = ${f.employeeId}`,
            );
            await attempt(
              "delete",
              () =>
                tx`DELETE FROM public.fnf_settlements WHERE employee_id = ${f.employeeId}`,
            );
            await attempt(
              "clearance",
              () => tx`UPDATE public.fnf_clearances SET status = 'cleared'`,
            );
            return results;
          },
          { persona, extraSeed: plantSettlements("draft") },
        );
        for (const line of outcome) expect(line).not.toMatch(/applied$/);
      });
    }
  },
);

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: notifications are private to their recipient",
  () => {
    const plantNotifications = async (tx: TransactionSql, f: Fixture) => {
      const [{ id: otherUser }] = await tx`INSERT INTO auth.users (id, email)
      VALUES (gen_random_uuid(), 'other-recipient@example.test') RETURNING id`;
      await tx`INSERT INTO public.notifications (user_id, type, message) VALUES (${f.userId}, 'note', 'mine')`;
      await tx`INSERT INTO public.notifications (user_id, type, message) VALUES (${otherUser}, 'note', 'theirs')`;
    };

    for (const persona of PERSONAS) {
      test(`${persona} sees only their own notification, HR included`, async () => {
        const rows = await asRole<Row[]>(
          "authenticated",
          (tx) =>
            tx`SELECT message FROM public.notifications WHERE type = 'note'`,
          { persona, extraSeed: plantNotifications },
        );
        expect(rows.map((r) => r.message)).toEqual(["mine"]);
      });
    }

    test("a signed-in user can mark their own notification read but not someone else's", async () => {
      const { own, other } = await asRole(
        "authenticated",
        async (tx) => ({
          own: (
            await tx`UPDATE public.notifications SET read_at = now() WHERE message = 'mine'`
          ).count,
          other: (
            await tx`UPDATE public.notifications SET read_at = now() WHERE message = 'theirs'`
          ).count,
        }),
        { persona: "employee", extraSeed: plantNotifications },
      );
      expect(own).toBe(1);
      expect(other).toBe(0);
    });

    test("nobody can address a notification to another user", async () => {
      await expect(
        asRole(
          "authenticated",
          (tx, f) =>
            tx`INSERT INTO public.notifications (user_id, type, message)
             VALUES (${f.colleagueEmployeeId}, 'note', 'spoofed')`,
          { persona: "manager" },
        ),
      ).rejects.toThrow(
        /row-level security|permission denied|violates foreign key/i,
      );
    });
  },
);
