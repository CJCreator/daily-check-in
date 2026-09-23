import { describe, expect, it } from "bun:test";

import {
  filterTodayRoster,
  isLeaveTreatmentCode,
} from "../../src/lib/today-roster";

describe("WP6 / F62: TodayStatus Roster Filtering", () => {
  const baseEmployees = [
    {
      id: "e1",
      name: "Alice Active",
      email: "alice@example.com",
      active: true,
      join_date: "2025-01-01",
      team_id: "t1",
    },
    {
      id: "e2",
      name: "Bob Active",
      email: "bob@example.com",
      active: true,
      join_date: "2025-01-01",
      team_id: "t1",
    },
  ] as any[];

  it("on a Sunday (5-day week) nobody is 'not marked'", () => {
    // 2026-09-20 is a Sunday
    const sundayDate = "2026-09-20";

    const result = filterTodayRoster({
      employees: baseEmployees,
      today: sundayDate,
      entries: [],
      codes: [],
      salaryRules: [
        {
          team_id: null,
          week_off_pattern: "five_day",
        },
      ],
    });

    expect(result.people).toHaveLength(2);
    expect(result.unmarked).toHaveLength(0);
    expect(result.onWeekOffOrHoliday).toHaveLength(2);
    expect(result.statuses.every((s) => s.kind === "week_off")).toBe(true);
  });

  it("a future joiner is not listed in the roster", () => {
    const futureJoiner = {
      id: "e-future",
      name: "Future Charlie",
      email: "charlie@example.com",
      active: true,
      join_date: "2026-10-01",
    } as any;

    const result = filterTodayRoster({
      employees: [...baseEmployees, futureJoiner],
      today: "2026-09-15",
      entries: [],
      codes: [],
    });

    expect(result.people.some((p) => p.id === "e-future")).toBe(false);
  });

  it("an already-exited employee is not listed in the roster", () => {
    const exitedEmployee = {
      id: "e-exited",
      name: "Exited Dave",
      email: "dave@example.com",
      active: true,
      join_date: "2025-01-01",
      exit_date: "2026-08-31",
      last_working_day: "2026-08-31",
    } as any;

    const result = filterTodayRoster({
      employees: [...baseEmployees, exitedEmployee],
      today: "2026-09-15",
      entries: [],
      codes: [],
    });

    expect(result.people.some((p) => p.id === "e-exited")).toBe(false);
  });

  it("on a company holiday, employees without entries are classified as holiday and not marked", () => {
    const holidayDate = "2026-09-16";

    const result = filterTodayRoster({
      employees: baseEmployees,
      today: holidayDate,
      entries: [],
      codes: [],
      holidays: [{ date: holidayDate }],
    });

    expect(result.unmarked).toHaveLength(0);
    expect(result.onWeekOffOrHoliday).toHaveLength(2);
    expect(result.statuses.every((s) => s.kind === "holiday")).toBe(true);
  });

  it("classifies leave by Payroll Treatment (leave_deduction) rather than category 'other'", () => {
    const codes = [
      { id: "c-cl", short_code: "CL", payroll_treatment: "leave_deduction" },
      { id: "c-od", short_code: "OD", payroll_treatment: "paid_working" },
      {
        id: "c-lop",
        short_code: "LOP",
        payroll_treatment: "unpaid_loss_of_pay",
      },
    ];

    expect(isLeaveTreatmentCode(codes[0])).toBe(true);
    expect(isLeaveTreatmentCode(codes[1])).toBe(false);
    expect(isLeaveTreatmentCode(codes[2])).toBe(false);

    const entries = [
      { employee_id: "e1", code_id: "c-cl", approval_state: "approved" },
      { employee_id: "e2", code_id: "c-od", approval_state: "approved" },
    ];

    const result = filterTodayRoster({
      employees: baseEmployees,
      today: "2026-09-15", // Tuesday
      entries,
      codes,
    });

    expect(result.marked).toHaveLength(2);
    expect(result.onLeave).toHaveLength(1);
    expect(result.onLeave[0].id).toBe("e1");
  });
});
