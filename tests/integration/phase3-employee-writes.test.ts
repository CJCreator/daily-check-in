/**
 * Employee record writes after migration 0076 (owner decision, 2026-10-29), real Postgres.
 *
 * The browser role may change only the shift times (0055). HR may change them for anyone; a manager
 * may change their own team's shift times (the recorded exception); a team lead may not.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";

async function setShiftOnColleague(persona: Persona): Promise<number> {
  return asRole(
    "authenticated",
    async (tx, f) => {
      const rows = await tx`
        UPDATE public.employees SET shift_start_time = '10:00'
        WHERE id = ${f.colleagueEmployeeId}
        RETURNING id`;
      return rows.length as number;
    },
    { persona },
  );
}

describe.skipIf(!testDbUrl)(
  "real Postgres: employee record writes (0076)",
  () => {
    test("HR can set a colleague's shift times", async () => {
      expect(await setShiftOnColleague("hr_admin")).toBe(1);
    });

    test("a manager can set their team's shift times (recorded exception)", async () => {
      const teammateOnly = async () =>
        asRole(
          "authenticated",
          async (tx, f) => {
            const rows = await tx`
            UPDATE public.employees SET shift_start_time = '10:00'
            WHERE id = ${f.teammateEmployeeId}
            RETURNING id`;
            return rows.length as number;
          },
          { persona: "manager" },
        );
      expect(await teammateOnly()).toBe(1);
    });

    test("a team lead cannot set a colleague's shift times", async () => {
      expect(await setShiftOnColleague("team_lead")).toBe(0);
    });
  },
);
