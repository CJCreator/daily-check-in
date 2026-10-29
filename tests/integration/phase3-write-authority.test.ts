/**
 * Attendance WRITE authority after migration 0071 (step 3.2), real Postgres.
 *
 * Each case updates one attendance entry as the caller and counts the rows the database allowed.
 * The entry lives on a past date unless the case says otherwise, so the self-today rule cannot
 * be what makes an update succeed.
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

/**
 * Returns how many rows the caller could update on the target's past-date entry.
 *
 * The update sets code P. The self-punch trigger (0036) refuses any non-manager, non-HR write
 * that uses a code which is not self-markable, so the code must be self-markable for a team lead
 * or skip-level manager to get past the trigger. P is self-markable and needs no approval.
 */
async function updatableRows(
  persona: Persona,
  targetOf: (f: Fixture) => string,
  seed?: (tx: any, f: Fixture) => Promise<void>,
): Promise<number> {
  return asRole(
    "authenticated",
    async (tx, f) => {
      const rows = await tx`
        UPDATE public.attendance_entries
        SET note = 'phase3 write check',
            code_id = (SELECT id FROM public.attendance_codes WHERE short_code = 'P')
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
  "real Postgres: attendance write authority (0071)",
  () => {
    test("a team lead can correct a teammate's past attendance", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.teammateEmployeeId, f);
      expect(
        await updatableRows("team_lead", (f) => f.teammateEmployeeId, seed),
      ).toBe(1);
    });

    test("an employee cannot correct a colleague's past attendance", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.colleagueEmployeeId, f);
      expect(
        await updatableRows("employee", (f) => f.colleagueEmployeeId, seed),
      ).toBe(0);
    });

    test("a skip-level manager can correct a report's past attendance", async () => {
      const seed = async (tx: any, f: Fixture) => {
        await tx`UPDATE public.employees SET skip_level_manager_id = ${f.employeeId} WHERE id = ${f.colleagueEmployeeId}`;
        await seedEntry(tx, f.colleagueEmployeeId, f);
      };
      expect(
        await updatableRows("employee", (f) => f.colleagueEmployeeId, seed),
      ).toBe(1);
    });

    test("an employee cannot backdate their own past attendance", async () => {
      const seed = async (tx: any, f: Fixture) =>
        seedEntry(tx, f.employeeId, f);
      expect(await updatableRows("employee", (f) => f.employeeId, seed)).toBe(
        0,
      );
    });
  },
);
