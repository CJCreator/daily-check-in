/**
 * Phase 7 pilot reconciliation. Pure: compares the payable days (and optionally loss-of-pay days and
 * net pay) of the current process, supplied as a CSV, with the payslips of one payroll run. Every
 * input is a plain row; nothing here reads a database. Dates are YYYY-MM-DD strings (IST).
 */
import { sanitizeCsvField } from "@/lib/csv";
import { holidayDatesForEmployee, type LocatedHoliday } from "@/lib/holidays";
import { resolveWeekOff, type WeekOffRuleRow } from "@/lib/week-off";
import type { ProcessFileRow } from "@/lib/pilot-reconciliation-file";

export const DAYS_TOLERANCE = 0.01;
export const DEFAULT_NET_PAY_TOLERANCE = 1;

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

export type ReconPayslip = {
  employee_id: string;
  employee_name: string;
  payable_days: number;
  loss_of_pay_days: number;
  net_pay: number;
};

export type ReconEmployee = {
  id: string;
  name: string;
  employee_code: string | null;
  email: string;
  team_id: string | null;
  location_id?: string | null;
  join_date: string;
  last_working_day: string | null;
  exit_date: string | null;
  deleted_at: string | null;
  is_archived: boolean;
};

export type ReconRun = {
  period_start: string;
  period_end: string;
  team_id: string | null;
};

/** Data the app already holds, used only to explain a difference. */
export type ReconContext = {
  /** Last date to judge unmarked days (today in IST). */
  asOf: string;
  holidays: (LocatedHoliday & { date: string })[];
  weekOffRules: WeekOffRuleRow[];
  /** Approved leave days whose code is unpaid loss of pay. */
  leaveWithoutPay: { employee_id: string; date: string }[];
  /** Days an employee marked attendance or worked (rejected and withdrawn entries excluded by the caller). */
  markedDays: { employee_id: string; date: string }[];
  overrides: { employee_id: string | null; kind: string }[];
};

/* ------------------------------------------------------------------ */
/* Comparison                                                          */
/* ------------------------------------------------------------------ */

export type ReconStatus =
  | "match"
  | "differs"
  | "missing_in_file"
  | "missing_in_app"
  | "duplicate_in_file";

export const STATUS_LABELS: Record<ReconStatus, string> = {
  match: "Match",
  differs: "Differs",
  missing_in_file: "Missing in file",
  missing_in_app: "Missing in app",
  duplicate_in_file: "Duplicate in file",
};

export type ReconRow = {
  key: string;
  status: ReconStatus;
  employeeId: string | null;
  name: string;
  employeeCode: string;
  email: string;
  filePayable: number | null;
  appPayable: number | null;
  fileLop: number | null;
  appLop: number | null;
  fileNet: number | null;
  appNet: number | null;
  /** File minus app, null when either side is missing. */
  payableDiff: number | null;
  lopDiff: number | null;
  netDiff: number | null;
  /** Which measures differ: "payable days", "LOP days", "net pay". */
  differing: string[];
  hints: string[];
  /** Why a file row has no payslip, or why a row is a duplicate. */
  detail: string;
  fileNotes: string;
  /** Record numbers in the file. */
  lines: number[];
  /** How large the gap is, for sorting. */
  sortWeight: number;
};

export type ReconSummary = Record<ReconStatus, number> & {
  total: number;
  /** Sum of absolute payable-day differences over rows that differ. */
  totalAbsDiffDays: number;
};

export type Reconciliation = {
  rows: ReconRow[];
  summary: ReconSummary;
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function exceeds(a: number, b: number, tolerance: number): boolean {
  return round4(Math.abs(a - b)) > tolerance;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function separation(e: ReconEmployee): string | null {
  return e.last_working_day ?? e.exit_date ?? null;
}

function listDates(dates: string[], max = 5): string {
  const sorted = [...dates].sort();
  const shown = sorted.slice(0, max).join(", ");
  return sorted.length > max
    ? `${shown} and ${sorted.length - max} more`
    : shown;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  if (from > to) return out;
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * Plain-words causes drawn from data the app already has. Each hint is a fact about the employee
 * that could explain the gap; none is asserted as the cause. Returns an explicit "nothing found"
 * line when no data fits.
 */
export function probableCauses(args: {
  run: ReconRun;
  employee: ReconEmployee | null;
  ctx: ReconContext;
  payableDiff: number;
  lopDiffers: boolean;
  netDiffers: boolean;
}): string[] {
  const { run, employee, ctx, payableDiff } = args;
  const payableDiffers = round4(Math.abs(payableDiff)) > DAYS_TOLERANCE;
  const hints: string[] = [];
  if (!employee) return hints;

  const sep = separation(employee);
  const from =
    employee.join_date > run.period_start
      ? employee.join_date
      : run.period_start;
  const to = sep && sep < run.period_end ? sep : run.period_end;
  if (
    employee.join_date > run.period_start &&
    employee.join_date <= run.period_end
  ) {
    hints.push(
      `Joined on ${employee.join_date}, inside the pay period (${run.period_start} to ${run.period_end}).`,
    );
  }
  if (sep && sep >= run.period_start && sep < run.period_end) {
    hints.push(`Last day was ${sep}, inside the pay period.`);
  }

  const days = datesBetween(from, to);
  const holidaySet = holidayDatesForEmployee(
    ctx.holidays,
    employee.location_id,
  );
  const holidayDays = days.filter((d) => holidaySet.has(d));
  const weekOffDays = days.filter(
    (d) => !holidaySet.has(d) && resolveWeekOff(employee, d, ctx.weekOffRules),
  );
  const absDiff = Math.abs(payableDiff);
  if (
    payableDiffers &&
    holidayDays.length > 0 &&
    absDiff <= holidayDays.length
  ) {
    hints.push(
      `${plural(holidayDays.length, "company holiday")} fall${holidayDays.length === 1 ? "s" : ""} in this person's counted days (${listDates(holidayDays)}). The app counts them as paid; check how the current process treated them.`,
    );
  }
  if (
    payableDiffers &&
    weekOffDays.length > 0 &&
    absDiff <= weekOffDays.length
  ) {
    hints.push(
      `${plural(weekOffDays.length, "week-off day")} fall${weekOffDays.length === 1 ? "s" : ""} in this person's counted days (${listDates(weekOffDays)}). The app counts them as paid; check how the current process treated them.`,
    );
  }

  if (payableDiffers || args.lopDiffers) {
    const lwp = ctx.leaveWithoutPay
      .filter(
        (l) =>
          l.employee_id === employee.id &&
          l.date >= run.period_start &&
          l.date <= run.period_end,
      )
      .map((l) => l.date);
    if (lwp.length > 0) {
      hints.push(
        `${plural(lwp.length, "approved leave-without-pay day")} in the period (${listDates(lwp)}).`,
      );
    }
    const marked = new Set(
      ctx.markedDays
        .filter((m) => m.employee_id === employee.id)
        .map((m) => m.date),
    );
    const unmarked = days.filter(
      (d) =>
        d <= ctx.asOf &&
        !holidaySet.has(d) &&
        !resolveWeekOff(employee, d, ctx.weekOffRules) &&
        !marked.has(d),
    );
    if (unmarked.length > 0) {
      hints.push(
        `${plural(unmarked.length, "working day")} with no attendance entry or work session (${listDates(unmarked)}).`,
      );
    }
  }

  if (payableDiffers || args.lopDiffers || args.netDiffers) {
    const kinds = ctx.overrides
      .filter((o) => o.employee_id === employee.id)
      .map((o) => o.kind);
    if (kinds.length > 0) {
      hints.push(
        `${plural(kinds.length, "payroll override")} recorded on this run for this person (${[...new Set(kinds)].join(", ")}).`,
      );
    }
  }

  if (!payableDiffers && !args.lopDiffers && args.netDiffers) {
    hints.unshift("Payable days and LOP days match; only net pay differs.");
  }
  if (hints.length === 0) {
    hints.push(
      "No cause found in the holiday, week-off, leave, attendance or override data. This needs a manual check.",
    );
  }
  return hints;
}

function missingInAppDetail(
  run: ReconRun,
  employee: ReconEmployee | undefined,
): string {
  if (!employee) return "No employee in the app has this code or email.";
  if (employee.deleted_at || employee.is_archived) {
    return "The employee exists but is archived.";
  }
  if (employee.join_date > run.period_end) {
    return `The employee exists but joined on ${employee.join_date}, after the period ended.`;
  }
  const sep = separation(employee);
  if (sep && sep < run.period_start) {
    return `The employee exists but left on ${sep}, before the period started.`;
  }
  if (run.team_id && employee.team_id !== run.team_id) {
    return "The employee exists, but this run covers one team and they are in another.";
  }
  return "The employee exists and was employed in the period, but this run has no payslip for them.";
}

export function compareReconciliation(args: {
  run: ReconRun;
  payslips: ReconPayslip[];
  employees: ReconEmployee[];
  fileRows: ProcessFileRow[];
  /** Net pay differences up to this many rupees count as equal. */
  netTolerance?: number;
  ctx: ReconContext;
}): Reconciliation {
  const { run, payslips, employees, fileRows, ctx } = args;
  const netTolerance = args.netTolerance ?? DEFAULT_NET_PAY_TOLERANCE;

  const byCode = new Map<string, ReconEmployee>();
  const byEmail = new Map<string, ReconEmployee>();
  const byId = new Map<string, ReconEmployee>();
  for (const e of employees) {
    byId.set(e.id, e);
    const code = e.employee_code?.trim().toLowerCase();
    // A live employee wins over an archived one that reused the same code.
    if (code && (!byCode.has(code) || (!e.deleted_at && !e.is_archived))) {
      byCode.set(code, e);
    }
    const email = e.email?.trim().toLowerCase();
    if (email && (!byEmail.has(email) || (!e.deleted_at && !e.is_archived))) {
      byEmail.set(email, e);
    }
  }
  const slipByEmployee = new Map(payslips.map((p) => [p.employee_id, p]));

  const groups = new Map<
    string,
    { emp: ReconEmployee | undefined; rows: ProcessFileRow[] }
  >();
  for (const row of fileRows) {
    const code = row.employeeCode.trim().toLowerCase();
    const email = row.email.trim().toLowerCase();
    const emp =
      (code ? byCode.get(code) : undefined) ??
      (email ? byEmail.get(email) : undefined);
    const key = emp ? `e:${emp.id}` : `u:${code || email}`;
    const g = groups.get(key) ?? { emp, rows: [] as ProcessFileRow[] };
    g.rows.push(row);
    groups.set(key, g);
  }

  const out: ReconRow[] = [];
  for (const [key, g] of groups) {
    const first = g.rows[0]!;
    const lines = g.rows.map((r) => r.line);
    const slip = g.emp ? slipByEmployee.get(g.emp.id) : undefined;
    const base = {
      key,
      employeeId: g.emp?.id ?? null,
      name: g.emp?.name ?? slip?.employee_name ?? "",
      employeeCode: g.emp?.employee_code ?? first.employeeCode,
      email: g.emp?.email ?? first.email,
      fileNotes: g.rows
        .map((r) => r.notes)
        .filter(Boolean)
        .join("; "),
      lines,
      differing: [] as string[],
      hints: [] as string[],
      payableDiff: null as number | null,
      lopDiff: null as number | null,
      netDiff: null as number | null,
    };
    const appSide = {
      appPayable: slip?.payable_days ?? null,
      appLop: slip?.loss_of_pay_days ?? null,
      appNet: slip?.net_pay ?? null,
    };

    if (g.rows.length > 1) {
      out.push({
        ...base,
        ...appSide,
        status: "duplicate_in_file",
        filePayable: null,
        fileLop: null,
        fileNet: null,
        detail: `${g.rows.length} rows in the file (records ${lines.join(", ")}). Fix the file; this person is not compared.`,
        sortWeight: 0,
      });
      continue;
    }

    if (!slip) {
      out.push({
        ...base,
        ...appSide,
        status: "missing_in_app",
        filePayable: first.payableDays,
        fileLop: first.lopDays,
        fileNet: first.netPay,
        detail: missingInAppDetail(run, g.emp),
        sortWeight: first.payableDays,
      });
      continue;
    }

    const payableDiff = round4(first.payableDays - slip.payable_days);
    const lopDiff =
      first.lopDays === null
        ? null
        : round4(first.lopDays - slip.loss_of_pay_days);
    const netDiff =
      first.netPay === null ? null : round2(first.netPay - slip.net_pay);
    const differing: string[] = [];
    if (exceeds(first.payableDays, slip.payable_days, DAYS_TOLERANCE)) {
      differing.push("payable days");
    }
    const lopDiffers =
      first.lopDays !== null &&
      exceeds(first.lopDays, slip.loss_of_pay_days, DAYS_TOLERANCE);
    if (lopDiffers) differing.push("LOP days");
    const netDiffers =
      first.netPay !== null &&
      exceeds(first.netPay, slip.net_pay, netTolerance);
    if (netDiffers) differing.push("net pay");

    const differs = differing.length > 0;
    out.push({
      ...base,
      ...appSide,
      status: differs ? "differs" : "match",
      filePayable: first.payableDays,
      fileLop: first.lopDays,
      fileNet: first.netPay,
      payableDiff,
      lopDiff,
      netDiff,
      differing,
      hints: differs
        ? probableCauses({
            run,
            employee: g.emp ?? null,
            ctx,
            payableDiff,
            lopDiffers,
            netDiffers,
          })
        : [],
      detail: "",
      sortWeight: Math.abs(payableDiff),
    });
  }

  for (const slip of payslips) {
    if (groups.has(`e:${slip.employee_id}`)) continue;
    const emp = byId.get(slip.employee_id);
    out.push({
      key: `p:${slip.employee_id}`,
      status: "missing_in_file",
      employeeId: slip.employee_id,
      name: emp?.name ?? slip.employee_name,
      employeeCode: emp?.employee_code ?? "",
      email: emp?.email ?? "",
      filePayable: null,
      appPayable: slip.payable_days,
      fileLop: null,
      appLop: slip.loss_of_pay_days,
      fileNet: null,
      appNet: slip.net_pay,
      payableDiff: null,
      lopDiff: null,
      netDiff: null,
      differing: [],
      hints: [],
      detail: "The run has a payslip for this person but the file has no row.",
      fileNotes: "",
      lines: [],
      sortWeight: slip.payable_days,
    });
  }

  const summary: ReconSummary = {
    total: out.length,
    match: 0,
    differs: 0,
    missing_in_file: 0,
    missing_in_app: 0,
    duplicate_in_file: 0,
    totalAbsDiffDays: 0,
  };
  for (const r of out) {
    summary[r.status]++;
    if (r.status === "differs" && r.payableDiff !== null) {
      summary.totalAbsDiffDays += Math.abs(r.payableDiff);
    }
  }
  summary.totalAbsDiffDays = round2(summary.totalAbsDiffDays);
  return { rows: sortReconRows(out), summary };
}

/** Largest gap first; ties by name, then by code. */
export function sortReconRows(rows: ReconRow[]): ReconRow[] {
  return [...rows].sort(
    (a, b) =>
      b.sortWeight - a.sortWeight ||
      a.name.localeCompare(b.name) ||
      a.employeeCode.localeCompare(b.employeeCode),
  );
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

const EXPORT_COLUMNS = [
  "Status",
  "Employee code",
  "Name",
  "Email",
  "File payable days",
  "App payable days",
  "Payable days difference (file minus app)",
  "File LOP days",
  "App LOP days",
  "LOP days difference (file minus app)",
  "File net pay",
  "App net pay",
  "Net pay difference (file minus app)",
  "What differs",
  "Probable cause",
  "Detail",
  "File notes",
  "File records",
] as const;

function num(n: number | null): string {
  return n === null ? "" : String(n);
}

/** CSV of the comparison. Text from people or the file goes through sanitizeCsvField; numbers do not, so negatives stay numbers. */
export function reconciliationToCsv(rows: ReconRow[]): string {
  const lines = [EXPORT_COLUMNS.map((c) => sanitizeCsvField(c)).join(",")];
  for (const r of rows) {
    lines.push(
      [
        sanitizeCsvField(STATUS_LABELS[r.status]),
        sanitizeCsvField(r.employeeCode),
        sanitizeCsvField(r.name),
        sanitizeCsvField(r.email),
        num(r.filePayable),
        num(r.appPayable),
        num(r.payableDiff),
        num(r.fileLop),
        num(r.appLop),
        num(r.lopDiff),
        num(r.fileNet),
        num(r.appNet),
        num(r.netDiff),
        sanitizeCsvField(r.differing.join("; ")),
        sanitizeCsvField(r.hints.join(" ")),
        sanitizeCsvField(r.detail),
        sanitizeCsvField(r.fileNotes),
        sanitizeCsvField(r.lines.join("; ")),
      ].join(","),
    );
  }
  return lines.join("\n");
}
