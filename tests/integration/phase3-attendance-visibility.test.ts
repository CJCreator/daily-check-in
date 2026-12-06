/**
 * Attendance entry and work-session READ visibility after migration 0070 (step 3.2), real Postgres.
 *
 * The fixture's signed-in employee is the caller. The colleague sits on another team.
 */
import { describe, expect, test } from "bun:test";
import type { Sql } from "postgres";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const employeeRole = async (tx: Sql, f: Fixture) => {
  await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'employee')`;
};

async function visibleEntryCount(
  persona: Persona,
  employeeOf: (f: Fixture) => string,
  seed?: (tx: Sql, f: Fixture) => Promise<void>,
): Promise<number> {
  return asRole(
    "authenticated",
    async (tx, f) => {
      const [row] = await tx`
        SELECT count(*)::int AS n FROM public.attendance_entries
        WHERE employee_id = ${employeeOf(f)}`;
      return row.n as number;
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

const seedColleagueEntry = async (tx: Sql, f: Fixture) => {
  await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id)
    SELECT ${f.colleagueEmployeeId}, '2026-09-04', ${f.attendanceCodeId}`;
};

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: attendance visibility (0070)",
  () => {
    test("an employee sees their own attendance entries", async () => {
      const seedOwnEntry = async (tx: Sql, f: Fixture) => {
        await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id)
          SELECT ${f.employeeId}, '2026-09-06', ${f.attendanceCodeId}`;
      };
      expect(
        await visibleEntryCount("employee", (f) => f.employeeId, seedOwnEntry),
      ).toBeGreaterThan(0);
    });

    test("a skip-level manager sees a report's attendance entry", async () => {
      const seed = async (tx: Sql, f: Fixture) => {
        await tx`UPDATE public.employees SET skip_level_manager_id = ${f.employeeId} WHERE id = ${f.colleagueEmployeeId}`;
        await seedColleagueEntry(tx, f);
      };
      expect(
        await visibleEntryCount("employee", (f) => f.colleagueEmployeeId, seed),
      ).toBeGreaterThan(0);
    });

    test("an employee does not see an unrelated colleague's attendance entry", async () => {
      expect(
        await visibleEntryCount(
          "employee",
          (f) => f.colleagueEmployeeId,
          seedColleagueEntry,
        ),
      ).toBe(0);
    });

    test("a team lead sees a teammate's attendance entry", async () => {
      const seed = async (tx: Sql, f: Fixture) => {
        await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id)
          SELECT ${f.teammateEmployeeId}, '2026-09-05', ${f.attendanceCodeId}`;
      };
      expect(
        await visibleEntryCount("team_lead", (f) => f.teammateEmployeeId, seed),
      ).toBeGreaterThan(0);
    });
  },
);
