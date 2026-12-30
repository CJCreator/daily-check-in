import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import {
  summarize,
  summarizeEntries,
  type AttendanceCode,
  type AttendanceEntry,
} from "@/lib/attendance";
import {
  cellsByDate,
  dayLabel,
  dayText,
} from "@/features/reports/cell-display";
import { filterTodayRoster } from "@/lib/today-roster";
import type { Employee } from "@/lib/data";

describe("summarizeEntries counts a half-day slot as at most 0.5", () => {
  it("a present first half and a casual-leave second half make one payable day", () => {
    const total = summarizeEntries([
      { code: "P", slot: "first_half" },
      { code: "CL", slot: "second_half" },
    ]);
    expect(total.present).toBe(0.5);
    expect(total.casual_leave).toBe(0.5);
    expect(total.payable).toBe(1);
  });

  it("a casual-leave second half alone is half a casual leave day", () => {
    const total = summarizeEntries([{ code: "CL", slot: "second_half" }]);
    expect(total.casual_leave).toBe(0.5);
    expect(total.payable).toBe(0.5);
  });

  it("a half-day comp-leave code keeps its own weight of 0.5", () => {
    const total = summarizeEntries([{ code: "HCL", slot: "first_half" }]);
    expect(total.comp_leave).toBe(0.5);
  });

  it("full-day rows (and rows without a slot) count exactly as summarize does", () => {
    const total = summarizeEntries([
      { code: "P", slot: "full_day" },
      { code: "CL" },
    ]);
    expect(total).toEqual(summarize(["P", "CL"]));
  });
});

describe("filterTodayRoster keeps one person when two halves are marked", () => {
  type RosterEmployee = Employee;
  const emp = {
    id: "e1",
    user_id: "e1",
    name: "e1",
    email: "e1@x.test",
    team_id: null,
    location_id: null,
    join_date: "2026-01-01",
    active: true,
    status: "active",
    phone_number: null,
    employee_code: "e1",
    reporting_manager_id: null,
    skip_level_manager_id: null,
    hr_contact_id: null,
  } as unknown as RosterEmployee;
  const codes = [
    { id: "cl", short_code: "CL", payroll_treatment: "leave_deduction" },
    { id: "p", short_code: "P", payroll_treatment: "paid_working" },
  ];
  const cl = {
    employee_id: "e1",
    code_id: "cl",
    slot: "first_half" as const,
    approval_state: "approved",
  };
  const p = {
    employee_id: "e1",
    code_id: "p",
    slot: "second_half" as const,
    approval_state: "approved",
  };

  for (const [label, entries] of [
    ["first half first", [cl, p]],
    ["second half first", [p, cl]],
  ] as const) {
    it(`one status with both codes, on leave (${label})`, () => {
      const roster = filterTodayRoster({
        employees: [emp],
        today: "2026-09-14",
        entries: [...entries],
        codes,
      });
      expect(roster.statuses).toHaveLength(1);
      const status = roster.statuses[0]!;
      expect(status.kind).toBe("marked");
      expect(status.isOnLeave).toBe(true);
      expect(status.codes?.map((c) => c.short_code)).toEqual(["CL", "P"]);
      expect(roster.marked).toHaveLength(1);
      expect(roster.onLeave).toHaveLength(1);
    });
  }
});

describe("half-day rows reach the screens", () => {
  it("both attendance queries select the slot column and page in a stable order", () => {
    const source = readFileSync("src/lib/attendance.queries.ts", "utf8");
    const selects = [
      ...source.matchAll(
        /from\("attendance_entries"\)\s*\.select\(\s*"([^"]*)"/g,
      ),
    ]
      .map((m) => m[1]!)
      .filter((list) => list.includes("employee_id"));
    expect(selects).toHaveLength(2);
    for (const select of selects) expect(select).toContain("slot");
    expect(source).toContain('.order("id", { ascending: true })');
  });
});

describe("the 10-day strip and the team status show both halves", () => {
  const codes = [
    {
      id: "p",
      short_code: "P",
      label: "Present",
      color: "#000",
      requires_approval: false,
      archived: false,
      sort_order: 1,
    },
    {
      id: "cl",
      short_code: "CL",
      label: "Casual leave",
      color: "#111",
      requires_approval: true,
      archived: false,
      sort_order: 2,
    },
  ] as unknown as AttendanceCode[];
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const row = (
    code_id: string,
    slot: "first_half" | "second_half",
    approval_state: AttendanceEntry["approval_state"],
  ) =>
    ({
      id: `${code_id}-${slot}`,
      employee_id: "e1",
      date: "2026-09-02",
      code_id,
      slot,
      note: null,
      approval_state,
      leave_request_id: null,
    }) as AttendanceEntry;

  it("a day with two halves reads P/CL in either row order, with both labels", () => {
    for (const rows of [
      [
        row("p", "first_half", "approved"),
        row("cl", "second_half", "approved"),
      ],
      [
        row("cl", "second_half", "approved"),
        row("p", "first_half", "approved"),
      ],
    ]) {
      const cells = cellsByDate(rows).get("2026-09-02");
      expect(dayText(cells, codeById)).toBe("P/CL");
      expect(dayLabel(cells, codeById)).toBe(
        "First half: Present. Second half: Casual leave.",
      );
    }
  });

  it("a day with one half marked keeps the empty half visible", () => {
    const cells = cellsByDate([row("cl", "second_half", "approved")]).get(
      "2026-09-02",
    );
    expect(dayText(cells, codeById)).toBe("–/CL");
  });

  it("the strip reads every row of a day, not only the first", () => {
    const source = readFileSync("src/components/home/CockpitHome.tsx", "utf8");
    expect(source).toContain("cellsByDate(monthEntries)");
    expect(source).toContain("dayText(cells, codeById)");
    expect(source).not.toMatch(/monthEntries\.find\(/);
  });
});

describe("a team status is approved only when every half is approved", () => {
  const codes = [
    { id: "p", short_code: "P", payroll_treatment: "paid_working" },
    { id: "cl", short_code: "CL", payroll_treatment: "leave_deduction" },
  ];
  const emp = {
    id: "e1",
    user_id: "e1",
    name: "e1",
    email: "e1@x.test",
    team_id: null,
    location_id: null,
    join_date: "2026-01-01",
    active: true,
    status: "active",
    phone_number: null,
    employee_code: "e1",
    reporting_manager_id: null,
    skip_level_manager_id: null,
    hr_contact_id: null,
  } as unknown as Employee;
  const roster = (
    entries: {
      code_id: string;
      slot: "first_half" | "second_half";
      approval_state: string;
    }[],
  ) =>
    filterTodayRoster({
      employees: [emp],
      today: "2026-09-14",
      entries: entries.map((e) => ({ employee_id: "e1", ...e })),
      codes,
    });

  it("approved P plus applied CL is not approved", () => {
    const [status] = roster([
      { code_id: "p", slot: "first_half", approval_state: "approved" },
      { code_id: "cl", slot: "second_half", approval_state: "applied" },
    ]).statuses;
    expect(status?.kind).toBe("marked");
    expect(status?.allApproved).toBe(false);
  });

  it("approved P plus approved CL is approved, in either row order", () => {
    for (const order of [
      ["first_half", "second_half"],
      ["second_half", "first_half"],
    ] as const) {
      const [status] = roster(
        order.map((slot, i) => ({
          code_id: i === 0 ? "p" : "cl",
          slot,
          approval_state: "approved",
        })),
      ).statuses;
      expect(status?.allApproved).toBe(true);
    }
  });
});
