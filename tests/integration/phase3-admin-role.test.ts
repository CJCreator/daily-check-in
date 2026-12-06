/**
 * The `admin` role (step 1 of splitting HR from admin), real Postgres.
 *
 * Migrations 0068 and 0073 add the admin role. These cases check that the enum accepts it and that a
 * user holding only the admin role gets the admin permissions, and not payroll or people edits.
 */
import { describe, expect, test } from "bun:test";
import { asRole, testDbUrl, type Fixture } from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

async function canAsAdmin(perm: string): Promise<boolean> {
  return asRole(
    "authenticated",
    async (tx) => {
      const [row] = await tx`SELECT public.can(${perm}, NULL) AS ok`;
      return row.ok === true;
    },
    {
      persona: "employee",
      extraSeed: async (tx, f: Fixture) => {
        await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'admin')`;
      },
    },
  );
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: admin role (0068, 0073)",
  () => {
    test("app_role includes admin", async () => {
      await asRole("owner", async (tx) => {
        const rows =
          await tx`SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'app_role' AND enumlabel = 'admin'`;
        expect(rows.length).toBe(1);
      });
    });

    test("an admin-only user can manage settings and read the audit log", async () => {
      expect(await canAsAdmin("settings.manage")).toBe(true);
      expect(await canAsAdmin("audit.view")).toBe(true);
    });

    test("an admin-only user cannot run payroll or edit people", async () => {
      expect(await canAsAdmin("payroll.run")).toBe(false);
      expect(await canAsAdmin("people.edit")).toBe(false);
    });
  },
);
