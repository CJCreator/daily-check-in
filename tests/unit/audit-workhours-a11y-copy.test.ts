import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";

const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");

const dir = "src/features/work-hours/";
const groups = read(dir + "DashboardGroups.tsx");
const table = read(dir + "EmployeeTable.tsx");
const dash = read(dir + "HrWorkHoursDashboard.tsx");
const all = [
  groups,
  table,
  dash,
  read(dir + "DashboardKpis.tsx"),
  read(dir + "DashboardFilters.tsx"),
  read(dir + "TimelineDialog.tsx"),
  read("src/routes/_authenticated/work-hours.tsx"),
].join("\n");

describe("audit workhours", () => {
  it("GAP-02: group headers are real buttons with aria-expanded", () => {
    expect(groups).toContain("aria-expanded");
    expect(groups).not.toMatch(/<div\s+onClick=/);
    expect(groups.match(/<GroupToggle/g)?.length).toBe(3);
  });

  it("GAP-03: day arrows have aria-labels and view toggle is a ToggleGroup", () => {
    expect(dash).toContain('aria-label="Previous day"');
    expect(dash).toContain('aria-label="Next day"');
    expect(dash).toContain("<ToggleGroup");
  });

  it("GAP-04: refresh toast comes after the refetch and empty dates are rejected", () => {
    const refresh = dash.slice(dash.indexOf("async function refreshLive"));
    expect(refresh.indexOf("await Promise.all")).toBeLessThan(
      refresh.indexOf("toast.success"),
    );
    expect(dash).toContain("if (!value)");
    expect(dash).toContain("aria-invalid");
  });

  it("GAP-05/17: jargon and time zone ids are gone", () => {
    expect(all).not.toMatch(/Telemetry|Cockpit|Ergonomics|Asia\/Kolkata/);
    expect(dash).toContain("India time");
  });

  it("GAP-22/DAY-35: icon button labelled, editor inputs at least 32px, rows measured", () => {
    expect(table).toContain("aria-label={`View daily timeline for");
    expect(table).not.toMatch(/sm:h-6/);
    expect(table).toContain("sm:h-8");
    expect(table).toContain("data-employee-row");
    expect(table).toContain("getBoundingClientRect");
  });

  it("GAP-23: only one empty message remains", () => {
    expect(table).not.toContain("No employee records found");
    expect(dash).toContain("No employees match your search or filters.");
  });

  it("design system: no 11px text or raw palette colours", () => {
    expect(all).not.toContain("text-[11px]");
    expect(all).not.toMatch(
      /(?:text|bg|border)-(?:red|amber|emerald|green|blue|purple|slate|orange|yellow|sky)-\d/,
    );
  });
});
