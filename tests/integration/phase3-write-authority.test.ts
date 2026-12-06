/**
 * Attendance WRITE authority after migrations 0071, 0072 and 0103, real Postgres.
 *
 * Decided rules (owner, 2026-10-29):
 *   - HR and the skip-level manager may enter any attendance code for the employee.
 *   - A team lead may enter only self-markable codes (P, WFH, OD) for their team.
 *   - An employee may never change a colleague's entry, and cannot backdate their own.
 *
 * REM-041 (DB-08): the browser role holds no INSERT, UPDATE or DELETE on attendance_entries (0103).
 * Every attendance write now goes through a server function that uses the service role
 * (overrideAttendanceEntry, batchOverrideAttendanceEntries, punchAttendance, clearAttendanceEntry in
 * approvals.functions.ts). So the six cases below check that the browser's direct write is refused,
 * whatever the persona. The seventh checks that the service-role write path still works.
 *
 * Note: the team-lead limit above is a database trigger (0036, 0072, enforce_attendance_self_punch).
 * That trigger returns early when auth.uid() is NULL, which is the service-role path, so the limit
 * was never applied to the server functions. Those functions do not enforce it in code either. That
 * gap is recorded in the REM-041 report; it is not changed here.
 *
 * Each case runs one past-date update and counts the rows it changed (or records the refusal).
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

const PAST_DATE = "2026-09-07";

const employeeRole = async (tx: postgres.TransactionSql, f: Fixture) => {
  await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'employee')`;
};

async function seedEntry(
  tx: postgres.TransactionSql,
  employeeId: string,
  f: Fixture,
) {
  await tx`INSERT INTO public.attendance_entries (employee_id, date, code_id)
    VALUES (${employeeId}, ${PAST_DATE}, ${f.attendanceCodeId})`;
}

/**
 * Updates the target's past-date entry to the given short code and returns the rows changed.
 * `browser` is the signed-in data API role. `service` is the connection owner with no signed-in
 * user, which is what the server functions look like to the database.
 */
async function setCode(
  mode: "browser" | "service",
  persona: Persona,
  targetOf: (f: Fixture) => string,
  shortCode: string,
  seed?: (tx: postgres.TransactionSql, f: Fixture) => Promise<void>,
): Promise<number> {
  return asRole(
    mode === "browser" ? "authenticated" : "owner",
    async (tx, f) => {
      if (mode === "service") {
        await tx`SELECT set_config('request.jwt.claims', '', true)`;
        await tx`SELECT set_config('request.jwt.claim.sub', '', true)`;
      }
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

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: attendance write authority (0071, 0072, 0103)",
  () => {
    test("a skip-level manager's direct leave-code write is refused for the browser role", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) => {
        await tx`UPDATE public.employees SET skip_level_manager_id = ${f.employeeId} WHERE id = ${f.colleagueEmployeeId}`;
        await seedEntry(tx, f.colleagueEmployeeId, f);
      };
      await expect(
        setCode(
          "browser",
          "employee",
          (f) => f.colleagueEmployeeId,
          "SL",
          seed,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("HR's direct leave-code write for any employee is refused for the browser role", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) =>
        seedEntry(tx, f.colleagueEmployeeId, f);
      await expect(
        setCode(
          "browser",
          "hr_admin",
          (f) => f.colleagueEmployeeId,
          "SL",
          seed,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("a team lead's direct self-markable write for a teammate is refused for the browser role", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) =>
        seedEntry(tx, f.teammateEmployeeId, f);
      await expect(
        setCode("browser", "team_lead", (f) => f.teammateEmployeeId, "P", seed),
      ).rejects.toThrow(/permission denied/i);
    });

    test("a team lead's direct leave-code write for a teammate is refused for the browser role", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) =>
        seedEntry(tx, f.teammateEmployeeId, f);
      await expect(
        setCode(
          "browser",
          "team_lead",
          (f) => f.teammateEmployeeId,
          "SL",
          seed,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("an employee's direct write to a colleague's past attendance is refused for the browser role", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) =>
        seedEntry(tx, f.colleagueEmployeeId, f);
      await expect(
        setCode("browser", "employee", (f) => f.colleagueEmployeeId, "P", seed),
      ).rejects.toThrow(/permission denied/i);
    });

    test("an employee's direct write to their own past attendance is refused for the browser role", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) =>
        seedEntry(tx, f.employeeId, f);
      await expect(
        setCode("browser", "employee", (f) => f.employeeId, "P", seed),
      ).rejects.toThrow(/permission denied/i);
    });

    test("the service-role write path still updates attendance (server functions, REM-041)", async () => {
      const seed = async (tx: postgres.TransactionSql, f: Fixture) =>
        seedEntry(tx, f.colleagueEmployeeId, f);
      expect(
        await setCode(
          "service",
          "hr_admin",
          (f) => f.colleagueEmployeeId,
          "SL",
          seed,
        ),
      ).toBe(1);
    });
  },
);
