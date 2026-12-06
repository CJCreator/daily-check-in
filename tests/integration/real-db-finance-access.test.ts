/**
 * Audit finding N6. Migration 0050 (tax engine) guarded its tables with `is_admin()`, which is
 * defined as HR admin OR manager. Any team manager could therefore read every employee's tax
 * declaration and year-to-date tax, and change tax declarations. There is no finance role; these
 * tables are HR-only.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Each case plants its own rows and rolls back.
 */
import type postgres from "postgres";
import { describe, expect, test } from "bun:test";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";
import { skipWithoutDb } from "./skip-guard";

/** One row of a raw SQL result; callers narrow the fields they read. */
type Row = Record<string, unknown>;

/** Financial rows belonging to the colleague on the *other* team, i.e. not the caller's report. */
async function plantFinance(tx: postgres.TransactionSql, f: Fixture) {
  await tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
           VALUES (${f.colleagueEmployeeId}, '2026-27')`;
  await tx`INSERT INTO public.payroll_ytd_accumulators (employee_id, financial_year)
           VALUES (${f.colleagueEmployeeId}, '2026-27')`;
  await tx`INSERT INTO public.work_patterns (employee_id) VALUES (${f.teammateEmployeeId}), (${f.colleagueEmployeeId})`;
}

async function visibleRows(persona: Persona, table: string) {
  const rows = await asRole<Row[]>(
    "authenticated",
    (tx) => tx.unsafe(`SELECT 1 FROM public.${table}`),
    { persona, extraSeed: plantFinance },
  );
  return rows.length;
}

const NOT_HR: Persona[] = ["employee", "team_lead", "manager"];

describe.skipIf(skipWithoutDb(!!testDbUrl))(
  "real Postgres: finance tables are HR-only",
  () => {
    test("company-wide payroll access is true for an HR admin and false for a manager", async () => {
      const check = (persona: Persona) =>
        asRole(
          "authenticated",
          async (tx) =>
            (await tx`SELECT public.has_org_permission('payroll.run') AS v`)[0]
              .v as boolean,
          { persona },
        );
      expect(await check("hr_admin")).toBe(true);
      expect(await check("manager")).toBe(false);
    });

    for (const table of [
      "employee_tax_declarations",
      "payroll_ytd_accumulators",
    ]) {
      for (const persona of NOT_HR) {
        test(`${persona} cannot read another employee's row in ${table}`, async () => {
          expect(await visibleRows(persona, table)).toBe(0);
        });
      }
    }

    test("a manager cannot change another employee's tax declaration", async () => {
      // Since 0089 the browser role has no UPDATE privilege on the table, so the statement is refused
      // outright instead of matching no rows. Either way nothing changes.
      const changed = await asRole(
        "authenticated",
        async (tx, f) => {
          try {
            return (
              await tx`UPDATE public.employee_tax_declarations SET status = 'submitted'
                     WHERE employee_id = ${f.colleagueEmployeeId}`
            ).count;
          } catch (e) {
            expect(String((e as Error).message)).toContain("permission denied");
            return 0;
          }
        },
        { persona: "manager", extraSeed: plantFinance },
      );
      expect(changed).toBe(0);
    });

    test("an employee can still read their own tax declaration", async () => {
      const rows = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT 1 FROM public.employee_tax_declarations`,
        {
          persona: "employee",
          extraSeed: async (tx, f) => {
            await tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
                   VALUES (${f.employeeId}, '2026-27')`;
          },
        },
      );
      expect(rows.length).toBe(1);
    });

    test("HR admin reads every finance table", async () => {
      for (const table of [
        "employee_tax_declarations",
        "payroll_ytd_accumulators",
      ]) {
        expect(
          await visibleRows("hr_admin", table),
          table,
        ).toBeGreaterThanOrEqual(1);
      }
    });

    test("a manager still sees work patterns of their own team, not of other teams", async () => {
      const rows = await asRole<Row[]>(
        "authenticated",
        (tx) => tx`SELECT employee_id FROM public.work_patterns`,
        { persona: "manager", extraSeed: plantFinance },
      );
      expect(rows.length).toBe(1); // the teammate's; the colleague is on another team
    });
  },
);
