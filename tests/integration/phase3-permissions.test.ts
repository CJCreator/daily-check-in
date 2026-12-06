/**
 * public.can(_perm, _employee) against a real Postgres (TEST_DATABASE_URL), from migration
 * 0068_permissions_catalogue.sql. Each case runs as `authenticated` with the fixture persona's
 * JWT claims, so the answer is the one a signed-in user would get.
 *
 * Fixture layout (see tests/fixtures/real-db.ts): the persona's own employee and the teammate sit on
 * the fixture team; the colleague sits on the other team.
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

async function can(
  persona: Persona,
  perm: string,
  target: (f: Fixture) => string | null,
  options: {
    extraSeed?:
      | ((tx: postgres.TransactionSql, fixture: Fixture) => Promise<void>)
      | undefined;
  } = {},
): Promise<boolean> {
  return asRole(
    "authenticated",
    async (tx, f) => {
      const [row] = await tx`SELECT public.can(${perm}, ${target(f)}) AS ok`;
      return row.ok === true;
    },
    {
      persona,
      ...(options.extraSeed ? { extraSeed: options.extraSeed } : {}),
    },
  );
}

// Sign-up stores an `employee` user_roles row for every employee (0000/0001/0002/0022), but the
// fixture's `employee` persona holds no role row. Seed it, or the employee cases pass vacuously.
const employeeRole = async (tx: postgres.TransactionSql, f: Fixture) => {
  await tx`INSERT INTO public.user_roles (user_id, role) VALUES (${f.userId}, 'employee')`;
};

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: phase 3 permission catalogue",
  () => {
    test("(a) hr_admin can payroll.run for any employee", async () => {
      const targets: Array<(f: Fixture) => string> = [
        (f) => f.colleagueEmployeeId,
        (f) => f.teammateEmployeeId,
        (f) => f.employeeId,
      ];
      for (const target of targets) {
        expect(await can("hr_admin", "payroll.run", target)).toBe(true);
      }
      // The org-wide grant also answers the "any scope" question with no employee.
      expect(await can("hr_admin", "payroll.run", () => null)).toBe(true);
    });

    test("(b) manager can people.view a teammate in a managed team, not an unrelated employee", async () => {
      expect(
        await can("manager", "people.view", (f) => f.teammateEmployeeId),
      ).toBe(true);
      expect(
        await can("manager", "people.view", (f) => f.colleagueEmployeeId),
      ).toBe(false);
    });

    test("(c) employee cannot people.view any other employee", async () => {
      const options = { extraSeed: employeeRole };
      expect(
        await can(
          "employee",
          "people.view",
          (f) => f.teammateEmployeeId,
          options,
        ),
      ).toBe(false);
      expect(
        await can(
          "employee",
          "people.view",
          (f) => f.colleagueEmployeeId,
          options,
        ),
      ).toBe(false);
      expect(
        await can("employee", "people.view", (f) => f.employeeId, options),
      ).toBe(false);
      // Sanity: the self-scoped grant does cover the employee's own payslips, and nobody else's.
      expect(
        await can("employee", "payslip.view", (f) => f.employeeId, options),
      ).toBe(true);
      expect(
        await can(
          "employee",
          "payslip.view",
          (f) => f.colleagueEmployeeId,
          options,
        ),
      ).toBe(false);
    });

    test("(d) a deactivated user is denied every permission (0042 gate)", async () => {
      const deactivate = async (tx: postgres.TransactionSql, f: Fixture) => {
        await tx`UPDATE public.employees SET active = false WHERE id = ${f.employeeId}`;
      };
      const archive = async (tx: postgres.TransactionSql, f: Fixture) => {
        await tx`UPDATE public.employees SET offboarding_status = 'settled_and_archived' WHERE id = ${f.employeeId}`;
      };

      for (const deactivation of [deactivate, archive]) {
        for (const persona of ["hr_admin", "manager", "employee"] as const) {
          const seed = async (tx: postgres.TransactionSql, f: Fixture) => {
            await deactivation(tx, f);
            if (persona === "employee") await employeeRole(tx, f);
          };
          expect(
            await can(persona, "payroll.run", (f) => f.colleagueEmployeeId, {
              extraSeed: seed,
            }),
          ).toBe(false);
          expect(
            await can(persona, "payslip.view", (f) => f.employeeId, {
              extraSeed: seed,
            }),
          ).toBe(false);
          expect(
            await can(persona, "people.view", () => null, { extraSeed: seed }),
          ).toBe(false);
        }
      }
    }, 60_000); // a dozen sequential database transactions; the 5s default is too tight under load
  },
);
