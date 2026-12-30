/**
 * WP 6.2 (D10): permission matrix for employee_tax_declarations and payroll_ytd_accumulators.
 * Reads: the owner and company-wide salary.view (HR) only. Writes: server only (service role); the
 * browser role has no INSERT/UPDATE/DELETE, not even on the caller's own row.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Each case plants its own rows and rolls back.
 */
import { describe, expect, test } from "bun:test";
import type postgres from "postgres";
import {
  asRole,
  testDbUrl,
  type DbRole,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** The postgres.js transaction handle that asRole passes to each callback. */
type Tx = postgres.TransactionSql;

/** What `refused` reads back: the value of a successful run, or the error it threw. */
type Outcome = {
  value?: { count?: number } | undefined;
  error?: string | undefined;
};

async function plant(tx: Tx, f: Fixture) {
  for (const id of [f.employeeId, f.colleagueEmployeeId]) {
    await tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year, regime)
             VALUES (${id}, '2026-27', 'old')`;
    await tx`INSERT INTO public.payroll_ytd_accumulators (employee_id, financial_year, ytd_tds)
             VALUES (${id}, '2026-27', 1000)`;
  }
}

const TABLES = ["employee_tax_declarations", "payroll_ytd_accumulators"];

async function idsVisible(persona: Persona, table: string, role: DbRole) {
  return asRole(
    role,
    async (tx: Tx, f) => {
      const rows = await tx.unsafe(`SELECT employee_id FROM public.${table}`);
      return {
        ids: rows.map((r) => r.employee_id as string),
        own: f.employeeId,
        other: f.colleagueEmployeeId,
      };
    },
    { persona, extraSeed: plant },
  );
}

async function refused(
  persona: Persona,
  run: (tx: Tx, f: Fixture) => Promise<unknown>,
  role: DbRole = "authenticated",
) {
  try {
    const result = await asRole<Outcome>(
      role,
      async (tx: Tx, f) => {
        try {
          return { value: (await run(tx, f)) as Outcome["value"] };
        } catch (e) {
          return { error: String((e as Error).message) };
        }
      },
      { persona, extraSeed: plant },
    );
    if (result.error) return true;
    return (result.value?.count ?? 0) === 0;
  } catch {
    return true;
  }
}

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: tax declaration permissions",
  () => {
    for (const table of TABLES) {
      test(`an employee reads only their own row in ${table}`, async () => {
        const { ids, own, other } = await idsVisible(
          "employee",
          table,
          "authenticated",
        );
        expect(ids).toContain(own);
        expect(ids).not.toContain(other);
      });

      for (const persona of ["team_lead", "manager"] as Persona[]) {
        test(`${persona} cannot read another employee's row in ${table}`, async () => {
          const { ids, other } = await idsVisible(
            persona,
            table,
            "authenticated",
          );
          expect(ids).not.toContain(other);
        });
      }

      test(`HR (company-wide salary.view) reads every row in ${table}`, async () => {
        const { ids, own, other } = await idsVisible(
          "hr_admin",
          table,
          "authenticated",
        );
        expect(ids).toContain(own);
        expect(ids).toContain(other);
      });

      test(`the anonymous role cannot read ${table}`, async () => {
        const denied = await refused(
          "employee",
          (tx) =>
            tx.unsafe(`SELECT 1 FROM public.${table}`).then((rows) => ({
              count: rows.length,
            })),
          "anon",
        );
        expect(denied).toBe(true);
      });
    }

    for (const persona of [
      "employee",
      "team_lead",
      "manager",
      "hr_admin",
    ] as Persona[]) {
      describe(`${persona} through the browser role`, () => {
        test("cannot insert a declaration, even for themselves", async () => {
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
                 VALUES (${f.employeeId}, '2027-28')`,
            ),
          ).toBe(true);
        });

        test("cannot change their own declaration", async () => {
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`UPDATE public.employee_tax_declarations SET regime = 'new', status = 'verified'
                 WHERE employee_id = ${f.employeeId}`,
            ),
          ).toBe(true);
        });

        test("cannot change or delete someone else's declaration", async () => {
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`UPDATE public.employee_tax_declarations SET section_80c = 150000
                 WHERE employee_id = ${f.colleagueEmployeeId}`,
            ),
          ).toBe(true);
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`DELETE FROM public.employee_tax_declarations
                 WHERE employee_id = ${f.colleagueEmployeeId}`,
            ),
          ).toBe(true);
        });

        test("cannot write year-to-date totals", async () => {
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`UPDATE public.payroll_ytd_accumulators SET ytd_tds = 0
                 WHERE employee_id = ${f.employeeId}`,
            ),
          ).toBe(true);
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`INSERT INTO public.payroll_ytd_accumulators (employee_id, financial_year)
                 VALUES (${f.employeeId}, '2027-28')`,
            ),
          ).toBe(true);
          expect(
            await refused(
              persona,
              (tx, f) =>
                tx`DELETE FROM public.payroll_ytd_accumulators
                 WHERE employee_id = ${f.employeeId}`,
            ),
          ).toBe(true);
        });
      });
    }

    test("the service role (server functions) can write both tables", async () => {
      const counts = await asRole(
        "service_role",
        async (tx, f) => {
          const up =
            await tx`UPDATE public.employee_tax_declarations SET regime = 'new'
                            WHERE employee_id = ${f.employeeId}`;
          const ins =
            await tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
                             VALUES (${f.employeeId}, '2027-28')`;
          const acc =
            await tx`UPDATE public.payroll_ytd_accumulators SET ytd_tds = 5
                             WHERE employee_id = ${f.employeeId}`;
          return [up.count, ins.count, acc.count];
        },
        { persona: "employee", extraSeed: plant },
      );
      expect(counts).toEqual([1, 1, 1]);
    });

    test("HR's note is read by that employee and HR only", async () => {
      const noted = async (persona: Persona, whose: "own" | "colleague") =>
        asRole(
          "authenticated",
          async (tx: Tx, f) => {
            const id = whose === "own" ? f.employeeId : f.colleagueEmployeeId;
            const rows = await tx`
              SELECT verification_note FROM public.employee_tax_declarations
              WHERE employee_id = ${id}`;
            return rows.map((r) => r.verification_note as string);
          },
          {
            persona,
            extraSeed: async (tx: Tx, f: Fixture) => {
              await plant(tx, f);
              await tx`UPDATE public.employee_tax_declarations
                       SET verification_note = 'Old receipt'`;
            },
          },
        );
      expect(await noted("employee", "own")).toEqual(["Old receipt"]);
      expect(await noted("hr_admin", "colleague")).toEqual(["Old receipt"]);
      for (const persona of ["employee", "team_lead", "manager"] as Persona[])
        expect(await noted(persona, "colleague")).toEqual([]);
    });

    test("a financial year must look like 2026-27", async () => {
      const bad = await refused(
        "employee",
        (tx, f) =>
          tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
           VALUES (${f.employeeId}, '2027')`,
        "service_role",
      );
      expect(bad).toBe(true);
    });

    test("one declaration per employee and year", async () => {
      const dup = await refused(
        "employee",
        (tx, f) =>
          tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
           VALUES (${f.employeeId}, '2026-27')`,
        "service_role",
      );
      expect(dup).toBe(true);
    });
  },
);
