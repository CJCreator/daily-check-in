import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import { summarize, summarizeEntries } from "@/lib/attendance";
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
