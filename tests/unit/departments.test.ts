import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  buildDailyHoursDashboard,
  getDepartmentForEmployee,
} from "../../src/lib/departments";
import type { ShiftSettings } from "../../src/lib/worktime";
import type { BuildDailyHoursDashboardParams } from "../../src/lib/departments";

type Employee = NonNullable<Parameters<typeof getDepartmentForEmployee>[0]>;
type DashboardEmployee = BuildDailyHoursDashboardParams["employees"][number];

describe("WP6 / F48: Department Resolution and Dashboard Attendance Exclusion", () => {
  it("'Chrome Team' is not Human Resources (no substring matching)", () => {
    const chromeTeam = {
      id: "t-chrome",
      name: "Chrome Team",
      lead_employee_id: null,
      department: null,
    };
    const employee = {
      id: "e-chris",
      name: "Chris Evans",
      email: "chris@example.com",
    } as Employee;

    const dept = getDepartmentForEmployee(employee, chromeTeam);
    expect(dept).toBe("Unassigned");
    expect(dept).not.toBe("Human Resources");
  });

  it("returns explicit team department when configured", () => {
    const team = {
      id: "t1",
      name: "Core Platform",
      lead_employee_id: null,
      department: "Engineering",
    };
    const dept = getDepartmentForEmployee(null, team);
    expect(dept).toBe("Engineering");
  });

  it("no demo employee name appears in departments.ts", () => {
    const filePath = path.resolve(
      process.cwd(),
      "src",
      "lib",
      "departments.ts",
    );
    const content = fs.readFileSync(filePath, "utf-8");

    // Must not contain hardcoded demo names or email substrings
    expect(content).not.toMatch(/kavita/i);
    expect(content).not.toMatch(/singhania/i);
    expect(content).not.toMatch(/rohan/i);
    expect(content).not.toMatch(/arjun/i);
    expect(content).not.toMatch(/harish/i);
  });

  it("a person on approved leave is not counted as not checked in", () => {
    const employee = {
      id: "e-leave",
      name: "Employee On Leave",
      email: "leave@example.com",
      active: true,
      join_date: "2025-01-01",
      shift_start_time: "09:00",
      shift_end_time: "18:00",
    } as DashboardEmployee;

    const testDate = "2026-09-15";

    const dashboard = buildDailyHoursDashboard({
      date: testDate,
      employees: [employee],
      teams: [],
      sessions: [],
      breaks: [],
      settings: {
        id: 1,
        start_time: "09:00",
        end_time: "18:00",
        max_daily_hours: 12,
        updated_at: "2026-01-01",
      } as unknown as ShiftSettings,
      leaveRequests: [
        {
          employee_id: "e-leave",
          date: testDate,
          status: "approved",
        },
      ],
    });

    const record = dashboard.allEmployees.find(
      (r) => r.employee.id === "e-leave",
    );
    expect(record).toBeDefined();
    expect(record?.liveStatus).toBe("on_leave");
    expect(dashboard.notCheckedInCount).toBe(0);
    expect(dashboard.onLeaveCount).toBe(1);
  });

  it("excludes not-yet-joined and already-exited employees from the dashboard roster", () => {
    const futureJoiner = {
      id: "e-future",
      name: "Future Employee",
      email: "future@example.com",
      active: true,
      join_date: "2026-10-01",
    } as DashboardEmployee;

    const exitedEmployee = {
      id: "e-exited",
      name: "Exited Employee",
      email: "exited@example.com",
      active: true,
      join_date: "2025-01-01",
      exit_date: "2026-08-31",
    } as DashboardEmployee;

    const dashboard = buildDailyHoursDashboard({
      date: "2026-09-15",
      employees: [futureJoiner, exitedEmployee],
      teams: [],
      sessions: [],
      breaks: [],
      settings: {
        id: 1,
        start_time: "09:00",
        end_time: "18:00",
        max_daily_hours: 12,
        updated_at: "2026-01-01",
      } as unknown as ShiftSettings,
    });

    expect(dashboard.allEmployees).toHaveLength(0);
    expect(dashboard.totalEmployees).toBe(0);
    expect(dashboard.notCheckedInCount).toBe(0);
  });

  it("identifies week-offs and company holidays correctly so they are not counted as not checked in", () => {
    const employee = {
      id: "e1",
      name: "Regular Employee",
      email: "emp@example.com",
      active: true,
      join_date: "2025-01-01",
    } as DashboardEmployee;

    const holidayDate = "2026-09-25";

    const dashboard = buildDailyHoursDashboard({
      date: holidayDate,
      employees: [employee],
      teams: [],
      sessions: [],
      breaks: [],
      settings: {
        id: 1,
        start_time: "09:00",
        end_time: "18:00",
        max_daily_hours: 12,
        updated_at: "2026-01-01",
      } as unknown as ShiftSettings,
      companyHolidays: [{ date: holidayDate }],
    });

    const record = dashboard.allEmployees[0];
    expect(record.liveStatus).toBe("holiday");
    expect(dashboard.notCheckedInCount).toBe(0);
    expect(dashboard.holidayCount).toBe(1);
  });
});
