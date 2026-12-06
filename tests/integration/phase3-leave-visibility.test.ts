/**
 * Leave request visibility after migration 0069 (step 3.2), against a real Postgres.
 *
 * The fixture's signed-in employee is the caller. The colleague sits on another team and, in these
 * cases, is linked to the caller as their skip-level manager.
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

/** The transaction handle the fixture passes to each callback (postgres.js). */
type Tx = postgres.Sql;

// Sign-up stores an `employee` user_roles row for every employee. The fixture's employee persona has
// none, so seed it, or the employee-persona cases are not testing a real signed-in employee.
const employeeRole = async (tx: Tx, f: Fixture) => {
  await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'employee')`;
};

async function visibleRequestCount(
  persona: Persona,
  employeeOf: (f: Fixture) => string,
  seed?: (tx: Tx, f: Fixture) => Promise<void>,
): Promise<number> {
  return asRole(
    "authenticated",
    async (tx, f) => {
      const [row] = await tx`
        SELECT count(*)::int AS n FROM public.leave_requests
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

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: leave request visibility (0069)",
  () => {
    test("an employee sees their own leave requests", async () => {
      expect(
        await visibleRequestCount("employee", (f) => f.employeeId),
      ).toBeGreaterThan(0);
    });

    test("a skip-level manager sees a report's leave request", async () => {
      const seedSkipLevelRequest = async (tx: Tx, f: Fixture) => {
        await tx`UPDATE public.employees SET skip_level_manager_id = ${f.employeeId} WHERE id = ${f.colleagueEmployeeId}`;
        await tx`INSERT INTO public.leave_requests (employee_id, code_id, date, status)
        SELECT ${f.colleagueEmployeeId}, ${f.attendanceCodeId}, '2026-09-02', 'pending'`;
      };
      expect(
        await visibleRequestCount(
          "employee",
          (f) => f.colleagueEmployeeId,
          seedSkipLevelRequest,
        ),
      ).toBeGreaterThan(0);
    });

    test("an employee does not see an unrelated colleague's leave request", async () => {
      expect(
        await visibleRequestCount("employee", (f) => f.colleagueEmployeeId),
      ).toBe(0);
    });

    test("a team lead sees a teammate's leave request", async () => {
      const seedTeammateRequest = async (tx: Tx, f: Fixture) => {
        await tx`INSERT INTO public.leave_requests (employee_id, code_id, date, status)
        SELECT ${f.teammateEmployeeId}, ${f.attendanceCodeId}, '2026-09-03', 'pending'`;
      };
      expect(
        await visibleRequestCount(
          "team_lead",
          (f) => f.teammateEmployeeId,
          seedTeammateRequest,
        ),
      ).toBeGreaterThan(0);
    });
  },
);
