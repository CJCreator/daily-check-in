/**
 * WP 6.1 HR reports. Pure calculations: every input is a plain row, nothing here reads a database.
 * Dates are YYYY-MM-DD strings (IST calendar dates); `month` is a YYYY-MM key.
 */
import { sanitizeCsvField } from "@/lib/csv";
import { holidayDatesForEmployee } from "@/lib/holidays";
import { resolveWeekOff, type WeekOffRuleRow } from "@/lib/week-off";

export type HrEmployeeRow = {
  id: string;
  name: string;
  employee_code: string | null;
  team_id: string | null;
  /** Office the person works from; selects their holiday calendar. */
  location_id?: string | null;
  /** Employment type: full_time, part_time, contractor, intern, hourly. */
  classification: string;
  /** Offboarding status: active, notice_period, clearance_pending, ... */
  offboarding_status: string;
  join_date: string;
  last_working_day: string | null;
  exit_date: string | null;
};

export type HrTeamRow = { id: string; name: string };

export type HrLeaveCodeRow = {
  id: string;
  short_code: string;
  label: string;
  day_weight: number | null;
};

export type HrLeaveRequestRow = {
  employee_id: string;
  code_id: string;
  date: string;
  status: string;
};

export type HrLeaveBalanceRow = {
  employee_id: string;
  code_id: string;
  year: number;
  accrued_days: number;
  carried_forward_days: number;
  used_days: number;
};

export type HrAttendanceEntryRow = {
  employee_id: string;
  date: string;
  short_code: string;
  payroll_treatment: string | null;
  approval_state: string;
};

export type HrWorkSessionRow = {
  employee_id: string;
  date: string;
  check_in_at: string;
  check_out_at: string | null;
};

export type HrHolidayRow = {
  date: string;
  is_optional: boolean;
  /** Null: a holiday for every location. */
  location_id?: string | null;
};

/** A printable table. The same shape feeds the screen and the CSV export. */
export type ReportTable = {
  columns: string[];
  rows: (string | number)[][];
};

const NO_TEAM = "No team";

// ---------- date helpers ----------

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${y}-${pad(m)}-01`, end: `${y}-${pad(m)}-${pad(last)}` };
}

export function shiftMonthKey(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function datesInMonth(month: string): string[] {
  const { end } = monthBounds(month);
  const days = Number(end.slice(8));
  return Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`);
}

/** The day a person stops being on the books: last working day, else exit date. */
export function separationDate(e: HrEmployeeRow): string | null {
  return e.last_working_day ?? e.exit_date ?? null;
}

/** On the books at the end of `date` (joined on or before it, not yet separated). */
function onBooksAtEnd(e: HrEmployeeRow, date: string): boolean {
  const sep = separationDate(e);
  return e.join_date <= date && (sep === null || sep > date);
}

function teamName(teamId: string | null, teams: HrTeamRow[]): string {
  if (!teamId) return NO_TEAM;
  return teams.find((t) => t.id === teamId)?.name ?? NO_TEAM;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------- 1. headcount ----------

export type HeadcountReport = {
  month: string;
  total: number;
  byTeam: { team: string; count: number }[];
  byStatus: { status: string; count: number }[];
  byType: { type: string; count: number }[];
};

function tally(keys: string[]): { key: string; count: number }[] {
  const map = new Map<string, number>();
  for (const k of keys) map.set(k, (map.get(k) ?? 0) + 1);
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** Headcount at the end of the month. People on notice still count until their last day. */
export function headcountReport(
  month: string,
  employees: HrEmployeeRow[],
  teams: HrTeamRow[],
): HeadcountReport {
  const { end } = monthBounds(month);
  const live = employees.filter((e) => onBooksAtEnd(e, end));
  return {
    month,
    total: live.length,
    byTeam: tally(live.map((e) => teamName(e.team_id, teams))).map((t) => ({
      team: t.key,
      count: t.count,
    })),
    byStatus: tally(live.map((e) => e.offboarding_status)).map((t) => ({
      status: t.key,
      count: t.count,
    })),
    byType: tally(live.map((e) => e.classification)).map((t) => ({
      type: t.key,
      count: t.count,
    })),
  };
}

export function headcountTable(r: HeadcountReport): ReportTable {
  const rows: (string | number)[][] = [];
  for (const t of r.byTeam) rows.push(["Team", t.team, t.count]);
  for (const t of r.byStatus) rows.push(["Status", t.status, t.count]);
  for (const t of r.byType) rows.push(["Employment type", t.type, t.count]);
  rows.push(["Total", "All employees", r.total]);
  return { columns: ["Group", "Value", "Headcount"], rows };
}

// ---------- 2. joiners and leavers ----------

export type MovementRow = {
  employeeId: string;
  name: string;
  employeeCode: string;
  team: string;
  kind: "Joiner" | "Leaver";
  date: string;
};

/** Joiners (join_date in month) and leavers (separation date in month), joiners first. */
export function movementReport(
  month: string,
  employees: HrEmployeeRow[],
  teams: HrTeamRow[],
): MovementRow[] {
  const { start, end } = monthBounds(month);
  const inMonth = (d: string | null) => d !== null && d >= start && d <= end;
  const out: MovementRow[] = [];
  for (const e of employees) {
    const base = {
      employeeId: e.id,
      name: e.name,
      employeeCode: e.employee_code ?? "",
      team: teamName(e.team_id, teams),
    };
    if (inMonth(e.join_date)) {
      out.push({ ...base, kind: "Joiner", date: e.join_date });
    }
    const sep = separationDate(e);
    if (inMonth(sep)) {
      out.push({ ...base, kind: "Leaver", date: sep as string });
    }
  }
  return out.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === "Joiner" ? -1 : 1) ||
      a.date.localeCompare(b.date) ||
      a.name.localeCompare(b.name),
  );
}

export function movementTable(rows: MovementRow[]): ReportTable {
  return {
    columns: ["Movement", "Employee", "Code", "Team", "Date"],
    rows: rows.map((r) => [r.kind, r.name, r.employeeCode, r.team, r.date]),
  };
}

// ---------- 3. attrition ----------

export type AttritionReport = {
  month: string;
  headcountStart: number;
  headcountEnd: number;
  averageHeadcount: number;
  leavers: number;
  /** Percent, one decimal. Null when there is no headcount to divide by. */
  monthRatePct: number | null;
  trailingLeavers: number;
  trailingAverageHeadcount: number;
  trailingRatePct: number | null;
};

function headcountAtStart(employees: HrEmployeeRow[], start: string): number {
  // On the books the day before `start`.
  return employees.filter((e) => {
    const sep = separationDate(e);
    return e.join_date < start && (sep === null || sep >= start);
  }).length;
}

/**
 * Attrition = leavers / average headcount. The month figure uses the average of start-of-month and
 * end-of-month headcount. The trailing figure covers the 12 months ending with `month` and divides
 * the 12 leavers by the average of the 12 month-end headcounts.
 */
export function attritionReport(
  month: string,
  employees: HrEmployeeRow[],
): AttritionReport {
  const { start, end } = monthBounds(month);
  const headcountStart = headcountAtStart(employees, start);
  const headcountEnd = employees.filter((e) => onBooksAtEnd(e, end)).length;
  const averageHeadcount = (headcountStart + headcountEnd) / 2;
  const leavers = employees.filter((e) => {
    const sep = separationDate(e);
    return sep !== null && sep >= start && sep <= end;
  }).length;

  const windowStart = monthBounds(shiftMonthKey(month, -11)).start;
  const trailingLeavers = employees.filter((e) => {
    const sep = separationDate(e);
    return sep !== null && sep >= windowStart && sep <= end;
  }).length;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const monthEnd = monthBounds(shiftMonthKey(month, -i)).end;
    sum += employees.filter((e) => onBooksAtEnd(e, monthEnd)).length;
  }
  const trailingAverageHeadcount = sum / 12;

  return {
    month,
    headcountStart,
    headcountEnd,
    averageHeadcount,
    leavers,
    monthRatePct:
      averageHeadcount > 0 ? round1((leavers / averageHeadcount) * 100) : null,
    trailingLeavers,
    trailingAverageHeadcount: round2(trailingAverageHeadcount),
    trailingRatePct:
      trailingAverageHeadcount > 0
        ? round1((trailingLeavers / trailingAverageHeadcount) * 100)
        : null,
  };
}

function pct(n: number | null): string {
  return n === null ? "n/a" : `${n.toFixed(1)}%`;
}

export function attritionTable(r: AttritionReport): ReportTable {
  return {
    columns: [
      "Period",
      "Opening",
      "Closing",
      "Average",
      "Leavers",
      "Attrition",
    ],
    rows: [
      [
        "This month",
        r.headcountStart,
        r.headcountEnd,
        r.averageHeadcount,
        r.leavers,
        pct(r.monthRatePct),
      ],
      [
        "Trailing 12 months",
        "",
        "",
        r.trailingAverageHeadcount,
        r.trailingLeavers,
        pct(r.trailingRatePct),
      ],
    ],
  };
}

// ---------- 4. leave utilization ----------

export type LeaveUtilizationRow = {
  team: string;
  code: string;
  label: string;
  takenInMonth: number;
  /** accrued + carried forward - used, for the month's year, summed over the team. */
  balanceRemaining: number;
};

/**
 * Days taken in the month (approved requests, weighted by the code's day weight) next to the
 * remaining balance per leave code per team. Only people on the books during the month count.
 */
export function leaveUtilization(
  month: string,
  employees: HrEmployeeRow[],
  teams: HrTeamRow[],
  codes: HrLeaveCodeRow[],
  requests: HrLeaveRequestRow[],
  balances: HrLeaveBalanceRow[],
): LeaveUtilizationRow[] {
  const { start, end } = monthBounds(month);
  const year = Number(month.slice(0, 4));
  const teamOf = new Map<string, string>();
  for (const e of employees) {
    const sep = separationDate(e);
    if (e.join_date <= end && (sep === null || sep >= start)) {
      teamOf.set(e.id, teamName(e.team_id, teams));
    }
  }
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const cells = new Map<string, LeaveUtilizationRow>();
  const cell = (team: string, codeId: string): LeaveUtilizationRow | null => {
    const code = codeById.get(codeId);
    if (!code) return null;
    const key = `${team}\u0000${codeId}`;
    let row = cells.get(key);
    if (!row) {
      row = {
        team,
        code: code.short_code,
        label: code.label,
        takenInMonth: 0,
        balanceRemaining: 0,
      };
      cells.set(key, row);
    }
    return row;
  };

  for (const r of requests) {
    if (r.status !== "approved" || r.date < start || r.date > end) continue;
    const team = teamOf.get(r.employee_id);
    if (team === undefined) continue;
    const row = cell(team, r.code_id);
    if (row) row.takenInMonth += codeById.get(r.code_id)?.day_weight ?? 1;
  }
  for (const b of balances) {
    if (b.year !== year) continue;
    const team = teamOf.get(b.employee_id);
    if (team === undefined) continue;
    const row = cell(team, b.code_id);
    if (row) {
      row.balanceRemaining +=
        Number(b.accrued_days) +
        Number(b.carried_forward_days) -
        Number(b.used_days);
    }
  }
  return [...cells.values()]
    .map((r) => ({
      ...r,
      takenInMonth: round2(r.takenInMonth),
      balanceRemaining: round2(r.balanceRemaining),
    }))
    .sort(
      (a, b) => a.team.localeCompare(b.team) || a.code.localeCompare(b.code),
    );
}

export function leaveUtilizationTable(
  rows: LeaveUtilizationRow[],
): ReportTable {
  return {
    columns: ["Team", "Leave code", "Leave type", "Days taken", "Balance left"],
    rows: rows.map((r) => [
      r.team,
      r.code,
      r.label,
      r.takenInMonth,
      r.balanceRemaining,
    ]),
  };
}

// ---------- 5. attendance exceptions ----------

export type AttendanceExceptionRow = {
  employeeId: string;
  name: string;
  employeeCode: string;
  team: string;
  workingDays: number;
  unmarkedDays: number;
  lateDays: number;
  absentDays: number;
  missingCheckOuts: number;
};

const LATE_CODE = "LA";
const ABSENT_CODES = new Set(["A", "ABS", "LOP"]);

function isAbsent(e: HrAttendanceEntryRow): boolean {
  return (
    e.payroll_treatment === "unpaid_loss_of_pay" ||
    ABSENT_CODES.has(e.short_code)
  );
}

/**
 * Per person: working days (not a week-off for that person's team, not a company holiday, inside
 * the person's employment dates, and not after `asOf`), how many of them have neither an attendance
 * entry nor a work session (unmarked), late and absent entries, and sessions with no check-out on
 * a day before `asOf`. Only people with at least one exception are returned.
 */
export function attendanceExceptions(args: {
  month: string;
  /** Last date to judge (today in IST). Days after it are not yet due. */
  asOf: string;
  employees: HrEmployeeRow[];
  teams: HrTeamRow[];
  entries: HrAttendanceEntryRow[];
  sessions: HrWorkSessionRow[];
  holidays: HrHolidayRow[];
  weekOffRules: WeekOffRuleRow[];
}): AttendanceExceptionRow[] {
  const { month, asOf, employees, teams, entries, sessions, holidays } = args;
  const { start, end } = monthBounds(month);
  const days = datesInMonth(month);

  const entriesBy = new Map<string, HrAttendanceEntryRow[]>();
  for (const e of entries) {
    if (e.approval_state === "rejected" || e.approval_state === "withdrawn") {
      continue;
    }
    if (e.date < start || e.date > end) continue;
    const list = entriesBy.get(e.employee_id) ?? [];
    list.push(e);
    entriesBy.set(e.employee_id, list);
  }
  const sessionsBy = new Map<string, HrWorkSessionRow[]>();
  for (const s of sessions) {
    if (s.date < start || s.date > end) continue;
    const list = sessionsBy.get(s.employee_id) ?? [];
    list.push(s);
    sessionsBy.set(s.employee_id, list);
  }

  const out: AttendanceExceptionRow[] = [];
  for (const emp of employees) {
    const sep = separationDate(emp);
    const myEntries = entriesBy.get(emp.id) ?? [];
    const mySessions = sessionsBy.get(emp.id) ?? [];
    const marked = new Set<string>([
      ...myEntries.map((e) => e.date),
      ...mySessions.map((s) => s.date),
    ]);
    // The person's own calendar: all-location holidays plus their location's.
    const holidaySet = holidayDatesForEmployee(holidays, emp.location_id);
    let workingDays = 0;
    let unmarkedDays = 0;
    for (const day of days) {
      if (day > asOf || day < emp.join_date) continue;
      if (sep !== null && day > sep) continue;
      if (holidaySet.has(day)) continue;
      if (resolveWeekOff(emp, day, args.weekOffRules)) continue;
      workingDays++;
      if (!marked.has(day)) unmarkedDays++;
    }
    const lateDays = myEntries.filter((e) => e.short_code === LATE_CODE).length;
    const absentDays = myEntries.filter(isAbsent).length;
    const missingCheckOuts = mySessions.filter(
      (s) => s.check_out_at === null && s.date < asOf,
    ).length;
    if (unmarkedDays + lateDays + absentDays + missingCheckOuts === 0) continue;
    out.push({
      employeeId: emp.id,
      name: emp.name,
      employeeCode: emp.employee_code ?? "",
      team: teamName(emp.team_id, teams),
      workingDays,
      unmarkedDays,
      lateDays,
      absentDays,
      missingCheckOuts,
    });
  }
  return out.sort(
    (a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name),
  );
}

export function attendanceExceptionsTable(
  rows: AttendanceExceptionRow[],
): ReportTable {
  return {
    columns: [
      "Employee",
      "Code",
      "Team",
      "Working days",
      "Unmarked days",
      "Late",
      "Absent",
      "Missing check-outs",
    ],
    rows: rows.map((r) => [
      r.name,
      r.employeeCode,
      r.team,
      r.workingDays,
      r.unmarkedDays,
      r.lateDays,
      r.absentDays,
      r.missingCheckOuts,
    ]),
  };
}

// ---------- CSV ----------

export function tableToCsv(table: ReportTable): string {
  const lines = [table.columns.map(sanitizeCsvField).join(",")];
  for (const row of table.rows) {
    lines.push(row.map((c) => sanitizeCsvField(c)).join(","));
  }
  return lines.join("\n");
}

export const HR_REPORT_IDS = [
  "headcount",
  "movement",
  "attrition",
  "leave",
  "attendance",
] as const;
export type HrReportId = (typeof HR_REPORT_IDS)[number];

export const HR_REPORT_LABELS: Record<HrReportId, string> = {
  headcount: "Headcount",
  movement: "Joiners and leavers",
  attrition: "Attrition",
  leave: "Leave utilization",
  attendance: "Attendance exceptions",
};

export type HrReportsBundle = {
  month: string;
  headcount: HeadcountReport;
  movement: MovementRow[];
  attrition: AttritionReport;
  leave: LeaveUtilizationRow[];
  attendance: AttendanceExceptionRow[];
};

export function bundleTable(b: HrReportsBundle, id: HrReportId): ReportTable {
  switch (id) {
    case "headcount":
      return headcountTable(b.headcount);
    case "movement":
      return movementTable(b.movement);
    case "attrition":
      return attritionTable(b.attrition);
    case "leave":
      return leaveUtilizationTable(b.leave);
    case "attendance":
      return attendanceExceptionsTable(b.attendance);
  }
}
