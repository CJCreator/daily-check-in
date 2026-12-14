/**
 * Migrations 0065 and 0150: company profile and shift settings are readable only by employees
 * and HR admins, not by every signed-in user.
 *
 * Checks the policy catalogue on a real Postgres (TEST_DATABASE_URL): no open USING (true) read
 * policy remains on either table, and the scoped policies exist. The company holiday read policy
 * is deliberately not covered here; it is an owner decision.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: company profile and shift settings reads are scoped (0065, 0150)",
  () => {
    test("no USING (true) read policy remains on company_profile or work_shift_settings", async () => {
      const open: Array<{ tablename: string; policyname: string }> =
        await asRole(
          "owner",
          (tx) => tx`
          SELECT tablename, policyname
            FROM pg_policies
           WHERE schemaname = 'public'
             AND tablename IN ('company_profile', 'work_shift_settings')
             AND cmd IN ('SELECT', 'ALL')
             AND qual = 'true'`,
        );
      expect(open).toEqual([]);
    });

    test("the scoped employee-or-HR read policies exist on both tables", async () => {
      const scoped: Array<{
        tablename: string;
        policyname: string;
        qual: string;
      }> = await asRole(
        "owner",
        (tx) => tx`
          SELECT tablename, policyname, qual
            FROM pg_policies
           WHERE schemaname = 'public'
             AND (tablename, policyname) IN (
               ('company_profile', 'company profile readable by employees'),
               ('work_shift_settings', 'Employees can read shift settings'))`,
      );
      expect(scoped.map((r) => r.tablename).sort()).toEqual([
        "company_profile",
        "work_shift_settings",
      ]);
      for (const row of scoped) {
        expect(row.qual).toContain("current_employee_id");
        expect(row.qual).toContain("hr_admin");
      }
    });
  },
);
