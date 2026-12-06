/**
 * Phase 1 grant and helper checks against a real Postgres (TEST_DATABASE_URL). Skipped unless that
 * variable is set.
 *
 * - Migration 0065 removed INSERT on leave_requests from `authenticated`: every request is created
 *   by the server function on the service-role client, so a direct insert through the Data API must
 *   be refused whatever status it carries.
 * - Migration 0067 made is_team_lead_of also require the `team_lead` role. A stale
 *   teams.lead_employee_id on an employee who no longer holds that role must not pass.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: phase 1 security grants",
  () => {
    test("an employee cannot INSERT a leave request directly (any status)", async () => {
      await expect(
        asRole(
          "authenticated",
          async (tx, f) =>
            tx`INSERT INTO public.leave_requests (employee_id, code_id, date, status)
           VALUES (${f.employeeId}, ${f.attendanceCodeId}, '2026-10-01', 'approved')`,
        ),
      ).rejects.toThrow(/permission denied/i);
    });

    test("leave_requests.status accepts only the four request statuses", async () => {
      await expect(
        asRole(
          "owner",
          async (tx, f) =>
            tx`INSERT INTO public.leave_requests (employee_id, code_id, date, status)
             VALUES (${f.employeeId}, ${f.attendanceCodeId}, '2026-10-02', 'bogus')`,
        ),
      ).rejects.toThrow(/leave_requests_status_check/);
    });

    test("an employee with no team_lead role cannot pass is_team_lead_of, even when named lead", async () => {
      const result = await asRole(
        "authenticated",
        async (tx, f) => {
          const [row] =
            await tx`SELECT public.is_team_lead_of(${f.teamId}) AS ok`;
          return row.ok as boolean;
        },
        {
          persona: "employee",
          // Stale state: the team still names this employee as lead, but the team_lead role is gone.
          extraSeed: async (tx, f) => {
            await tx`UPDATE public.teams SET lead_employee_id = ${f.employeeId} WHERE id = ${f.teamId}`;
          },
        },
      );
      expect(result).toBe(false);
    });

    test("a team_lead passes is_team_lead_of for their own team (control)", async () => {
      const result = await asRole(
        "authenticated",
        async (tx, f) => {
          const [row] =
            await tx`SELECT public.is_team_lead_of(${f.teamId}) AS ok`;
          return row.ok as boolean;
        },
        { persona: "team_lead" },
      );
      expect(result).toBe(true);
    });
  },
);
