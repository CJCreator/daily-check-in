/**
 * Employee record writes after migration 0098, real Postgres.
 *
 * The browser role holds no write privilege on employees at all: the shift start and end times,
 * the last columns it could update (0055), are now written by the setEmployeeShift server function
 * (service role, permission check, audit row). Row policies on employees stay in place as a second
 * line, but with no privilege nobody reaches them: HR, a manager and a team lead are all refused.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Persona } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

async function setShiftOnColleague(persona: Persona): Promise<string> {
  try {
    await asRole(
      "authenticated",
      async (tx, f) => {
        await tx`
        UPDATE public.employees SET shift_start_time = '10:00'
        WHERE id = ${f.colleagueEmployeeId}`;
      },
      { persona },
    );
    return "applied";
  } catch (err) {
    if (/permission denied/i.test((err as Error).message)) return "refused";
    throw err;
  }
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: employee record writes (0098)",
  () => {
    for (const persona of [
      "hr_admin",
      "manager",
      "team_lead",
      "employee",
    ] as Persona[]) {
      test(`${persona} cannot write shift times through the data API`, async () => {
        expect(await setShiftOnColleague(persona)).toBe("refused");
      });
    }

    test("the browser role holds no column privilege to update employees", async () => {
      const rows = await asRole<{ attname: string }[]>(
        "service_role",
        (tx) => tx`
        SELECT a.attname
        FROM pg_attribute a
        WHERE a.attrelid = 'public.employees'::regclass AND a.attnum > 0 AND NOT a.attisdropped
          AND (has_column_privilege('authenticated', 'public.employees', a.attname, 'UPDATE')
            OR has_column_privilege('authenticated', 'public.employees', a.attname, 'INSERT'))`,
      );
      expect(rows.map((r: any) => r.attname)).toEqual([]);
    });
  },
);
