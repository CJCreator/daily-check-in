import type { Employee } from "@/lib/data";
import { isWeekOff, type WeekOffPattern } from "@/lib/payroll";
import { isArchivedStatus } from "@/lib/fnf";
import { holidaysForEmployee } from "@/lib/holidays";

interface AttendanceCodeRef {
  id: string;
  short_code: string;
  payroll_treatment?: string | null | undefined;
}

interface AttendanceEntryRef {
  employee_id: string;
  code_id: string;
  slot?: string | null | undefined;
  approval_state?: string | null | undefined;
}

export interface SalaryRuleRef {
  team_id: string | null;
  week_off_pattern?: WeekOffPattern | string | null | undefined;
  custom_week_off_days?: number[] | null | undefined;
}

interface HolidayRef {
  date: string;
  /** Null or absent: a holiday for every location. */
  location_id?: string | null | undefined;
}

export function isLeaveTreatmentCode(
  code: AttendanceCodeRef | undefined,
): boolean {
  if (!code) return false;
  if (code.payroll_treatment) {
    return code.payroll_treatment === "leave_deduction";
  }
  const sc = code.short_code?.toUpperCase() ?? "";
  return (
    sc === "CL" ||
    sc === "CCL" ||
    sc === "HCL" ||
    sc === "SL" ||
    sc === "PL" ||
    sc === "EL" ||
    sc === "ML"
  );
}

interface FilterTodayRosterOptions {
  employees: Employee[];
  today: string;
  entries: AttendanceEntryRef[];
  codes: AttendanceCodeRef[];
  salaryRules?: SalaryRuleRef[] | undefined;
  holidays?: HolidayRef[] | undefined;
  teamIds?: string[] | null | undefined;
}

export interface TodayPersonStatus {
  employee: Employee;
  kind: "marked" | "unmarked" | "week_off" | "holiday";
  /** The first row for the day (the first half when there are two). */
  entry?: AttendanceEntryRef | undefined;
  code?: AttendanceCodeRef | undefined;
  /** Every code marked for the day, first half before second half. */
  codes?: AttendanceCodeRef[] | undefined;
  /** True only when every row of the day is approved; one applied half makes it false. */
  allApproved?: boolean | undefined;
  isOnLeave: boolean;
}

interface TodayRosterSummary {
  people: Employee[];
  statuses: TodayPersonStatus[];
  marked: Employee[];
  unmarked: Employee[];
  onLeave: Employee[];
  onWeekOffOrHoliday: Employee[];
}

/** Orders one person's rows: a full day or the first half, then the second half. */
function sortHalvesFirst(rows: AttendanceEntryRef[]): AttendanceEntryRef[] {
  const rank = (r: AttendanceEntryRef) => (r.slot === "second_half" ? 1 : 0);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

export function filterTodayRoster({
  employees,
  today,
  entries,
  codes,
  salaryRules = [],
  holidays = [],
  teamIds,
}: FilterTodayRosterOptions): TodayRosterSummary {
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const entriesByEmployee = new Map<string, AttendanceEntryRef[]>();
  for (const e of entries) {
    const list = entriesByEmployee.get(e.employee_id) ?? [];
    list.push(e);
    entriesByEmployee.set(e.employee_id, list);
  }
  // WP 6.8: holidays that fall today, resolved per employee location below.
  const todaysHolidays = holidays.filter((h) => h.date === today);

  // 1. Filter employees active on `today` (exclude future joiners & past leavers)
  const activeEmployees = employees.filter((e) => {
    if (!e.active || isArchivedStatus(e.offboarding_status)) {
      return false;
    }
    // Future joiner
    if (e.join_date && e.join_date > today) {
      return false;
    }
    // Past exit date or last working day
    if (e.exit_date && e.exit_date < today) {
      return false;
    }
    if (e.last_working_day && e.last_working_day < today) {
      return false;
    }
    // Team scoping
    if (teamIds && teamIds.length > 0) {
      if (!e.team_id || !teamIds.includes(e.team_id)) {
        return false;
      }
    }
    return true;
  });

  const statuses: TodayPersonStatus[] = [];
  const marked: Employee[] = [];
  const unmarked: Employee[] = [];
  const onLeave: Employee[] = [];
  const onWeekOffOrHoliday: Employee[] = [];

  for (const emp of activeEmployees) {
    const rows = sortHalvesFirst(entriesByEmployee.get(emp.id) ?? []);
    const entry = rows[0];

    if (entry) {
      const code = codeById.get(entry.code_id);
      const isOnLeave = rows.some(
        (r) =>
          r.approval_state === "approved" &&
          isLeaveTreatmentCode(codeById.get(r.code_id)),
      );

      marked.push(emp);
      if (isOnLeave) {
        onLeave.push(emp);
      }

      statuses.push({
        employee: emp,
        kind: "marked",
        entry,
        code,
        codes: rows
          .map((r) => codeById.get(r.code_id))
          .filter((c): c is AttendanceCodeRef => c !== undefined),
        allApproved: rows.every((r) => r.approval_state === "approved"),
        isOnLeave,
      });
      continue;
    }

    // No attendance entry present: check if scheduled week-off or holiday
    const empRule =
      salaryRules.find((r) => r.team_id === emp.team_id) ??
      salaryRules.find((r) => !r.team_id);
    const pattern = (empRule?.week_off_pattern ?? "five_day") as WeekOffPattern;
    const customDays = empRule?.custom_week_off_days ?? [0, 6];
    const isEmpWeekOff = isWeekOff(today, pattern, customDays);

    if (holidaysForEmployee(todaysHolidays, emp.location_id).length > 0) {
      onWeekOffOrHoliday.push(emp);
      statuses.push({
        employee: emp,
        kind: "holiday",
        isOnLeave: false,
      });
    } else if (isEmpWeekOff) {
      onWeekOffOrHoliday.push(emp);
      statuses.push({
        employee: emp,
        kind: "week_off",
        isOnLeave: false,
      });
    } else {
      unmarked.push(emp);
      statuses.push({
        employee: emp,
        kind: "unmarked",
        isOnLeave: false,
      });
    }
  }

  return {
    people: activeEmployees,
    statuses,
    marked,
    unmarked,
    onLeave,
    onWeekOffOrHoliday,
  };
}
