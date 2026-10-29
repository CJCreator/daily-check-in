/**
 * Attendance WRITE authority after migrations 0071 and 0072 (step 3.2), real Postgres.
 *
 * Decided rules (owner, 2026-10-29):
 *   - HR and the skip-level manager may enter any attendance code for the employee.
 *   - A team lead may enter only self-markable codes (P, WFH, OD) for their team.
 *   - An employee may never change a colleague's entry, and cannot backdate their own.
 *
 * Each case updates one past-date entry as the caller and counts the rows the database allowed.
 */
import { describe, expect, test } from "bun:test";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";

const PAST_DATE = "2026-09-07";

const employeeRole = async (tx: any, f: Fixture) => {
  await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'employee')`;
};

async function seedEntry(tx: any, employeeId: string, f: Fixture) {
  await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id)
    VALUES (${employeeId}, ${PAST_DATE}, ${f.attendanceCodeId})`;
}

/** Updates the target's past-date entry to the given short code and returns the rows changed. */
async function setCode(
  persona: Persona,
  targetOf: (f: Fixture) => string,
  shortCode: string,
  seed?: (tx: any, f: Fixture) => Promise<void>,
): Promise<number> {
  return asRole(
    "authenticated",
    async (tx, f) => {
      const rows = await tx`
        UPDATE public.attendance_entries
        SET note = 'phase3 write check',
            code_id = (SELECT id FROM public.attendance_codes WHERE short_code = ${shortCode})
        WHERE employee_id = ${targetOf(f)} AND date = ${PAST_DATE}
        RETURNING id`;
      return rows.length as number;
    },
    {
      persona,
      extraSeed: async (tx, f) => {
        await employeeRole(tx, f);
        await seed?.(tx, f);
      },
    },
  );
}

describe.skipIf(!testDbUrl)(
  "real Postgres: attendance write authority (0071, 0072)",
  () => {
    test("a skip-level manager may enter a leave code for a report", async () => {
      const seed = async (tx: any, f: Fixture) => {
        await tx`UPDATE public.employees SET skip_level_manager_id = ${f.employeeId} WHERE id = ${f.colleagueEmployeeId}`;
        await seedEntry(tx, f.colleagueEmployeeId, f);
      };
      expect(
        await setCode("employee", (f) => f.colleagueEmployeeId, "SL", seed),
      ).toBe(1);
    });

    test("HR may enter a leave code for any employee", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.colleagueEmployeeId, f);
      expect(
        await setCode("hr_admin", (f) => f.colleagueEmployeeId, "SL", seed),
      ).toBe(1);
    });

    test("a team lead may enter a self-markable code for a teammate", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.teammateEmployeeId, f);
      expect(
        await setCode("team_lead", (f) => f.teammateEmployeeId, "P", seed),
      ).toBe(1);
    });

    test("a team lead may NOT enter a leave code for a teammate", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.teammateEmployeeId, f);
      await expect(
        setCode("team_lead", (f) => f.teammateEmployeeId, "SL", seed),
      ).rejects.toThrow(/cannot be self-marked/);
    });

    test("an employee cannot change a colleague's past attendance", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.colleagueEmployeeId, f);
      expect(
        await setCode("employee", (f) => f.colleagueEmployeeId, "P", seed),
      ).toBe(0);
    });

    test("an employee cannot backdate their own past attendance", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.employeeId, f);
      expect(await setCode("employee", (f) => f.employeeId, "P", seed)).toBe(0);
    });
  },
);
