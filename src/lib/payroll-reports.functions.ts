import { fetchAll } from "@/lib/fetch-all";
import { collectInChunks, inChunks } from "@/lib/in-chunks";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sanitizeCsvField } from "@/lib/csv";
import {
  employerPfWage,
  generatePayrollRunSummary,
  generateEpfEcrFile,
  generateEsicReturnCsv,
  oneTimeTotalsByEmployee,
  type EpfEcrRecord,
  type EsicReturnRecord,
  type PayrollRunSummaryReport,
} from "@/lib/payroll-reports";
import {
  esiContractualWageFor,
  esiContribution,
  ruleFor,
  type RuleParams,
  type RuleSnapshot,
} from "@/lib/payroll";
import {
  buildPtReturnByState,
  parsePtStateRules,
  type PtReturnEmployee,
  type PtReturnPayslip,
} from "@/lib/professional-tax";
import { resolvePfWageCeiling } from "@/lib/epf-ceiling";
import { professionalTaxDeduction, type TaxRegime } from "@/lib/tax";
import { financialYearOf } from "@/lib/tax-declarations";
import { requirePermission } from "@/lib/authz.server";
import { dbError } from "@/lib/user-message";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  const mod = await import("@/integrations/supabase/client.server");
  return mod.supabaseAdmin;
}

/** Every statutory export leaves an audit row; if it cannot be written the export fails. */
async function auditExport(
  db: AdminClient,
  actorUserId: string,
  action: string,
  runId: string,
  filename: string | null,
  recordCount: number,
) {
  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  await recordCriticalAudit(db, {
    actorUserId,
    action,
    entityType: "payroll_runs",
    entityId: runId,
    metadata: { runId, filename, recordCount },
  });
}

/**
 * Statutory Working Papers: summaries the CA or the government portal uses to prepare the actual
 * filing. They are never the filing and never contain placeholder identifiers.
 */
export const WORKING_PAPER_NAMES = {
  ecr: "ECR working paper",
  esic: "ESIC working paper",
  pt: "PT working paper",
  form24q: "24Q working paper",
} as const;

/** Employer PF contribution rate (EPF + EPS), fixed by the EPF Act. */
const EMPLOYER_PF_RATE = 12;
/** Employer EPS share of the PF wage, fixed by the EPF Act. */
const EPS_RATE = 8.33;
const EMPLOYER_ESI_RATE = 3.25;

const round2 = (n: number) => Math.round(n * 100) / 100;

type StatutorySlip = {
  id?: string | null;
  employee_id?: string | null;
  employee_name?: string | null;
  payroll_run_id?: string | null;
  disbursement_channel?: string | null;
  gross_pay?: number | string | null;
  basic_wage?: number | string | null;
  hra?: number | string | null;
  special_allowance?: number | string | null;
  net_pay?: number | string | null;
  reimbursements?: number | string | null;
  deduction_pf?: number | string | null;
  deduction_esi?: number | string | null;
  deduction_pt?: number | string | null;
  deduction_tds?: number | string | null;
  deduction_other?: number | string | null;
  [column: string]: unknown;
};

export type StatutoryEmployee = {
  id: string;
  name?: string | null;
  uan?: string | null;
  esi_number?: string | null;
  pan?: string | null;
  pf_capped?: boolean | null;
  is_pf_eligible?: boolean | null;
  is_esi_eligible?: boolean | null;
  team_id?: string | null;
  join_date?: string | null;
  service_start_date?: string | null;
  base_salary?: number | string | null;
};

/** True for an empty identifier or one made only of zeros (an old placeholder). */
export function isMissingIdentifier(value: unknown): boolean {
  const text = String(value ?? "").trim();
  return text === "" || /^0+$/.test(text);
}

/**
 * The refusal when people in a working paper are missing an identifier. The screen puts
 * "Could not download the <paper>." in front of it.
 */
export function missingIdentifierMessage(
  identifier: string,
  names: readonly string[],
): string {
  const n = names.length;
  return `${n} ${n === 1 ? "person has" : "people have"} no ${identifier}: ${names.join(", ")}. Add it on their employee profile, then download again.`;
}

function withColumns(columns: string, extra: readonly string[]): string {
  const have = new Set(columns.split(",").map((c) => c.trim()));
  const add = extra.filter((c) => !have.has(c));
  return add.length ? `${columns}, ${add.join(", ")}` : columns;
}

/**
 * The run's own payslips plus off-cycle F&F payslips in the period that are not tied to another
 * run. An off-cycle slip sits alongside the employee's regular slip; a slip already in the run is
 * not counted twice.
 */
export function mergeStatutorySlips(
  runSlips: readonly StatutorySlip[],
  offCycleSlips: readonly StatutorySlip[],
  runId: string,
): StatutorySlip[] {
  const out = [...runSlips];
  const seen = new Set(runSlips.map((s) => s.id).filter(Boolean));
  for (const slip of offCycleSlips) {
    const tiedHere = slip.payroll_run_id === runId;
    const tiedElsewhere = Boolean(slip.payroll_run_id) && !tiedHere;
    if (tiedHere || tiedElsewhere) continue;
    if (slip.id && seen.has(slip.id)) continue;
    out.push(slip);
    if (slip.id) seen.add(slip.id);
  }
  return out;
}

/**
 * Loads payslips for a payroll run, plus the synthesized off-cycle separation payslips in the
 * same period, so the working papers capture exit-month wages and withholdings.
 */
export async function loadPayslipsForRunAndStatutoryReports(
  db: AdminClient,
  runId: string,
  periodStart: string,
  periodEnd: string,
  columns: string,
): Promise<any[]> {
  const cols = withColumns(columns, [
    "id",
    "employee_id",
    "payroll_run_id",
    "disbursement_channel",
  ]);
  const runPayslips = await fetchAll<any>((from, to) =>
    db
      .from("payslips")
      .select(cols)
      .eq("payroll_run_id", runId)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch(() => {
    throw new Error("Failed to load payslips.");
  });

  const offCycleSlips = await fetchAll<any>((from, to) =>
    db
      .from("payslips")
      .select(cols)
      .eq("disbursement_channel", "off_cycle_settlement")
      .gte("period_start", periodStart)
      .lte("period_end", periodEnd)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch(() => {
    throw new Error("Failed to load F&F payslips.");
  });

  return mergeStatutorySlips(
    runPayslips as unknown as StatutorySlip[],
    offCycleSlips as unknown as StatutorySlip[],
    runId,
  );
}

type PersonSlips = { employeeId: string | null; slips: StatutorySlip[] };

function groupByPerson(slips: readonly StatutorySlip[]): PersonSlips[] {
  const out = new Map<string, PersonSlips>();
  slips.forEach((slip, i) => {
    const key = slip.employee_id
      ? `e:${slip.employee_id}`
      : `s:${slip.id ?? i}`;
    const entry = out.get(key);
    if (entry) entry.slips.push(slip);
    else out.set(key, { employeeId: slip.employee_id ?? null, slips: [slip] });
  });
  return [...out.values()];
}

function sumOf(slips: readonly StatutorySlip[], field: string): number {
  return round2(slips.reduce((t, s) => t + Number(s[field] || 0), 0));
}

function firstText(
  slips: readonly StatutorySlip[],
  field: string,
  fallback: unknown,
): string {
  for (const s of slips)
    if (!isMissingIdentifier(s[field])) return String(s[field]).trim();
  return isMissingIdentifier(fallback) ? "" : String(fallback).trim();
}

function personName(
  slips: readonly StatutorySlip[],
  emp: StatutoryEmployee | undefined,
): string {
  for (const s of slips) if (s.employee_name) return String(s.employee_name);
  return emp?.name ?? "Unnamed employee";
}

/**
 * ECR working paper rows. Only PF members are included (PF deducted, or PF-eligible). EPF wages
 * follow the PF wage ceiling (resolvePfWageCeiling: the configured `pf_wage_ceiling`, 0 = no
 * ceiling, or the statutory ceiling by date on runs created after the 2026 change) unless the
 * person is on uncapped PF. EPS and EDLI wages are never above the EPF wages, and when the period
 * is given never above the statutory ceiling for it (₹15,000 before 17 Sep 2026, ₹25,000 from
 * then), even when PF is paid on full basic. NCP days are whole numbers.
 * Anyone included without a UAN is listed in `missingUan` and left out of `records`.
 */
export function buildEcrWorkingPaper(args: {
  payslips: readonly StatutorySlip[];
  employees: ReadonlyMap<string, StatutoryEmployee>;
  /** The configured PF wage ceiling for this employee (0 = no ceiling). */
  pfWageCeilingFor: (emp: StatutoryEmployee | undefined) => number;
  daysInMonth: number;
  /** The run's period (yyyy-mm-dd). When given, EPS and EDLI wages are capped by law for it. */
  periodStart?: string | undefined;
  periodEnd?: string | undefined;
  /** The run's snapshot has pfCeilingByDate (created after the 2026 ceiling change). */
  pfCeilingByDate?: boolean | undefined;
}): { records: EpfEcrRecord[]; missingUan: string[] } {
  const records: EpfEcrRecord[] = [];
  const missingUan: string[] = [];
  for (const person of groupByPerson(args.payslips)) {
    const emp = person.employeeId
      ? args.employees.get(person.employeeId)
      : undefined;
    const pf = sumOf(person.slips, "deduction_pf");
    const isMember =
      pf > 0 || (emp !== undefined && emp.is_pf_eligible !== false);
    if (!isMember) continue;

    const memberName = personName(person.slips, emp);
    const uan = firstText(person.slips, "uan", emp?.uan);
    if (!uan) {
      missingUan.push(memberName);
      continue;
    }

    const basic = sumOf(person.slips, "basic_wage");
    const resolved = resolvePfWageCeiling({
      configured: Math.max(0, Number(args.pfWageCeilingFor(emp) || 0)),
      byDate: args.pfCeilingByDate === true,
      periodStart: args.periodStart,
      periodEnd: args.periodEnd,
    });
    const epfWages = Math.round(
      employerPfWage({
        basic,
        pf,
        pfWageCeiling: Number.isFinite(resolved.epf) ? resolved.epf : 0,
        pfCapped: emp?.pf_capped ?? undefined,
      }),
    );
    const epsWages = Math.round(
      Math.min(
        basic,
        epfWages,
        Number.isFinite(resolved.eps) ? resolved.eps : basic,
      ),
    );
    const eeShare = Math.round(pf);
    const epsShare = Math.round((epsWages * EPS_RATE) / 100);
    const employerTotal = Math.round((epfWages * EMPLOYER_PF_RATE) / 100);
    const lop = sumOf(person.slips, "loss_of_pay_days");
    const ncpDays = Math.min(
      Math.max(0, Math.round(args.daysInMonth)),
      Math.max(0, Math.round(lop)),
    );

    records.push({
      uan,
      memberName,
      grossWages: Math.round(sumOf(person.slips, "gross_pay")),
      epfWages,
      epsWages,
      edliWages: epsWages,
      eeShare,
      epsShare,
      erShare: Math.max(0, employerTotal - epsShare),
      ncpDays,
      refundOfAdvances: 0,
    });
  }
  return { records, missingUan };
}

/**
 * ESIC working paper rows. A person is included when ESI was deducted, or when they are
 * ESI-eligible and their contractual wage at the start of the ESI Contribution Period is within
 * the ceiling (esiContractualWageFor, the same rule the payroll calculation uses). The employer
 * share is worked out for everyone included (covered), rounded up to the next rupee.
 * Anyone included without an ESI IP number is listed in `missingIp` and left out of `records`.
 */
export function buildEsicWorkingPaper(args: {
  payslips: readonly StatutorySlip[];
  employees: ReadonlyMap<string, StatutoryEmployee>;
  periodEnd: string;
  esiWageCeilingFor: (emp: StatutoryEmployee | undefined) => number;
  salaryHistory: ReadonlyMap<
    string,
    { effective_from: string; base_salary: number }[]
  >;
  employerEsiRate?: number;
}): { records: EsicReturnRecord[]; missingIp: string[] } {
  const employerRate = args.employerEsiRate ?? EMPLOYER_ESI_RATE;
  const records: EsicReturnRecord[] = [];
  const missingIp: string[] = [];
  for (const person of groupByPerson(args.payslips)) {
    const emp = person.employeeId
      ? args.employees.get(person.employeeId)
      : undefined;
    const eeContribution = sumOf(person.slips, "deduction_esi");
    let covered = eeContribution > 0;
    if (!covered && emp && emp.is_esi_eligible !== false) {
      const contractualWage = esiContractualWageFor({
        periodEnd: args.periodEnd,
        joinDate: emp.service_start_date ?? emp.join_date ?? null,
        defaultBaseSalary: Number(emp.base_salary ?? 0),
        salaryHistory: args.salaryHistory.get(emp.id),
      });
      covered = contractualWage <= Number(args.esiWageCeilingFor(emp));
    }
    if (!covered) continue;

    const ipName = personName(person.slips, emp);
    const ipNumber = firstText(person.slips, "esi_number", emp?.esi_number);
    if (!ipNumber) {
      missingIp.push(ipName);
      continue;
    }

    const gross = sumOf(person.slips, "gross_pay");
    const paidDays = sumOf(person.slips, "payable_days");
    records.push({
      ipNumber,
      ipName,
      paidDays,
      totalMonthlyWages: gross,
      employeeContribution: eeContribution,
      // The employer share follows coverage in the ESI Contribution Period, not whether an
      // employee share was taken (a covered person on a low or zero wage month still has one
      // when wages were paid), rounded up to the rupee like the payslip's employee share.
      employerContribution: esiContribution(gross, employerRate),
      reasonForZeroWorkingDays:
        paidDays === 0 ? "Loss of pay / Leave" : undefined,
    });
  }
  return { records, missingIp };
}

type Form24QWorkingRow = {
  pan: string;
  employeeName: string;
  regime: TaxRegime;
  /** Gross pay on the payslips (regular and off-cycle F&F). */
  salaryPaid: number;
  /** One-Time Earning credits paid in the run (taxable). Recoveries do not reduce it. */
  oneTimeCredits: number;
  /** Reimbursement claims from taxable categories paid in the run. */
  taxableClaims: number;
  /** Taxable part of leave encashment and gratuity on a separation payslip (after exemptions). */
  settlementTaxable: number;
  grossSalary: number;
  /** Professional Tax under section 16(iii); old regime only. No standard deduction here. */
  section16Deductions: number;
  /** Employee PF under Chapter VI-A (80C); old regime only. */
  chapterViaDeductions: number;
  taxableIncome: number;
  tdsDeducted: number;
  /** Form 12B figures for the financial year (yearly, not this month). */
  previousEmployerGross: number;
  previousEmployerTds: number;
};

export function buildForm24QWorkingPaper(args: {
  payslips: readonly StatutorySlip[];
  employees: ReadonlyMap<string, StatutoryEmployee>;
  /** Regime from the employee's tax declaration; no declaration means the new regime. */
  regimeByEmployee: ReadonlyMap<string, TaxRegime>;
  oneTimeCreditsByEmployee: ReadonlyMap<string, number>;
  /** Taxable settlement lump sums per employee; none when not given. */
  settlementTaxableByEmployee?: ReadonlyMap<string, number>;
  previousByEmployee: ReadonlyMap<
    string,
    { previousGross: number; previousTds: number }
  >;
  /** Taxable reimbursement claims paid per employee; none when not given. */
  taxableClaimsByEmployee?: ReadonlyMap<string, number>;
}): Form24QWorkingRow[] {
  return groupByPerson(args.payslips).map((person) => {
    const id = person.employeeId;
    const emp = id ? args.employees.get(id) : undefined;
    const regime: TaxRegime =
      (id && args.regimeByEmployee.get(id)) === "old" ? "old" : "new";
    const salaryPaid = sumOf(person.slips, "gross_pay");
    const oneTimeCredits = round2(
      Math.max(0, Number((id && args.oneTimeCreditsByEmployee.get(id)) || 0)),
    );
    const settlementTaxable = round2(
      Math.max(
        0,
        Number((id && args.settlementTaxableByEmployee?.get(id)) || 0),
      ),
    );
    const taxableClaims = round2(
      Number((id && args.taxableClaimsByEmployee?.get(id)) || 0),
    );
    const grossSalary = round2(
      salaryPaid + oneTimeCredits + settlementTaxable + taxableClaims,
    );
    const pt = sumOf(person.slips, "deduction_pt");
    const pf = sumOf(person.slips, "deduction_pf");
    const section16Deductions = professionalTaxDeduction(regime, pt);
    const chapterViaDeductions = regime === "old" ? pf : 0;
    const previous = id ? args.previousByEmployee.get(id) : undefined;
    return {
      pan: firstText(person.slips, "pan", emp?.pan),
      employeeName: personName(person.slips, emp),
      regime,
      salaryPaid,
      oneTimeCredits,
      settlementTaxable,
      taxableClaims,
      grossSalary,
      section16Deductions,
      chapterViaDeductions,
      taxableIncome: round2(
        Math.max(0, grossSalary - section16Deductions - chapterViaDeductions),
      ),
      tdsDeducted: sumOf(person.slips, "deduction_tds"),
      previousEmployerGross: round2(Math.max(0, previous?.previousGross ?? 0)),
      previousEmployerTds: round2(Math.max(0, previous?.previousTds ?? 0)),
    };
  });
}

/** The 24Q working paper CSV. A missing PAN is left blank and noted, never filled in. */
export function form24QWorkingPaperCsv(
  financialYear: string,
  quarter: string,
  month: string,
  rows: readonly Form24QWorkingRow[],
): string {
  const headers = [
    "PAN of Employee",
    "Name of Employee",
    "Tax Regime",
    "Salary Paid (INR)",
    "One-time Earnings (INR)",
    "Taxable Leave Encashment and Gratuity (INR)",
    "Gross Salary (INR)",
    "Deductions u/s 16 (PT - old regime)",
    "Deductions under Chapter VI-A (PF - old regime)",
    "Taxable Salary (INR)",
    "TDS Deducted (INR)",
    "Previous Employer Gross for the Year (Form 12B)",
    "Previous Employer TDS for the Year (Form 12B)",
    // At the end, so the columns already in use keep their places.
    "Taxable Reimbursements in Gross Salary (INR)",
    "Notes",
  ];
  const lines = rows.map((r) =>
    [
      sanitizeCsvField(r.pan),
      sanitizeCsvField(r.employeeName),
      r.regime === "old" ? "Old" : "New",
      r.salaryPaid.toFixed(2),
      r.oneTimeCredits.toFixed(2),
      r.settlementTaxable.toFixed(2),
      r.grossSalary.toFixed(2),
      r.section16Deductions.toFixed(2),
      r.chapterViaDeductions.toFixed(2),
      r.taxableIncome.toFixed(2),
      r.tdsDeducted.toFixed(2),
      r.previousEmployerGross.toFixed(2),
      r.previousEmployerTds.toFixed(2),
      r.taxableClaims.toFixed(2),
      r.pan ? "" : "No PAN on file",
    ].join(","),
  );
  return [
    `# 24Q working paper - FY ${financialYear} - ${quarter} - month ${month}. For preparing Form 24Q; this is not the filing.`,
    headers.join(","),
    ...lines,
  ].join("\r\n");
}

export function workingPaperFilename(
  paper: "ecr" | "esic" | "form24q",
  periodStart: string,
): string {
  const month = periodStart.slice(0, 7);
  if (paper === "ecr") return `ecr_working_paper_${month}.txt`;
  if (paper === "esic") return `esic_working_paper_${month}.csv`;
  return `24q_working_paper_FY${financialYearOf(periodStart)}_${quarterOf(periodStart)}_${month}.csv`;
}

export function ptWorkingPaperFilename(filename: string): string {
  return filename.replace(/^pt_return_/, "pt_working_paper_");
}

function quarterOf(isoDate: string): string {
  const month = parseInt(isoDate.slice(5, 7), 10);
  if (month >= 4 && month <= 6) return "Q1";
  if (month >= 7 && month <= 9) return "Q2";
  if (month >= 10 && month <= 12) return "Q3";
  return "Q4";
}

function daysInMonthOf(isoDate: string): number {
  const year = parseInt(isoDate.slice(0, 4), 10);
  const month = parseInt(isoDate.slice(5, 7), 10);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Rules per employee: the run's frozen snapshot, else today's company rule (older runs). */
async function runRuleLookup(
  db: AdminClient,
  snapshot: RuleSnapshot | null | undefined,
): Promise<(emp: StatutoryEmployee | undefined) => RuleParams> {
  if (snapshot?.org) {
    return (emp) => ruleFor(snapshot, emp?.team_id ?? null);
  }
  const { data: orgRule, error } = await db
    .from("salary_rules")
    .select("*")
    .is("team_id", null)
    .maybeSingle();
  if (error) throw new Error("Could not load the salary rules.");
  const fallback: RuleSnapshot = {
    org: (orgRule ?? {}) as RuleParams,
    teams: {},
  };
  return () => ruleFor(fallback, null);
}

function uniqueEmployeeIds(slips: readonly StatutorySlip[]): string[] {
  return [
    ...new Set(slips.map((p) => p.employee_id).filter(Boolean) as string[]),
  ];
}

export const exportPayrollRunSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }): Promise<PayrollRunSummaryReport> => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status, finalized_at")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "employee_id, gross_pay, basic_wage, hra, special_allowance, net_pay, deduction_pf, deduction_esi, deduction_pt, deduction_tds, deduction_other, reimbursements",
    );

    // One-Time Earnings of this run (empty before migration 0122), counted once per person on
    // their regular slip.
    const { supabaseOneTimeLineStore } =
      await import("@/lib/payroll-lines.server");
    const { lines } = await supabaseOneTimeLineStore(db).listForRun(data.runId);
    const oneTime = oneTimeTotalsByEmployee(lines);
    const counted = new Set<string>();
    const oneTimeFor = (p: {
      employee_id?: string | null;
      payroll_run_id?: string | null;
      disbursement_channel?: string | null;
    }) => {
      if (
        !p.employee_id ||
        p.payroll_run_id !== data.runId ||
        p.disbursement_channel === "off_cycle_settlement" ||
        counted.has(p.employee_id)
      )
        return { credits: 0, deductions: 0 };
      counted.add(p.employee_id);
      const t = oneTime.get(p.employee_id);
      return { credits: t?.credits ?? 0, deductions: t?.deductions ?? 0 };
    };

    const report = generatePayrollRunSummary({
      payrollRunId: run.id,
      periodStart: run.period_start,
      periodEnd: run.period_end,
      status: run.status,
      finalizedAt: run.finalized_at,
      payslips: payslips.map((p) => {
        const ot = oneTimeFor(p);
        return {
          gross_pay: Number(p.gross_pay || 0),
          basic_wage: Number(p.basic_wage || 0),
          hra: Number(p.hra || 0),
          special_allowance: Number(p.special_allowance || 0),
          net_pay: Number(p.net_pay || 0),
          reimbursements: Number(p.reimbursements || 0),
          deduction_pf: Number(p.deduction_pf || 0),
          deduction_esi: Number(p.deduction_esi || 0),
          deduction_pt: Number(p.deduction_pt || 0),
          deduction_tds: Number(p.deduction_tds || 0),
          deduction_other: Number(p.deduction_other || 0),
          one_time_credits: ot.credits,
          one_time_deductions: ot.deductions,
        };
      }),
    });
    await auditExport(
      db,
      context.userId,
      "payroll_export_run_summary",
      data.runId,
      null,
      payslips.length,
    );
    return report;
  });

export const exportEpfEcrFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status, rule_snapshot")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "id, employee_id, employee_name, gross_pay, basic_wage, deduction_pf, loss_of_pay_days, uan",
    );

    const empIds = uniqueEmployeeIds(payslips);
    const { data: emps, error: empErr } = empIds.length
      ? await inChunks(empIds, (ids) =>
          db
            .from("employees")
            .select("id, name, uan, pf_capped, is_pf_eligible, team_id")
            .in("id", ids),
        )
      : { data: [], error: null };
    if (empErr)
      throw new Error("Could not load employees for the ECR working paper.");
    const employees = new Map<string, StatutoryEmployee>(
      (emps ?? []).map((e) => [e.id, e] as const),
    );
    const ruleOf = await runRuleLookup(
      db,
      run.rule_snapshot as RuleSnapshot | null,
    );

    const { records, missingUan } = buildEcrWorkingPaper({
      payslips,
      employees,
      pfWageCeilingFor: (emp) => ruleOf(emp).pf_wage_ceiling,
      daysInMonth: daysInMonthOf(run.period_start),
      periodStart: run.period_start,
      periodEnd: run.period_end,
      pfCeilingByDate:
        (run.rule_snapshot as RuleSnapshot | null)?.pfCeilingByDate === true,
    });
    if (missingUan.length > 0)
      throw new Error(missingIdentifierMessage("UAN", missingUan));

    const content = generateEpfEcrFile(records);
    const filename = workingPaperFilename("ecr", run.period_start);
    await auditExport(
      db,
      context.userId,
      "statutory_export_epf_ecr",
      data.runId,
      filename,
      records.length,
    );
    return { content, filename, recordCount: records.length };
  });

export const exportEsicReturnFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status, rule_snapshot")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "id, employee_id, employee_name, gross_pay, deduction_esi, payable_days, esi_number",
    );

    const empIds = uniqueEmployeeIds(payslips);
    const { data: emps, error: empErr } = empIds.length
      ? await inChunks(empIds, (ids) =>
          db.from("employees").select("*").in("id", ids),
        )
      : { data: [], error: null };
    if (empErr)
      throw new Error("Could not load employees for the ESIC working paper.");
    const employees = new Map<string, StatutoryEmployee>(
      (emps ?? []).map((e) => [e.id, e] as const),
    );

    const historyRows = await collectInChunks(empIds, (ids) =>
      fetchAll<{
        employee_id: string;
        base_salary: number;
        effective_from: string;
      }>((from, to) =>
        db
          .from("employee_salary_history")
          .select("employee_id, base_salary, effective_from")
          .in("employee_id", ids)
          .order("id", { ascending: true })
          .range(from, to),
      ),
    ).catch(() => {
      throw new Error(
        "Could not load salary history for the ESIC working paper.",
      );
    });
    const salaryHistory = new Map<
      string,
      { effective_from: string; base_salary: number }[]
    >();
    for (const row of historyRows) {
      const item = {
        effective_from: String(row.effective_from),
        base_salary: Number(row.base_salary),
      };
      const list = salaryHistory.get(row.employee_id);
      if (list) list.push(item);
      else salaryHistory.set(row.employee_id, [item]);
    }
    const ruleOf = await runRuleLookup(
      db,
      run.rule_snapshot as RuleSnapshot | null,
    );

    const { records, missingIp } = buildEsicWorkingPaper({
      payslips,
      employees,
      periodEnd: run.period_end,
      esiWageCeilingFor: (emp) => ruleOf(emp).esi_wage_ceiling,
      salaryHistory,
    });
    if (missingIp.length > 0)
      throw new Error(missingIdentifierMessage("ESI IP number", missingIp));

    const content = generateEsicReturnCsv(records);
    const filename = workingPaperFilename("esic", run.period_start);
    await auditExport(
      db,
      context.userId,
      "statutory_export_esic_return",
      data.runId,
      filename,
      records.length,
    );
    return { content, filename, recordCount: records.length };
  });

/**
 * PT working paper for a run, one CSV per work-location state, plus a list of employees whose PT
 * used the company default because their state is missing or not set up (PT is governed by the
 * work location's state and returned per state).
 */
export const exportPtReturnFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status, rule_snapshot")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "employee_id, employee_name, gross_pay, deduction_pt",
    );

    // Each employee's state comes from their work location (employees.location_id ->
    // locations.state). Both exist before migration 0125.
    const empIds = uniqueEmployeeIds(payslips);
    const { data: emps, error: empErr } = empIds.length
      ? await inChunks(empIds, (ids) =>
          db.from("employees").select("id, name, location_id").in("id", ids),
        )
      : { data: [], error: null };
    if (empErr)
      throw new Error("Could not load employees for the PT working paper.");
    const locationIds = [
      ...new Set(
        (emps ?? []).map((e) => e.location_id).filter(Boolean) as string[],
      ),
    ];
    const { data: locs, error: locErr } = locationIds.length
      ? await db.from("locations").select("id, state").in("id", locationIds)
      : { data: [], error: null };
    if (locErr)
      throw new Error(
        "Could not load work locations for the PT working paper.",
      );
    const stateByLocation = new Map<string, string | null>(
      (locs ?? []).map((l) => [l.id, l.state ?? null] as const),
    );
    const employees = new Map<string, PtReturnEmployee>();
    for (const e of emps ?? []) {
      employees.set(e.id, {
        name: e.name ?? null,
        location: e.location_id
          ? { state: stateByLocation.get(e.location_id) ?? null }
          : null,
      });
    }

    // State slabs as frozen in the run; runs created before 0125 fall back to today's settings.
    let ptStateRules = parsePtStateRules(
      (run.rule_snapshot as { org?: { pt_state_rules?: unknown } } | null)?.org
        ?.pt_state_rules,
    );
    if (!ptStateRules) {
      const { data: orgRule, error: orgRuleErr } = await db
        .from("salary_rules")
        .select("*")
        .is("team_id", null)
        .maybeSingle();
      if (orgRuleErr)
        throw dbError(orgRuleErr, "Could not load the salary rules.");
      ptStateRules = parsePtStateRules(
        (orgRule as (typeof orgRule & { pt_state_rules?: unknown }) | null)
          ?.pt_state_rules,
      );
    }

    const monthStr = run.period_end.slice(0, 7);
    const result = buildPtReturnByState({
      monthStr,
      payslips: payslips as PtReturnPayslip[],
      employees,
      ptStateRules,
    });
    const files = result.files.map((f) => ({
      state: f.state,
      filename: ptWorkingPaperFilename(f.filename),
      content: f.content,
      employeeCount: f.employeeCount,
      totalPt: f.totalPt,
    }));
    const filenames = [
      ...files.map((f) => f.filename),
      ...(result.needsFixingFile ? [result.needsFixingFile.filename] : []),
    ];
    await auditExport(
      db,
      context.userId,
      "statutory_export_pt_return",
      data.runId,
      filenames.join(", ") || null,
      payslips.length,
    );
    return {
      files,
      needsFixingFile: result.needsFixingFile,
      needsFixingCount: result.needsFixing.length,
      noPtStates: result.noPtStates,
      recordCount: payslips.length,
    };
  });

export const exportForm24QFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { runId: string }) => {
    if (!input?.runId) throw new Error("Missing runId parameter.");
    return { runId: String(input.runId) };
  })
  .handler(async ({ data, context }) => {
    await requirePermission(
      context.supabase,
      "statutory.export",
      "Only HR / Admin can export statutory reports.",
    );
    const db = await admin();

    const { data: run, error: runErr } = await db
      .from("payroll_runs")
      .select("id, period_start, period_end, status")
      .eq("id", data.runId)
      .single();
    if (runErr || !run) throw new Error("Payroll run not found.");

    const payslips = await loadPayslipsForRunAndStatutoryReports(
      db,
      data.runId,
      run.period_start,
      run.period_end,
      "id, employee_id, employee_name, gross_pay, deduction_pf, deduction_pt, deduction_tds, pan",
    );

    const empIds = uniqueEmployeeIds(payslips);
    const { data: emps, error: empErr } = empIds.length
      ? await inChunks(empIds, (ids) =>
          db.from("employees").select("id, name, pan").in("id", ids),
        )
      : { data: [], error: null };
    if (empErr)
      throw new Error("Could not load employees for the 24Q working paper.");
    const employees = new Map<string, StatutoryEmployee>(
      (emps ?? []).map((e) => [e.id, e] as const),
    );

    // Same financial-year key as the tax declarations and Form 12B tables ("2026-27").
    const financialYear = financialYearOf(run.period_start);
    const quarter = quarterOf(run.period_start);

    const { data: declRows, error: declErr } = empIds.length
      ? await inChunks(empIds, (ids) =>
          db
            .from("employee_tax_declarations")
            .select("employee_id, regime")
            .eq("financial_year", financialYear)
            .in("employee_id", ids),
        )
      : { data: [], error: null };
    if (declErr)
      throw new Error(
        "Could not load tax declarations for the 24Q working paper.",
      );
    const regimeByEmployee = new Map<string, TaxRegime>(
      (declRows ?? []).map((r) => [
        r.employee_id,
        r.regime === "old" ? "old" : "new",
      ]),
    );

    // One-Time Earning credits are taxable salary; recoveries do not reduce it.
    const { supabaseOneTimeLineStore } =
      await import("@/lib/payroll-lines.server");
    const { lines } = await supabaseOneTimeLineStore(db).listForRun(data.runId);
    const oneTimeCreditsByEmployee = new Map<string, number>();
    for (const [id, totals] of oneTimeTotalsByEmployee(lines))
      oneTimeCreditsByEmployee.set(id, totals.credits);

    // Previous Employer Income (Form 12B); none before migration 0126.
    const { loadPreviousEmployerIncome } =
      await import("@/lib/tax-payroll.server");
    const previousByEmployee = await loadPreviousEmployerIncome(
      db,
      empIds,
      financialYear,
    );

    // Taxable part of leave encashment and gratuity on separation payslips (run-tied or
    // off-cycle). Re-read with select("*") so the 0127 columns are used when present.
    const settlementTaxableByEmployee = new Map<string, number>();
    const separationIds = payslips
      .filter((p) => p.disbursement_channel === "off_cycle_settlement" && p.id)
      .map((p) => String(p.id));
    if (separationIds.length > 0) {
      const { data: sepRows, error: sepErr } = await inChunks(
        separationIds,
        (ids) => db.from("payslips").select("*").in("id", ids),
      );
      if (sepErr)
        throw new Error(
          "Could not load F&F payslips for the 24Q working paper.",
        );
      const { separationTaxableBySlip } =
        await import("@/lib/tax-payroll.server");
      for (const [slip, amount] of await separationTaxableBySlip(
        db,
        sepRows ?? [],
      )) {
        const id = String(slip.employee_id);
        settlementTaxableByEmployee.set(
          id,
          round2((settlementTaxableByEmployee.get(id) ?? 0) + amount),
        );
      }
    }

    // Taxable reimbursement claims (0136) paid in the run, counted as Form 16 counts them.
    const { taxableClaimsByRunAndEmployee } =
      await import("@/lib/tax-payroll.server");
    const claims = await taxableClaimsByRunAndEmployee(
      db,
      [data.runId],
      empIds,
    );
    const taxableClaimsByEmployee = new Map(
      empIds.map((id) => [id, claims.get(`${data.runId}|${id}`) ?? 0]),
    );

    const rows = buildForm24QWorkingPaper({
      taxableClaimsByEmployee,
      payslips,
      employees,
      regimeByEmployee,
      oneTimeCreditsByEmployee,
      settlementTaxableByEmployee,
      previousByEmployee,
    });

    const content = form24QWorkingPaperCsv(
      financialYear,
      quarter,
      run.period_start.slice(0, 7),
      rows,
    );
    const filename = workingPaperFilename("form24q", run.period_start);
    await auditExport(
      db,
      context.userId,
      "statutory_export_form24q",
      data.runId,
      filename,
      rows.length,
    );
    return { content, filename, recordCount: rows.length };
  });
