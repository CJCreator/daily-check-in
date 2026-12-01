/**
 * Loads each employee's tax declaration and year-to-date totals for a payroll run, and keeps the
 * year-to-date table in step when a run is finalized. Service-role client only.
 *
 * Year-to-date totals are summed from the payslips of finalized and published runs that ended before
 * this run's period, in the same financial year. That is the source of truth, so a recalculation, a
 * late finalize of an earlier month, or a retry can never double count. payroll_ytd_accumulators is
 * the stored copy of the same sums, rebuilt (not incremented) at finalize.
 *
 * One-Time Earnings credits and taxable reimbursement claims paid by those runs are added to the
 * run's payslip gross, since both are taxable pay outside gross_pay.
 *
 * Previous Employer Income (Form 12B, migration 0126) is added on top of those sums for the tax
 * projection only, in loadRunTaxInputs. The stored accumulators stay this employer's own figures.
 */
import {
  DEFAULT_DECLARATION,
  EMPTY_YTD,
  financialYearBounds,
  financialYearOf,
  resolveTds,
  sumYtd,
  taxInputFingerprint,
  type DeclarationFields,
  type ResolvedTds,
  type YtdPayslip,
  type YtdTotals,
} from "@/lib/tax-declarations";
import { dbError } from "@/lib/server-utils.server";

type Db = any;

export type EmployeeTaxInput = {
  employeeId: string;
  employeeName: string;
  declaration: DeclarationFields | null;
  declarationUpdatedAt: string;
  ytd: YtdTotals;
  resolved: ResolvedTds;
};

export type RunTaxInputs = {
  financialYear: string;
  byEmployee: Map<string, EmployeeTaxInput>;
  /** Employees taxed under the new regime only because they have no declaration. */
  missingDeclaration: { employeeId: string; employeeName: string }[];
  fingerprint: string;
};

/* ------------------------------------------------- Taxable reimbursement claims */

/** Before migration 0136 `reimbursement_claims.taxable` does not exist. */
function isClaimTaxableColumnMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42703" || e.code === "PGRST204") return true;
  return /column .* does not exist|could not find .* column/i.test(
    String(e.message ?? ""),
  );
}

/**
 * Taxable reimbursement claims (Claim Category flag, migration 0136) paid by these runs, keyed
 * "runId|employeeId". They are taxable pay outside gross_pay, so the year-to-date income and
 * Form 16 add them to that run's payslip, the same way as One-Time Earnings credits: each claim
 * counts once, in the run that paid it. Before 0136 the column is missing: none.
 */
export async function taxableClaimsByRunAndEmployee(
  db: Db,
  runIds: string[],
  employeeIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (runIds.length === 0 || employeeIds.length === 0) return out;
  let failure: unknown = null;
  const { fetchAll } = await import("@/lib/fetch-all.server");
  const rows = await fetchAll<any>(async (from, to) => {
    const result = await db
      .from("reimbursement_claims")
      .select("id, payroll_run_id, employee_id, amount, taxable")
      .eq("status", "paid")
      .eq("taxable", true)
      .in("payroll_run_id", runIds)
      .in("employee_id", employeeIds)
      .order("id")
      .range(from, to);
    if (result.error) {
      failure = result.error;
      return { data: [], error: null };
    }
    return result;
  });
  if (failure) {
    if (isClaimTaxableColumnMissing(failure)) return out;
    throw dbError(failure as any, "Could not load reimbursement claims.");
  }
  for (const row of rows) {
    if (row.taxable !== true) continue;
    const key = `${row.payroll_run_id}|${row.employee_id}`;
    out.set(key, round2((out.get(key) ?? 0) + Number(row.amount ?? 0)));
  }
  return out;
}

/* ------------------------------------------------- Employer NPS (section 80CCD(2)) */

/**
 * Employer NPS contribution per month for an employee, fed to the TDS engine (employerNpsMonthly)
 * by payroll and, times the months paid, to Form 16. No salary set-up field holds it today (owner,
 * Dec 2026: the company does not pay employer NPS yet), so it is 0. When a salary field is added,
 * read it here and both payroll and Form 16 pick it up.
 */
export function employerNpsMonthlyFor(_employee: { id: string }): number {
  return 0;
}

/* ------------------------------------------------- Previous Employer Income (Form 12B) */

export const PREVIOUS_EMPLOYER_TABLE = "employee_previous_employer_income";

export type PreviousEmployerIncome = {
  employeeId: string;
  financialYear: string;
  previousGross: number;
  previousTds: number;
  employerName: string | null;
  updatedAt: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** True when an error says the table doesn't exist (migration 0126 not applied). */
export function isPreviousEmployerTableMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return (
    message.includes(PREVIOUS_EMPLOYER_TABLE) &&
    /does not exist|could not find/i.test(message)
  );
}

function toPrevious(row: any): PreviousEmployerIncome {
  return {
    employeeId: String(row.employee_id),
    financialYear: String(row.financial_year),
    previousGross: round2(Number(row.previous_gross ?? 0)),
    previousTds: round2(Number(row.previous_tds ?? 0)),
    employerName: row.employer_name ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

/**
 * Previous employer income for these employees in one financial year. Before migration 0126 the
 * table is missing and that means "none", so payroll calculates as before. Any other database
 * error is thrown, so a blip never silently projects tax without it.
 */
export async function loadPreviousEmployerIncome(
  db: Db,
  employeeIds: string[],
  financialYear: string,
): Promise<Map<string, PreviousEmployerIncome>> {
  const out = new Map<string, PreviousEmployerIncome>();
  if (employeeIds.length === 0) return out;
  const { data, error } = await db
    .from(PREVIOUS_EMPLOYER_TABLE)
    .select(
      "employee_id, financial_year, previous_gross, previous_tds, employer_name, updated_at",
    )
    .eq("financial_year", financialYear)
    .in("employee_id", employeeIds);
  if (error) {
    if (isPreviousEmployerTableMissing(error)) return out;
    throw dbError(error, "Could not load previous employer income.");
  }
  for (const row of (data ?? []) as any[])
    out.set(String(row.employee_id), toPrevious(row));
  return out;
}

/**
 * Adds previous employer income to the year-to-date totals once: its gross to the year's income
 * and its TDS to the tax already deducted. The month count is left alone (it counts payslips from
 * this employer), and the stored accumulators and Form 16 totals never include it.
 */
export function withPreviousEmployerIncome(
  ytd: YtdTotals,
  previous: { previousGross: number; previousTds: number } | null | undefined,
): YtdTotals {
  if (!previous) return ytd;
  return {
    ...ytd,
    gross: round2(ytd.gross + Math.max(0, previous.previousGross)),
    tds: round2(ytd.tds + Math.max(0, previous.previousTds)),
  };
}

function declarationFromRow(row: any): DeclarationFields {
  return {
    ...DEFAULT_DECLARATION,
    regime: row.regime === "old" ? "old" : "new",
    section_80c: Number(row.section_80c ?? 0),
    section_80d: Number(row.section_80d ?? 0),
    section_80ccd_1b: Number(row.section_80ccd_1b ?? 0),
    section_80e: Number(row.section_80e ?? 0),
    section_80g: Number(row.section_80g ?? 0),
    section_80tta: Number(row.section_80tta ?? 0),
    section_24b: Number(row.section_24b ?? 0),
    annual_rent_paid: Number(row.annual_rent_paid ?? 0),
    landlord_pan: row.landlord_pan ?? null,
    metro_city: Boolean(row.metro_city),
    other_exemptions: Number(row.other_exemptions ?? 0),
    section_80c_verified: Number(row.section_80c_verified ?? 0),
    section_80d_verified: Number(row.section_80d_verified ?? 0),
    section_80ccd_1b_verified: Number(row.section_80ccd_1b_verified ?? 0),
    section_80e_verified: Number(row.section_80e_verified ?? 0),
    section_80g_verified: Number(row.section_80g_verified ?? 0),
    section_80tta_verified: Number(row.section_80tta_verified ?? 0),
    section_24b_verified: Number(row.section_24b_verified ?? 0),
    annual_rent_paid_verified: Number(row.annual_rent_paid_verified ?? 0),
    other_exemptions_verified: Number(row.other_exemptions_verified ?? 0),
    proof_documents: row.proof_documents ?? [],
    verification_status: row.verification_status ?? "pending",
  };
}

/** Payslips (one per month) already counted for these employees before `beforePeriodEnd`. */
async function priorPayslips(
  db: Db,
  employeeIds: string[],
  financialYear: string,
  beforePeriodEnd: string,
  excludeRunId: string | null,
): Promise<Map<string, YtdPayslip[]>> {
  const out = new Map<string, YtdPayslip[]>();
  if (employeeIds.length === 0) return out;
  const { start } = financialYearBounds(financialYear);

  const { data: runs, error: runError } = await db
    .from("payroll_runs")
    .select("id")
    .in("status", ["finalized", "published"])
    .gte("period_end", start)
    .lt("period_end", beforePeriodEnd);
  if (runError) throw dbError(runError, "Could not load payroll runs.");
  const runIds = ((runs ?? []) as { id: string }[])
    .map((r) => r.id)
    .filter((id) => id !== excludeRunId);
  if (runIds.length === 0) return out;

  const { fetchAll } = await import("@/lib/fetch-all.server");
  const rows = await fetchAll<any>((from, to) =>
    db
      .from("payslips")
      .select(
        "payroll_run_id, employee_id, gross_pay, basic_wage, hra, deduction_pf, deduction_esi, deduction_pt, deduction_tds",
      )
      .in("payroll_run_id", runIds)
      .in("employee_id", employeeIds)
      .order("id")
      .range(from, to),
  );

  // One-Time Earnings (migration 0122) are taxable salary paid outside gross_pay. Add each prior
  // run's credits to that run's payslip in memory, so the year's income counts them once and the
  // month count (one payslip is one month) is unchanged. Deduction lines are recoveries and do
  // not reduce taxable income. Before 0122 there are no lines and nothing changes.
  const { creditsByRunAndEmployee } = await import("@/lib/payroll-reports");
  const { supabaseOneTimeLineStore } =
    await import("@/lib/payroll-lines.server");
  const credits = creditsByRunAndEmployee(
    await supabaseOneTimeLineStore(db).listForRuns(runIds),
  );
  // Taxable reimbursement claims paid by those runs (0136), counted the same way (bug 8).
  const claims = await taxableClaimsByRunAndEmployee(db, runIds, employeeIds);
  for (const row of rows) {
    const key = `${row.payroll_run_id}|${row.employee_id}`;
    const extra = (credits.get(key) ?? 0) + (claims.get(key) ?? 0);
    if (extra) {
      row.gross_pay =
        Math.round((Number(row.gross_pay ?? 0) + extra) * 100) / 100;
    }
  }
  for (const row of rows) {
    const list = out.get(row.employee_id);
    if (list) list.push(row);
    else out.set(row.employee_id, [row]);
  }
  return out;
}

export async function loadRunTaxInputs(
  db: Db,
  run: { id: string; period_end: string },
  employees: { id: string; name: string; monthly_tds?: number | null }[],
): Promise<RunTaxInputs> {
  const financialYear = financialYearOf(run.period_end);
  const ids = employees.map((e) => e.id);

  const declarationByEmployee = new Map<string, any>();
  if (ids.length > 0) {
    const { data, error } = await db
      .from("employee_tax_declarations")
      .select("*")
      .eq("financial_year", financialYear)
      .in("employee_id", ids);
    if (error)
      throw dbError(error, "Could not load employee tax declarations.");
    for (const row of (data ?? []) as any[])
      declarationByEmployee.set(row.employee_id, row);
  }

  const prior = await priorPayslips(
    db,
    ids,
    financialYear,
    run.period_end,
    run.id,
  );

  const previousByEmployee = await loadPreviousEmployerIncome(
    db,
    ids,
    financialYear,
  );

  const { data: profile } = await db
    .from("company_profile")
    .select("tax_verification_cutoff_date")
    .maybeSingle();
  const cutoffDate =
    (profile?.tax_verification_cutoff_date as string) || "02-15";

  const byEmployee = new Map<string, EmployeeTaxInput>();
  const missingDeclaration: RunTaxInputs["missingDeclaration"] = [];
  for (const employee of employees) {
    const row = declarationByEmployee.get(employee.id);
    const declaration = row ? declarationFromRow(row) : null;
    const ytd = withPreviousEmployerIncome(
      prior.has(employee.id)
        ? sumYtd(prior.get(employee.id)!)
        : { ...EMPTY_YTD },
      previousByEmployee.get(employee.id),
    );
    const resolved = resolveTds({
      flatMonthlyTds: Number(employee.monthly_tds ?? 0),
      declaration,
      ytd,
      periodEnd: run.period_end,
      cutoffDate,
    });
    if (resolved.source === "default_new_regime")
      missingDeclaration.push({
        employeeId: employee.id,
        employeeName: employee.name,
      });
    byEmployee.set(employee.id, {
      employeeId: employee.id,
      employeeName: employee.name,
      declaration,
      declarationUpdatedAt: row?.updated_at ?? "",
      ytd,
      resolved,
    });
  }

  return {
    financialYear,
    byEmployee,
    missingDeclaration,
    fingerprint: taxInputFingerprint(
      [...byEmployee.values()].map((e) => ({
        employeeId: e.employeeId,
        source: e.resolved.source,
        regime: e.declaration?.regime ?? "",
        declarationUpdatedAt: e.declarationUpdatedAt,
        ytdGross: e.ytd.gross,
        ytdTds: e.ytd.tds,
        months: e.ytd.monthsProcessed,
      })),
    ),
  };
}

/**
 * Rebuilds payroll_ytd_accumulators for the run's employees from every finalized or published payslip
 * of the financial year, including the run just finalized. Safe to call again: it overwrites.
 */
export async function rebuildYtdAccumulators(
  db: Db,
  run: { id: string; period_end: string },
  employeeIds: string[],
): Promise<number> {
  if (employeeIds.length === 0) return 0;
  const financialYear = financialYearOf(run.period_end);
  // Up to and including this run: strictly before the day after its period end.
  const next = new Date(`${run.period_end}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const upTo = next.toISOString().slice(0, 10);
  const prior = await priorPayslips(db, employeeIds, financialYear, upTo, null);

  const rows = employeeIds
    .filter((id) => prior.has(id))
    .map((id) => {
      const t = sumYtd(prior.get(id)!);
      return {
        employee_id: id,
        financial_year: financialYear,
        months_processed: Math.min(12, t.monthsProcessed),
        ytd_gross_pay: t.gross,
        ytd_basic_wage: t.basic,
        ytd_hra: t.hra,
        ytd_special_allowance: Math.max(
          0,
          Math.round((t.gross - t.basic - t.hra) * 100) / 100,
        ),
        ytd_pf: t.pf,
        ytd_esi: t.esi,
        ytd_pt: t.pt,
        ytd_tds: t.tds,
        last_payroll_run_id: run.id,
        updated_at: new Date().toISOString(),
      };
    });
  if (rows.length === 0) return 0;
  const { error } = await db
    .from("payroll_ytd_accumulators")
    .upsert(rows, { onConflict: "employee_id,financial_year" });
  if (error) throw dbError(error, "Could not save payroll ytd accumulators.");
  return rows.length;
}
