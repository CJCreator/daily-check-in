import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import {
  attendanceExceptions,
  attritionReport,
  headcountReport,
  headcountTable,
  leaveUtilization,
  movementReport,
  tableToCsv,
  type HrAttendanceEntryRow,
  type HrEmployeeRow,
  type HrTeamRow,
} from "@/lib/hr-reports";
import { canReachPath, canViewHrReports, getNavForRole } from "@/lib/nav";

const teams: HrTeamRow[] = [
  { id: "t1", name: "Ops" },
  { id: "t2", name: "Eng" },
];

function emp(p: Partial<HrEmployeeRow> & { id: string }): HrEmployeeRow {
  return {
    name: p.id,
    employee_code: null,
    team_id: "t1",
    classification: "full_time",
    offboarding_status: "active",
    join_date: "2020-01-01",
    last_working_day: null,
    exit_date: null,
    ...p,
  };
}

// Hand-counted fixture for June 2026 (1 June 2026 is a Monday).
const employees: HrEmployeeRow[] = [
  emp({ id: "e1", name: "Asha", employee_code: "A1", join_date: "2024-01-01" }),
  emp({ id: "e2", name: "Bala", join_date: "2025-03-01" }),
  emp({
    id: "e3",
    name: "Chitra",
    team_id: "t2",
    classification: "contractor",
    join_date: "2026-06-10",
  }),
  // On notice: the last day is in July, so still on the books at the end of June.
  emp({
    id: "e4",
    name: "Dev",
    team_id: "t2",
    offboarding_status: "notice_period",
    join_date: "2023-01-01",
    last_working_day: "2026-07-15",
  }),
  // Joined and left in the same month.
  emp({
    id: "e5",
    name: "Esha",
    team_id: "t2",
    classification: "intern",
    join_date: "2026-06-03",
    last_working_day: "2026-06-20",
  }),
  emp({
    id: "e6",
    name: "Farid",
    offboarding_status: "alumni",
    join_date: "2022-01-01",
    last_working_day: "2026-06-05",
  }),
  emp({
    id: "e7",
    name: "Gita",
    join_date: "2022-01-01",
    last_working_day: "2025-12-31",
  }),
  emp({
    id: "e8",
    name: "Hari",
    team_id: null,
    classification: "part_time",
    join_date: "2025-01-01",
    exit_date: "2025-05-31",
  }),
];

describe("headcount", () => {
  it("counts people on the books at month end, on notice included", () => {
    const r = headcountReport("2026-06", employees, teams);
    // e1, e2, e3, e4 are on the books on 30 June. e5, e6, e7, e8 have left.
    expect(r.total).toBe(4);
    expect(r.byTeam).toEqual([
      { team: "Eng", count: 2 },
      { team: "Ops", count: 2 },
    ]);
    expect(r.byStatus).toEqual([
      { status: "active", count: 3 },
      { status: "notice_period", count: 1 },
    ]);
    expect(r.byType).toEqual([
      { type: "contractor", count: 1 },
      { type: "full_time", count: 3 },
    ]);
  });

  it("is zero for a month before anyone joined", () => {
    const r = headcountReport("2019-12", employees, teams);
    expect(r.total).toBe(0);
    expect(r.byTeam).toEqual([]);
    expect(headcountTable(r).rows).toEqual([["Total", "All employees", 0]]);
  });
});

describe("joiners and leavers", () => {
  it("lists a same-month joiner and leaver twice, joiners first", () => {
    const rows = movementReport("2026-06", employees, teams);
    expect(rows.map((r) => [r.kind, r.name, r.date])).toEqual([
      ["Joiner", "Esha", "2026-06-03"],
      ["Joiner", "Chitra", "2026-06-10"],
      ["Leaver", "Farid", "2026-06-05"],
      ["Leaver", "Esha", "2026-06-20"],
    ]);
  });

  it("is empty for a month with no movement", () => {
    expect(movementReport("2020-01", [], teams)).toEqual([]);
    expect(movementReport("2026-03", employees, teams)).toEqual([]);
  });

  it("does not count a person on notice as a leaver before the last day", () => {
    const names = movementReport("2026-06", employees, teams).map(
      (r) => r.name,
    );
    expect(names).not.toContain("Dev");
  });
});

describe("attrition", () => {
  it("computes month and trailing 12 month rates", () => {
    const r = attritionReport("2026-06", employees);
    // Start of June: e1, e2, e4, e6 = 4. End of June: 4. Average 4. Leavers e5, e6 = 2.
    expect(r.headcountStart).toBe(4);
    expect(r.headcountEnd).toBe(4);
    expect(r.averageHeadcount).toBe(4);
    expect(r.leavers).toBe(2);
    expect(r.monthRatePct).toBe(50);
    // Leavers Jul 2025 to Jun 2026: e5, e6, e7 = 3.
    // Month-end headcounts: Jul to Nov 2025 = 5 each (25), Dec 2025 = 4 (the last day is 31 Dec),
    // Jan to May 2026 = 4 each (20), Jun 2026 = 4. Sum 53, average 53/12.
    expect(r.trailingLeavers).toBe(3);
    expect(r.trailingAverageHeadcount).toBe(4.42);
    expect(r.trailingRatePct).toBe(67.9);
  });

  it("has no rate when there is no headcount", () => {
    const r = attritionReport("2020-01", []);
    expect(r.leavers).toBe(0);
    expect(r.monthRatePct).toBeNull();
    expect(r.trailingRatePct).toBeNull();
  });
});

describe("leave utilization", () => {
  const codes = [
    { id: "c1", short_code: "CL", label: "Casual leave", day_weight: 1 },
    { id: "c2", short_code: "HCL", label: "Half day", day_weight: 0.5 },
  ];
  const req = (
    employee_id: string,
    code_id: string,
    date: string,
    status: string,
  ) => ({
    employee_id,
    code_id,
    date,
    status,
  });
  const requests = [
    req("e1", "c1", "2026-06-02", "approved"),
    req("e2", "c1", "2026-06-03", "approved"),
    req("e2", "c1", "2026-06-04", "pending"),
    req("e3", "c2", "2026-06-15", "approved"),
    req("e1", "c1", "2026-05-30", "approved"),
    req("e5", "c1", "2026-06-12", "approved"),
    req("e8", "c1", "2026-06-02", "approved"),
  ];
  const bal = (
    employee_id: string,
    code_id: string,
    year: number,
    accrued_days: number,
    carried_forward_days: number,
    used_days: number,
  ) => ({
    employee_id,
    code_id,
    year,
    accrued_days,
    carried_forward_days,
    used_days,
  });
  const balances = [
    bal("e1", "c1", 2026, 6, 1, 2),
    bal("e2", "c1", 2026, 6, 0, 1),
    bal("e3", "c2", 2026, 4, 0, 0.5),
    bal("e4", "c1", 2026, 6, 2, 3),
    bal("e8", "c1", 2026, 10, 0, 0),
    bal("e1", "c1", 2025, 9, 0, 0),
  ];

  it("sums approved days taken and remaining balance per team and code", () => {
    const rows = leaveUtilization(
      "2026-06",
      employees,
      teams,
      codes,
      requests,
      balances,
    );
    expect(
      rows.map((r) => [r.team, r.code, r.takenInMonth, r.balanceRemaining]),
    ).toEqual([
      ["Eng", "CL", 1, 5],
      ["Eng", "HCL", 0.5, 3.5],
      ["Ops", "CL", 2, 10],
    ]);
  });

  it("is empty when nothing was taken and no balances exist", () => {
    expect(
      leaveUtilization("2026-06", employees, teams, codes, [], []),
    ).toEqual([]);
  });
});

describe("attendance exceptions", () => {
  const asOf = "2026-06-19"; // a Friday
  const e = (
    employee_id: string,
    date: string,
    short_code: string,
    extra: Partial<HrAttendanceEntryRow> = {},
  ): HrAttendanceEntryRow => ({
    employee_id,
    date,
    short_code,
    payroll_treatment: "paid_working",
    approval_state: "approved",
    ...extra,
  });
  const s = (employee_id: string, date: string, out: boolean) => ({
    employee_id,
    date,
    check_in_at: `${date}T04:00:00Z`,
    check_out_at: out ? `${date}T12:00:00Z` : null,
  });

  const entries: HrAttendanceEntryRow[] = [
    e("e1", "2026-06-01", "P"),
    e("e1", "2026-06-02", "P"),
    e("e1", "2026-06-03", "LA"),
    e("e1", "2026-06-04", "A", { payroll_treatment: "unpaid_loss_of_pay" }),
    e("e1", "2026-06-05", "P"),
    e("e1", "2026-06-06", "P"), // a Saturday: not a working day
    e("e1", "2026-06-12", "P", { approval_state: "rejected" }), // not marked
    e("e3", "2026-06-10", "P"),
    e("e3", "2026-06-11", "P"),
    e("e3", "2026-06-12", "P"),
    e("e3", "2026-06-16", "P"),
    e("e3", "2026-06-17", "P"),
    e("e3", "2026-06-18", "P"),
    ...["01", "02", "03", "04"].map((d) => e("e6", `2026-06-${d}`, "P")),
  ];
  const sessions = [
    s("e1", "2026-06-08", true),
    s("e1", "2026-06-09", true),
    s("e1", "2026-06-10", false), // missing check-out
    s("e1", "2026-06-11", true),
  ];

  it("counts unmarked days excluding week-offs, holidays and dates outside employment", () => {
    const rows = attendanceExceptions({
      month: "2026-06",
      asOf,
      employees: [employees[0]!, employees[2]!, employees[5]!],
      teams,
      entries,
      sessions,
      // 15 June (Monday) is a company holiday. 16 June is optional, so it stays a working day.
      holidays: [
        { date: "2026-06-15", is_optional: false },
        { date: "2026-06-16", is_optional: true },
      ],
      weekOffRules: [{ team_id: null, week_off_pattern: "five_day" }],
    });
    // Asha: 1-19 June = 19 days, minus weekends 6, 7, 13, 14 and holiday 15 = 14 working days.
    //   Marked: 1, 2, 3, 4, 5 (entries), 8, 9, 10, 11 (sessions) = 9. Unmarked = 12, 16, 17, 18, 19 = 5.
    //   Late 1 (3 June), absent 1 (4 June), missing check-out 1 (10 June).
    // Chitra joined 10 June: working 10, 11, 12, 16, 17, 18, 19 = 7. Marked all but 19. Unmarked 1.
    // Farid's last day is 5 June: working 1-5 = 5, marked 1-4, unmarked 1.
    expect(rows).toEqual([
      {
        employeeId: "e3",
        name: "Chitra",
        employeeCode: "",
        team: "Eng",
        workingDays: 7,
        unmarkedDays: 1,
        lateDays: 0,
        absentDays: 0,
        missingCheckOuts: 0,
      },
      {
        employeeId: "e1",
        name: "Asha",
        employeeCode: "A1",
        team: "Ops",
        workingDays: 14,
        unmarkedDays: 5,
        lateDays: 1,
        absentDays: 1,
        missingCheckOuts: 1,
      },
      {
        employeeId: "e6",
        name: "Farid",
        employeeCode: "",
        team: "Ops",
        workingDays: 5,
        unmarkedDays: 1,
        lateDays: 0,
        absentDays: 0,
        missingCheckOuts: 0,
      },
    ]);
  });

  it("is empty for a month after asOf", () => {
    expect(
      attendanceExceptions({
        month: "2026-07",
        asOf,
        employees,
        teams,
        entries: [],
        sessions: [],
        holidays: [],
        weekOffRules: [],
      }),
    ).toEqual([]);
  });
});

describe("CSV export", () => {
  it("neutralises formula cells and quotes commas", () => {
    const csv = tableToCsv({
      columns: ["Name", "Team"],
      rows: [
        ["=SUM(A1)", "Ops, East"],
        ["Asha", 3],
      ],
    });
    expect(csv).toBe('Name,Team\n\'=SUM(A1),"Ops, East"\nAsha,3');
  });
});

describe("reports.hr gate", () => {
  it("only roles holding reports.hr at org scope reach the page", () => {
    expect(canViewHrReports(["hr_admin"])).toBe(true);
    for (const r of ["employee", "team_lead", "manager"] as const) {
      expect(canViewHrReports([r])).toBe(false);
      expect(canReachPath([r], "/hr-reports")).toBe(false);
      expect(getNavForRole([r]).some((i) => i.to === "/hr-reports")).toBe(
        false,
      );
    }
    expect(canReachPath(["hr_admin"], "/hr-reports")).toBe(true);
    expect(
      getNavForRole(["hr_admin"]).some((i) => i.to === "/hr-reports"),
    ).toBe(true);
  });

  it("the server function checks reports.hr at org scope with the caller's client", () => {
    const src = readFileSync("src/lib/hr-reports.functions.ts", "utf8");
    expect(src).toContain('requireOrgPermission(db, "reports.hr"');
    expect(src).toContain("context.supabase");
    expect(src).not.toContain("supabaseAdmin");
  });
});
