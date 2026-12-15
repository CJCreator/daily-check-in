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
import {
  exitCauseOf,
  gratuityPaidUnderAct,
  settlementTaxableLumpSums,
} from "@/lib/fnf";
import type { SalaryRule } from "@/lib/payroll";
import { getTaxTable } from "@/lib/tax";

/**
 * The part of the service-role client this module uses. Several tables read here (for example
 * reimbursement_claims and employee_previous_employer_income) are not in the generated types, so
 * each query is typed by hand through `table`.
 */
interface Db {
  from(table: string): unknown;
}

/** A PostgREST error as the client returns it. */
interface DbError {
  code?: string | null;
  message: string;
}

/** The query builder calls used here, resolving to rows of type T. */
interface DbQuery<T = unknown> extends PromiseLike<{
  data: T[] | null;
  error: DbError | null;
}> {
  select(columns: string): DbQuery<T>;
  upsert(values: unknown, options: { onConflict: string }): DbQuery<T>;
  eq(column: string, value: unknown): DbQuery<T>;
  in(column: string, values: unknown[]): DbQuery<T>;
  gte(column: string, value: string): DbQuery<T>;
  lt(column: string, value: string): DbQuery<T>;
  lte(column: string, value: string): DbQuery<T>;
  order(column: string, options?: { ascending: boolean }): DbQuery<T>;
  range(from: number, to: number): DbQuery<T>;
  maybeSingle(): PromiseLike<{ data: T | null; error: DbError | null }>;
}

/** Starts a query on a table, typed as rows of T. */
function table<T = unknown>(db: Db, name: string): DbQuery<T> {
  return db.from(name) as DbQuery<T>;
}

/** A payslips row as the separation and year-to-date reads select it. */
interface SlipRow extends SeparationSlipFields {
  id: string;
  employee_id: string;
  payroll_run_id: string | null;
  period_end: string | null;
  gross_pay: number | string | null;
  basic_wage: number | string | null;
  hra: number | string | null;
  deduction_pf: number | string | null;
  deduction_esi: number | string | null;
  deduction_pt: number | string | null;
  deduction_tds: number | string | null;
}

/** A slip or payslip row being folded into, written with the same fields as SlipRow. */
interface MoneyRow {
  id?: unknown;
  employee_id?: unknown;
  period_end?: unknown;
  payroll_run_id?: unknown;
  gross_pay?: unknown;
  [field: string]: unknown;
}

interface SettlementRow {
  id: string;
  gratuity_years?: number | string | null;
  exit_cause?: unknown;
}

interface SettingsRow {
  gratuity_min_years?: number | string | null;
}

interface EmployeeSalaryRow {
  id: string;
  team_id: string | null;
  base_salary: number | string | null;
}

interface ClaimRow {
  id: string;
  payroll_run_id: string;
  employee_id: string;
  amount: number | string | null;
  taxable: boolean | null;
}

interface PreviousIncomeRow {
  employee_id: string;
  financial_year: string;
  previous_gross: number | string | null;
  previous_tds: number | string | null;
  employer_name: string | null;
  updated_at: string | null;
}

/** An employee_tax_declarations row. Numeric columns are read with Number(), so they stay unknown. */
interface DeclarationRow {
  employee_id: string;
  updated_at?: string | null;
  regime?: unknown;
  metro_city?: unknown;
  landlord_pan?: string | null;
  proof_documents?: DeclarationFields["proof_documents"];
  verification_status?: DeclarationFields["verification_status"];
  section_80c?: unknown;
  section_80d?: unknown;
  section_80ccd_1b?: unknown;
  section_80e?: unknown;
  section_80g?: unknown;
  section_80tta?: unknown;
  section_24b?: unknown;
  annual_rent_paid?: unknown;
  other_exemptions?: unknown;
  section_80c_verified?: unknown;
  section_80d_verified?: unknown;
  section_80ccd_1b_verified?: unknown;
  section_80e_verified?: unknown;
  section_80g_verified?: unknown;
  section_80tta_verified?: unknown;
  section_24b_verified?: unknown;
  annual_rent_paid_verified?: unknown;
  other_exemptions_verified?: unknown;
}

type EmployeeTaxInput = {
  employeeId: string;
  employeeName: string;
  declaration: DeclarationFields | null;
  declarationUpdatedAt: string;
  ytd: YtdTotals;
  resolved: ResolvedTds;
};

type RunTaxInputs = {
  financialYear: string;
  /** True when no statutory tax table exists for `financialYear` and the latest prior table was used. */
  taxTableFallback: boolean;
  byEmployee: Map<string, EmployeeTaxInput>;
  /** Employees taxed under the new regime only because they have no declaration. */
  missingDeclaration: { employeeId: string; employeeName: string }[];
  fingerprint: string;
};

/* ------------------------------------------------- Settlement lump sums (separation payslips) */

/** disbursement_channel of the Synthesized Separation Payslip. */
const SEPARATION_CHANNEL = "off_cycle_settlement";

const SLIP_MONEY_FIELDS = [
  "gross_pay",
  "basic_wage",
  "hra",
  "deduction_pf",
  "deduction_esi",
  "deduction_pt",
  "deduction_tds",
] as const;

/**
 * Bug 5: the separation payslip keeps leave encashment and gratuity (migration 0127) outside
 * gross_pay, while its deduction_tds includes the tax on them. The taxable part (the same
 * exemptions the settlement TDS used: settlementTaxableLumpSums in fnf.ts) belongs in the year's
 * income, Form 16 and 24Q. Pure, so it can be tested on its own.
 */
export function separationTaxableIncome(args: {
  leaveEncashment: number;
  gratuity: number;
  monthlyBasic: number;
  gratuityUnderAct: boolean;
}): number {
  const t = settlementTaxableLumpSums(args);
  return round2(t.taxableEncashment + t.taxableGratuity);
}

/** The separation payslip fields the settlement tax reads (0127 columns may be absent). */
type SeparationSlipFields = {
  employee_id?: string | null;
  fnf_settlement_id?: string | null;
  leave_encashment?: number | string | null;
  gratuity?: number | string | null;
  base_salary?: number | string | null;
};

/**
 * The taxable part of each slip's settlement lump sums, keyed by the slip object. Slips with no
 * leave encashment or gratuity (every slip before 0127) are left out. Reads what the settlement
 * used: the tenure and exit cause on the settlement, the minimum years in fnf_settings, and the
 * monthly basic (the slip's base salary times the team rule's basic percentage).
 */
export async function separationTaxableBySlip<T extends SeparationSlipFields>(
  db: Db,
  slips: readonly T[],
): Promise<Map<T, number>> {
  const out = new Map<T, number>();
  const withLumpSums = slips.filter(
    (s) => Number(s.leave_encashment ?? 0) > 0 || Number(s.gratuity ?? 0) > 0,
  );
  if (withLumpSums.length === 0) return out;

  const settlementIds = [
    ...new Set(
      withLumpSums.map((s) => s.fnf_settlement_id).filter(Boolean) as string[],
    ),
  ];
  const employeeIds = [
    ...new Set(withLumpSums.map((s) => String(s.employee_id))),
  ];
  const [settlementsRes, settingsRes, employeesRes, rulesRes] =
    await Promise.all([
      settlementIds.length
        ? table<SettlementRow>(db, "fnf_settlements")
            .select("*")
            .in("id", settlementIds)
        : Promise.resolve({ data: [], error: null }),
      table<SettingsRow>(db, "fnf_settings").select("*"),
      table<EmployeeSalaryRow>(db, "employees")
        .select("id, team_id, base_salary")
        .in("id", employeeIds),
      table<SalaryRule>(db, "salary_rules").select("*"),
    ]);
  for (const res of [settlementsRes, settingsRes, employeesRes, rulesRes])
    if (res?.error)
      throw dbError(
        res.error,
        "Could not load the settlement details for tax.",
      );

  const settlementById = new Map<string, SettlementRow>(
    (settlementsRes.data ?? []).map((r) => [String(r.id), r]),
  );
  const employeeById = new Map<string, EmployeeSalaryRow>(
    (employeesRes.data ?? []).map((r) => [String(r.id), r]),
  );
  const settingsRow = (settingsRes.data ?? [])[0];
  const minYears = Number(settingsRow?.gratuity_min_years ?? 5);
  const { buildSnapshot, ruleFor } = await import("@/lib/payroll");
  const snapshot = buildSnapshot(rulesRes.data ?? []);

  for (const slip of withLumpSums) {
    const employee = employeeById.get(String(slip.employee_id));
    const settlement = slip.fnf_settlement_id
      ? settlementById.get(String(slip.fnf_settlement_id))
      : undefined;
    const rule = ruleFor(snapshot, employee?.team_id ?? null);
    const baseSalary =
      Number(slip.base_salary ?? 0) > 0
        ? Number(slip.base_salary)
        : Number(employee?.base_salary ?? 0);
    const gratuity = Number(slip.gratuity ?? 0);
    out.set(
      slip,
      separationTaxableIncome({
        leaveEncashment: Number(slip.leave_encashment ?? 0),
        gratuity,
        monthlyBasic: round2((baseSalary * rule.basic_percentage) / 100),
        // No settlement row found: no proof the gratuity is under the Act, so fully taxable.
        gratuityUnderAct: settlement
          ? gratuityPaidUnderAct({
              gratuity,
              completedYears: Number(settlement.gratuity_years ?? 0),
              minYears,
              exitCause: exitCauseOf(settlement.exit_cause),
            })
          : false,
      }),
    );
  }
  return out;
}

/**
 * Separation payslips of these employees with a period end in [from, toExclusive) (or up to and
 * including `toInclusive`). select("*") so the lump-sum columns are read when 0127 is applied and
 * simply absent before it.
 */
export async function loadSeparationSlips(
  db: Db,
  employeeIds: string[],
  from: string,
  to: { before?: string; through?: string },
): Promise<SlipRow[]> {
  if (employeeIds.length === 0) return [];
  let query = table<SlipRow>(db, "payslips")
    .select("*")
    .eq("disbursement_channel", SEPARATION_CHANNEL)
    .in("employee_id", employeeIds)
    .gte("period_end", from);
  if (to.before) query = query.lt("period_end", to.before);
  if (to.through) query = query.lte("period_end", to.through);
  const { data, error } = await query;
  if (error) throw dbError(error, "Could not load separation payslips.");
  return data ?? [];
}

/**
 * Folds settlement income into the year's payslip rows (bug 5):
 *  - a separation slip tied to one of `runIds` is already in `rows` (matched by id): its taxable
 *    lump sums are added to its gross_pay;
 *  - an off-cycle separation slip with no run (payroll_run_id NULL) is added, with its taxable
 *    lump sums in gross_pay. When the employee already has a slip for that month, it is merged
 *    into it, so the month count does not grow.
 * Slips tied to a run that is not in `runIds` (a draft) are left for that run.
 */
export async function withSeparationIncome<
  R extends { employee_id?: string | null; period_end?: string | null },
>(
  db: Db,
  rows: R[],
  separationSlips: SlipRow[],
  runIds: readonly string[],
): Promise<R[]> {
  const counted = new Set(runIds);
  const relevant = separationSlips.filter(
    (s) => !s.payroll_run_id || counted.has(String(s.payroll_run_id)),
  );
  if (relevant.length === 0) return rows;
  const taxable = await separationTaxableBySlip(db, relevant);
  const out = [...rows];
  // The same array, read as money rows: rows added below are pushed onto `out`.
  const money = out as MoneyRow[];
  const byId = new Map<string, MoneyRow>();
  for (const r of money) if (r.id) byId.set(String(r.id), r);
  for (const slip of relevant) {
    const extra = taxable.get(slip) ?? 0;
    if (slip.payroll_run_id) {
      const row = byId.get(String(slip.id));
      if (row && extra)
        row.gross_pay = round2(Number(row.gross_pay ?? 0) + extra);
      continue;
    }
    const month = String(slip.period_end ?? "").slice(0, 7);
    const sameMonth = money.find(
      (r) =>
        String(r.employee_id) === String(slip.employee_id) &&
        String(r.period_end ?? "").slice(0, 7) === month,
    );
    if (sameMonth) {
      for (const f of SLIP_MONEY_FIELDS)
        sameMonth[f] = round2(Number(sameMonth[f] ?? 0) + Number(slip[f] ?? 0));
      sameMonth.gross_pay = round2(Number(sameMonth.gross_pay) + extra);
      continue;
    }
    const added: MoneyRow = {
      id: slip.id,
      payroll_run_id: null,
      employee_id: slip.employee_id,
      period_end: slip.period_end,
    };
    for (const f of SLIP_MONEY_FIELDS) added[f] = Number(slip[f] ?? 0);
    added.gross_pay = round2(Number(added.gross_pay) + extra);
    money.push(added);
  }
  return out;
}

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
  const rows = await fetchAll<ClaimRow>(async (from, to) => {
    const result = await table<ClaimRow>(db, "reimbursement_claims")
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
    throw dbError(failure as DbError, "Could not load reimbursement claims.");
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

type PreviousEmployerIncome = {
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

function toPrevious(row: PreviousIncomeRow): PreviousEmployerIncome {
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
  const { data, error } = await table<PreviousIncomeRow>(
    db,
    PREVIOUS_EMPLOYER_TABLE,
  )
    .select(
      "employee_id, financial_year, previous_gross, previous_tds, employer_name, updated_at",
    )
    .eq("financial_year", financialYear)
    .in("employee_id", employeeIds);
  if (error) {
    if (isPreviousEmployerTableMissing(error)) return out;
    throw dbError(error, "Could not load previous employer income.");
  }
  for (const row of data ?? [])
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

function declarationFromRow(row: DeclarationRow): DeclarationFields {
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

  const { data: runs, error: runError } = await table<{ id: string }>(
    db,
    "payroll_runs",
  )
    .select("id")
    .in("status", ["finalized", "published"])
    .gte("period_end", start)
    .lt("period_end", beforePeriodEnd);
  if (runError) throw dbError(runError, "Could not load payroll runs.");
  const runIds = ((runs ?? []) as { id: string }[])
    .map((r) => r.id)
    .filter((id) => id !== excludeRunId);

  const { fetchAll } = await import("@/lib/fetch-all.server");
  const runRows =
    runIds.length === 0
      ? []
      : await fetchAll<SlipRow>((from, to) =>
          table<SlipRow>(db, "payslips")
            .select(
              "id, payroll_run_id, employee_id, period_end, gross_pay, basic_wage, hra, deduction_pf, deduction_esi, deduction_pt, deduction_tds",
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
    runIds.length ? await supabaseOneTimeLineStore(db).listForRuns(runIds) : [],
  );
  // Taxable reimbursement claims paid by those runs (0136), counted the same way (bug 8).
  const claims = await taxableClaimsByRunAndEmployee(db, runIds, employeeIds);
  // Settlement income (bug 5): taxable leave encashment and gratuity on separation slips, and
  // off-cycle separation slips that belong to no run.
  const rows = await withSeparationIncome(
    db,
    runRows,
    await loadSeparationSlips(db, employeeIds, start, {
      before: beforePeriodEnd,
    }),
    runIds,
  );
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
  // COMPLIANCE VERIFICATION REQUIRED: when exact is false, payroll falls back to the most recent
  // configured slab table until a CA supplies statutory figures for `financialYear`.
  const { exact } = getTaxTable(financialYear);
  const ids = employees.map((e) => e.id);

  const declarationByEmployee = new Map<string, DeclarationRow>();
  if (ids.length > 0) {
    const { data, error } = await table<DeclarationRow>(
      db,
      "employee_tax_declarations",
    )
      .select("*")
      .eq("financial_year", financialYear)
      .in("employee_id", ids);
    if (error)
      throw dbError(error, "Could not load employee tax declarations.");
    for (const row of data ?? [])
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

  const { data: profile } = await table<{
    tax_verification_cutoff_date: string | null;
  }>(db, "company_profile")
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
    taxTableFallback: !exact,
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
  const { error } = await table(db, "payroll_ytd_accumulators").upsert(rows, {
    onConflict: "employee_id,financial_year",
  });
  if (error) throw dbError(error, "Could not save payroll ytd accumulators.");
  return rows.length;
}
