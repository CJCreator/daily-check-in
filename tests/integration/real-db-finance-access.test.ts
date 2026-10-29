/**
 * Audit finding N6. Migrations 0050 (tax engine) and 0051 (payouts and general ledger) guarded their
 * tables with `is_admin()`, which is defined as HR admin OR manager. Any team manager could therefore
 * read every employee's tax declaration and year-to-date tax, every payout batch and bank transaction,
 * and the general ledger — and change tax declarations and payout batches. There is no finance role;
 * these tables are HR-only.
 *
 * Runs against a real Postgres (TEST_DATABASE_URL). Each case plants its own rows and rolls back.
 */
import { describe, expect, test } from "bun:test";
import {
  asRole,
  testDbUrl,
  type Fixture,
  type Persona,
} from "../fixtures/real-db";

/** Financial rows belonging to the colleague on the *other* team, i.e. not the caller's report. */
async function plantFinance(tx: any, f: Fixture) {
  await tx`INSERT INTO public.employee_tax_declarations (employee_id, financial_year)
           VALUES (${f.colleagueEmployeeId}, '2026-27')`;
  await tx`INSERT INTO public.payroll_ytd_accumulators (employee_id, financial_year)
           VALUES (${f.colleagueEmployeeId}, '2026-27')`;
  const [{ id }] = await tx`INSERT INTO public.payout_batches
           (payroll_run_id, batch_reference, total_amount, total_employees, checksum, initiated_by)
           VALUES (${f.payrollRunId}, 'B-1', 100, 1, 'x', ${f.employeeId}) RETURNING id`;
  await tx`INSERT INTO public.payout_transactions
           (payout_batch_id, payslip_id, employee_id, account_holder_name, account_number, ifsc_code, bank_name, amount, narration)
           VALUES (${id}, ${f.payslipId}, ${f.colleagueEmployeeId}, 'Fixture Colleague', '1234567890', 'HDFC0001234', 'HDFC', 100, 'salary')`;
  await tx`INSERT INTO public.gl_journal_entries (entry_number, entry_date, description, total_debit, total_credit)
           VALUES ('J-1', '2031-01-31', 'fixture', 100, 100)`;
  await tx`INSERT INTO public.work_patterns (employee_id) VALUES (${f.teammateEmployeeId}), (${f.colleagueEmployeeId})`;
}

async function visibleRows(persona: Persona, table: string) {
  const rows = await asRole(
    "authenticated",
    (tx) => tx.unsafe(`SELECT 1 FROM public.${table}`),
    { persona, extraSeed: plantFinance },
  );
  return rows.length;
}

const NOT_HR: Persona[] = ["employee", "team_lead", "manager"];

describe.skipIf(!testDbUrl)("real Postgres: finance tables are HR-only", () => {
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
    "payout_batches",
    "gl_journal_entries",
    "gl_journal_lines",
  ]) {
    for (const persona of NOT_HR) {
      test(`${persona} cannot read ${table}`, async () => {
        expect(await visibleRows(persona, table)).toBe(0);
      });
    }
  }

  for (const table of [
    "payout_transactions",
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
    const changed = await asRole(
      "authenticated",
      async (tx, f) =>
        (
          await tx`UPDATE public.employee_tax_declarations SET status = 'submitted'
                   WHERE employee_id = ${f.colleagueEmployeeId}`
        ).count,
      { persona: "manager", extraSeed: plantFinance },
    );
    expect(changed).toBe(0);
  });

  test("a manager cannot create or alter payout batches", async () => {
    await expect(
      asRole(
        "authenticated",
        (tx, f) =>
          tx`INSERT INTO public.payout_batches
             (payroll_run_id, batch_reference, total_amount, total_employees, checksum, initiated_by)
             VALUES (${f.payrollRunId}, 'B-2', 1, 1, 'y', ${f.employeeId})`,
        { persona: "manager" },
      ),
    ).rejects.toThrow(/row-level security|permission denied/i);

    const changed = await asRole(
      "authenticated",
      async (tx) =>
        (await tx`UPDATE public.payout_batches SET total_amount = 1`).count,
      { persona: "manager", extraSeed: plantFinance },
    );
    expect(changed).toBe(0);
  });

  test("an employee can still read their own tax declaration", async () => {
    const rows = await asRole(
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
      "payout_batches",
      "payout_transactions",
      "gl_journal_entries",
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
    const rows = await asRole(
      "authenticated",
      (tx) => tx`SELECT employee_id FROM public.work_patterns`,
      { persona: "manager", extraSeed: plantFinance },
    );
    expect(rows.length).toBe(1); // the teammate's; the colleague is on another team
  });
});
