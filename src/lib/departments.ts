import type { Employee, Team } from "@/lib/data";
import { isWeekOff, type WeekOffPattern } from "@/lib/payroll";
import { isArchivedStatus } from "@/lib/fnf";
import { holidaysForEmployee } from "@/lib/holidays";
import {
  deriveWorkSession,
  totalBreakMinutes,
  type ShiftSettings,
  type WorkBreak,
  type WorkSession,
} from "@/lib/worktime";
import type { SalaryRuleRef } from "@/lib/today-roster";

/**
 * Standard enterprise department identifiers and metadata.
 */
export const DEPARTMENT_METADATA: Record<
  string,
  { label: string; badgeColor: string; description: string }
> = {
  Engineering: {
    label: "Engineering",
    badgeColor:
      "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30",
    description: "Frontend, Backend Infrastructure, DevOps & QA platforms",
  },
  "Product & Design": {
    label: "Product & Design",
    badgeColor:
      "bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-500/30",
    description: "Product Strategy, User Experience, Interface Design",
  },
  "Human Resources": {
    label: "Human Resources",
    badgeColor:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    description: "People Operations, Talent Acquisition, Labor Compliance",
  },
  "Executive & Leadership": {
    label: "Executive & Leadership",
    badgeColor:
      "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30",
    description: "Executive Management, Strategy & Department Oversight",
  },
  "Operations & Administration": {
    label: "Operations & Administration",
    badgeColor:
      "bg-slate-500/10 text-slate-700 dark:text-slate-400 border-slate-500/30",
    description: "Finance, Legal, Facility & Corporate IT",
  },
  General: {
    label: "General",
    badgeColor: "bg-muted text-muted-foreground border-border",
    description: "General Cross-functional Personnel",
  },
  Unassigned: {
    label: "Unassigned",
    badgeColor: "bg-muted text-muted-foreground border-border",
    description: "Unassigned Department",
  },
};

/**
 * Return the department for an employee and their assigned team.
 * Uses the explicit department column on team or employee, defaulting to "Unassigned".
 * No substring heuristics or demo names (F48).
 */
export function getDepartmentForEmployee(
  employee: Employee | null | undefined,
  team: Team | null | undefined,
): string {
  if (
    team?.department &&
    typeof team.department === "string" &&
    team.department.trim()
  ) {
    return team.department.trim();
  }
  const employeeDepartment = (
    employee as { department?: unknown } | null | undefined
  )?.department;
  if (typeof employeeDepartment === "string" && employeeDepartment.trim()) {
    return employeeDepartment.trim();
  }
  return "Unassigned";
}

export type LiveAttendanceStatus =
  | "working"
  | "on_break"
  | "on_lunch"
  | "checked_out"
  | "not_checked_in"
  | "on_leave"
  | "week_off"
  | "holiday";

export interface EmployeeDayRecord {
  employee: Employee;
  team: Team | null;
  department: string;
  session: WorkSession | null;
  allBreaks: WorkBreak[];
  regularBreaks: WorkBreak[];
  lunchBreaks: WorkBreak[];
  breakMinutes: number;
  lunchMinutes: number;
  totalBreakMinutes: number;
  workedMinutes: number;
  grossMinutes: number;
  liveStatus: LiveAttendanceStatus;
  ongoingBreak: WorkBreak | null;
  shiftStart: string;
  shiftEnd: string;
}

export interface TeamRollup {
  teamId: string | null;
  teamName: string;
  leadEmployee: Employee | null;
  department: string;
  employees: EmployeeDayRecord[];
  totalEmployees: number;
  checkedInCount: number;
  workingCount: number;
  onBreakCount: number;
  onLunchCount: number;
  checkedOutCount: number;
  notCheckedInCount: number;
  onLeaveCount: number;
  weekOffCount: number;
  holidayCount: number;
  totalWorkedMinutes: number;
  totalBreakMinutes: number;
  totalLunchMinutes: number;
}

export interface DepartmentRollup {
  department: string;
  teams: TeamRollup[];
  totalEmployees: number;
  checkedInCount: number;
  workingCount: number;
  onBreakCount: number;
  onLunchCount: number;
  checkedOutCount: number;
  notCheckedInCount: number;
  onLeaveCount: number;
  weekOffCount: number;
  holidayCount: number;
  totalWorkedMinutes: number;
  totalBreakMinutes: number;
  totalLunchMinutes: number;
}

export interface OrgDailyDashboard {
  date: string;
  departments: DepartmentRollup[];
  allEmployees: EmployeeDayRecord[];
  totalEmployees: number;
  checkedInCount: number;
  workingCount: number;
  onBreakCount: number;
  onLunchCount: number;
  checkedOutCount: number;
  notCheckedInCount: number;
  onLeaveCount: number;
  weekOffCount: number;
  holidayCount: number;
  totalWorkedMinutes: number;
  totalBreakMinutes: number;
  totalLunchMinutes: number;
}

export interface BuildDailyHoursDashboardParams {
  date: string;
  employees: Employee[];
  teams: Team[];
  sessions: WorkSession[];
  breaks: WorkBreak[];
  settings: ShiftSettings;
  leaveRequests?:
    | {
        employee_id: string;
        date?: string | undefined;
        status: string;
        start_date?: string | undefined;
        end_date?: string | undefined;
      }[]
    | undefined;
  companyHolidays?:
    { date: string; location_id?: string | null | undefined }[] | undefined;
  salaryRules?: SalaryRuleRef[] | undefined;
  now?: Date | undefined;
}

/**
 * Build a structured, grouped hierarchy of employees by Department and Team for a specific day,
 * including break and lunch itemization, active live states, and rollups.
 * F48: excludes not-yet-joined and exited employees, and classifies approved leave,
 * week-offs, and company holidays so they do not falsely inflate "not checked in".
 */
export function buildDailyHoursDashboard({
  date,
  employees,
  teams,
  sessions,
  breaks,
  settings,
  leaveRequests = [],
  companyHolidays = [],
  salaryRules = [],
  now = new Date(),
}: BuildDailyHoursDashboardParams): OrgDailyDashboard {
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const sessionByEmployee = new Map(sessions.map((s) => [s.employee_id, s]));

  const breaksBySession = new Map<string, WorkBreak[]>();
  for (const b of breaks) {
    breaksBySession.set(b.session_id, [
      ...(breaksBySession.get(b.session_id) ?? []),
      b,
    ]);
  }

  // F48: filter to employees active on this specific date
  const activeEmployees = employees
    .filter((e) => {
      if (!e.active || isArchivedStatus(e.offboarding_status)) {
        return false;
      }
      if (e.join_date && e.join_date > date) {
        return false;
      }
      if (e.exit_date && e.exit_date < date) {
        return false;
      }
      if (e.last_working_day && e.last_working_day < date) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Approved leave set on `date`
  const approvedLeaveEmployees = new Set(
    (leaveRequests ?? [])
      .filter((r) => {
        if (r.status !== "approved") return false;
        if (r.date) return r.date === date;
        if (r.start_date && r.end_date) {
          return date >= r.start_date && date <= r.end_date;
        }
        return false;
      })
      .map((r) => r.employee_id),
  );

  // WP 6.8: holidays that fall on `date`, resolved per employee location below.
  const todaysHolidays = (companyHolidays ?? []).filter((h) => h.date === date);

  const records: EmployeeDayRecord[] = activeEmployees.map((emp) => {
    const team = emp.team_id ? (teamById.get(emp.team_id) ?? null) : null;
    const department = getDepartmentForEmployee(emp, team);
    const session = sessionByEmployee.get(emp.id) ?? null;
    const sessionBreaks = session
      ? (breaksBySession.get(session.id) ?? [])
      : [];

    const regularBreaks = sessionBreaks.filter((b) => b.kind === "break");
    const lunchBreaks = sessionBreaks.filter((b) => b.kind === "lunch");

    const endRef = session?.check_out_at ?? now.toISOString();

    const breakMinutes = totalBreakMinutes(regularBreaks, endRef);
    const lunchMinutes = totalBreakMinutes(lunchBreaks, endRef);
    const combinedBreakMinutes = breakMinutes + lunchMinutes;

    const derived = session
      ? deriveWorkSession(
          session,
          sessionBreaks,
          settings.max_daily_hours,
          endRef,
        )
      : null;
    const workedMinutes = derived?.netMinutes ?? 0;
    const gross = derived?.grossMinutes ?? 0;

    // Determine live status
    const ongoingBreak = sessionBreaks.find((b) => !b.ended_at) ?? null;
    let liveStatus: LiveAttendanceStatus = "not_checked_in";

    if (session) {
      if (session.check_out_at) {
        liveStatus = "checked_out";
      } else if (ongoingBreak) {
        liveStatus = ongoingBreak.kind === "lunch" ? "on_lunch" : "on_break";
      } else {
        liveStatus = "working";
      }
    } else {
      if (approvedLeaveEmployees.has(emp.id)) {
        liveStatus = "on_leave";
      } else if (
        holidaysForEmployee(todaysHolidays, emp.location_id).length > 0
      ) {
        liveStatus = "holiday";
      } else {
        const empRule =
          salaryRules?.find((r) => r.team_id === emp.team_id) ??
          salaryRules?.find((r) => !r.team_id);
        if (
          empRule &&
          isWeekOff(
            date,
            // The stored pattern is free text; isWeekOff falls back to weekends for unknown values.
            (empRule.week_off_pattern ?? undefined) as
              WeekOffPattern | undefined,
            empRule.custom_week_off_days as number[] | undefined,
          )
        ) {
          liveStatus = "week_off";
        } else {
          liveStatus = "not_checked_in";
        }
      }
    }

    const shiftStart = emp.shift_start_time || settings.start_time;
    const shiftEnd = emp.shift_end_time || settings.end_time;

    return {
      employee: emp,
      team,
      department,
      session,
      allBreaks: sessionBreaks,
      regularBreaks,
      lunchBreaks,
      breakMinutes,
      lunchMinutes,
      totalBreakMinutes: combinedBreakMinutes,
      workedMinutes,
      grossMinutes: gross,
      liveStatus,
      ongoingBreak,
      shiftStart,
      shiftEnd,
    };
  });

  // Group by Department -> Team
  const deptMap = new Map<string, Map<string, EmployeeDayRecord[]>>();

  for (const record of records) {
    if (!deptMap.has(record.department)) {
      deptMap.set(record.department, new Map());
    }
    const teamKey = record.team?.id ?? "unassigned";
    const deptTeams = deptMap.get(record.department)!;
    if (!deptTeams.has(teamKey)) {
      deptTeams.set(teamKey, []);
    }
    deptTeams.get(teamKey)!.push(record);
  }

  // Desired ordering for top-level departments
  const departmentOrder = [
    "Engineering",
    "Product & Design",
    "Human Resources",
    "Executive & Leadership",
    "Operations & Administration",
    "General",
    "Unassigned",
  ];

  const sortedDepartments = Array.from(deptMap.keys()).sort((a, b) => {
    const idxA = departmentOrder.indexOf(a);
    const idxB = departmentOrder.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  const departmentRollups: DepartmentRollup[] = sortedDepartments.map(
    (deptName) => {
      const teamsInDept = deptMap.get(deptName)!;
      const teamRollups: TeamRollup[] = Array.from(teamsInDept.entries())
        .map(([teamKey, teamRecords]) => {
          const team =
            teamKey === "unassigned" ? null : (teamById.get(teamKey) ?? null);
          const leadEmp = team?.lead_employee_id
            ? (employeeById.get(team.lead_employee_id) ?? null)
            : null;

          const teamWorked = teamRecords.reduce(
            (sum, r) => sum + r.workedMinutes,
            0,
          );
          const teamBreaks = teamRecords.reduce(
            (sum, r) => sum + r.breakMinutes,
            0,
          );
          const teamLunch = teamRecords.reduce(
            (sum, r) => sum + r.lunchMinutes,
            0,
          );
          const checkedIn = teamRecords.filter(
            (r) => r.session !== null,
          ).length;
          const working = teamRecords.filter(
            (r) => r.liveStatus === "working",
          ).length;
          const onBreak = teamRecords.filter(
            (r) => r.liveStatus === "on_break",
          ).length;
          const onLunch = teamRecords.filter(
            (r) => r.liveStatus === "on_lunch",
          ).length;
          const checkedOut = teamRecords.filter(
            (r) => r.liveStatus === "checked_out",
          ).length;
          const notCheckedIn = teamRecords.filter(
            (r) => r.liveStatus === "not_checked_in",
          ).length;
          const onLeave = teamRecords.filter(
            (r) => r.liveStatus === "on_leave",
          ).length;
          const weekOff = teamRecords.filter(
            (r) => r.liveStatus === "week_off",
          ).length;
          const holiday = teamRecords.filter(
            (r) => r.liveStatus === "holiday",
          ).length;

          return {
            teamId: team?.id ?? null,
            teamName: team?.name ?? "Direct / Unassigned",
            leadEmployee: leadEmp,
            department: deptName,
            employees: teamRecords,
            totalEmployees: teamRecords.length,
            checkedInCount: checkedIn,
            workingCount: working,
            onBreakCount: onBreak,
            onLunchCount: onLunch,
            checkedOutCount: checkedOut,
            notCheckedInCount: notCheckedIn,
            onLeaveCount: onLeave,
            weekOffCount: weekOff,
            holidayCount: holiday,
            totalWorkedMinutes: teamWorked,
            totalBreakMinutes: teamBreaks,
            totalLunchMinutes: teamLunch,
          };
        })
        .sort((a, b) => a.teamName.localeCompare(b.teamName));

      const deptWorked = teamRollups.reduce(
        (sum, t) => sum + t.totalWorkedMinutes,
        0,
      );
      const deptBreaks = teamRollups.reduce(
        (sum, t) => sum + t.totalBreakMinutes,
        0,
      );
      const deptLunch = teamRollups.reduce(
        (sum, t) => sum + t.totalLunchMinutes,
        0,
      );
      const deptEmployees = teamRollups.reduce(
        (sum, t) => sum + t.totalEmployees,
        0,
      );
      const deptCheckedIn = teamRollups.reduce(
        (sum, t) => sum + t.checkedInCount,
        0,
      );
      const deptWorking = teamRollups.reduce(
        (sum, t) => sum + t.workingCount,
        0,
      );
      const deptOnBreak = teamRollups.reduce(
        (sum, t) => sum + t.onBreakCount,
        0,
      );
      const deptOnLunch = teamRollups.reduce(
        (sum, t) => sum + t.onLunchCount,
        0,
      );
      const deptCheckedOut = teamRollups.reduce(
        (sum, t) => sum + t.checkedOutCount,
        0,
      );
      const deptNotCheckedIn = teamRollups.reduce(
        (sum, t) => sum + t.notCheckedInCount,
        0,
      );
      const deptOnLeave = teamRollups.reduce(
        (sum, t) => sum + t.onLeaveCount,
        0,
      );
      const deptWeekOff = teamRollups.reduce(
        (sum, t) => sum + t.weekOffCount,
        0,
      );
      const deptHoliday = teamRollups.reduce(
        (sum, t) => sum + t.holidayCount,
        0,
      );

      return {
        department: deptName,
        teams: teamRollups,
        totalEmployees: deptEmployees,
        checkedInCount: deptCheckedIn,
        workingCount: deptWorking,
        onBreakCount: deptOnBreak,
        onLunchCount: deptOnLunch,
        checkedOutCount: deptCheckedOut,
        notCheckedInCount: deptNotCheckedIn,
        onLeaveCount: deptOnLeave,
        weekOffCount: deptWeekOff,
        holidayCount: deptHoliday,
        totalWorkedMinutes: deptWorked,
        totalBreakMinutes: deptBreaks,
        totalLunchMinutes: deptLunch,
      };
    },
  );

  const grandWorked = departmentRollups.reduce(
    (sum, d) => sum + d.totalWorkedMinutes,
    0,
  );
  const grandBreaks = departmentRollups.reduce(
    (sum, d) => sum + d.totalBreakMinutes,
    0,
  );
  const grandLunch = departmentRollups.reduce(
    (sum, d) => sum + d.totalLunchMinutes,
    0,
  );
  const grandCheckedIn = departmentRollups.reduce(
    (sum, d) => sum + d.checkedInCount,
    0,
  );
  const grandWorking = departmentRollups.reduce(
    (sum, d) => sum + d.workingCount,
    0,
  );
  const grandOnBreak = departmentRollups.reduce(
    (sum, d) => sum + d.onBreakCount,
    0,
  );
  const grandOnLunch = departmentRollups.reduce(
    (sum, d) => sum + d.onLunchCount,
    0,
  );
  const grandCheckedOut = departmentRollups.reduce(
    (sum, d) => sum + d.checkedOutCount,
    0,
  );
  const grandNotCheckedIn = departmentRollups.reduce(
    (sum, d) => sum + d.notCheckedInCount,
    0,
  );
  const grandOnLeave = departmentRollups.reduce(
    (sum, d) => sum + d.onLeaveCount,
    0,
  );
  const grandWeekOff = departmentRollups.reduce(
    (sum, d) => sum + d.weekOffCount,
    0,
  );
  const grandHoliday = departmentRollups.reduce(
    (sum, d) => sum + d.holidayCount,
    0,
  );

  return {
    date,
    departments: departmentRollups,
    allEmployees: records,
    totalEmployees: records.length,
    checkedInCount: grandCheckedIn,
    workingCount: grandWorking,
    onBreakCount: grandOnBreak,
    onLunchCount: grandOnLunch,
    checkedOutCount: grandCheckedOut,
    notCheckedInCount: grandNotCheckedIn,
    onLeaveCount: grandOnLeave,
    weekOffCount: grandWeekOff,
    holidayCount: grandHoliday,
    totalWorkedMinutes: grandWorked,
    totalBreakMinutes: grandBreaks,
    totalLunchMinutes: grandLunch,
  };
}
