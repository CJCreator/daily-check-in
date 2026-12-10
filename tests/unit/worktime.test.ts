import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const COCKPIT_PATH = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "../../src/components/home/CockpitHome.tsx",
);
const CALENDAR_PATH = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "../../src/features/attendance/AttendanceCalendar.tsx",
);

describe("F-05 / E-03: CockpitHome Yesterday Auto-Checkout Anomaly Banner", () => {
  const cockpitSrc = readFileSync(COCKPIT_PATH, "utf8");

  it("queries yesterday's work sessions using addDaysIso(today, -1)", () => {
    expect(cockpitSrc).toContain("addDaysIso(today, -1)");
    expect(cockpitSrc).toContain("yesterdaySessions");
  });

  it("checks if yesterday's session has auto_checked_out: true", () => {
    expect(cockpitSrc).toMatch(
      /yesterdaySessions\.some\(\s*\(s\)\s*=>\s*s\.auto_checked_out\s*\)/,
    );
  });

  it("checks whether a regularization correction request is already pending for yesterday", () => {
    expect(cockpitSrc).toMatch(/r\.date === yesterday/);
    expect(cockpitSrc).toMatch(/r\.request_kind === "regularization"/);
  });

  it("renders the exact specified urgent banner copy", () => {
    // JSX text is wrapped across lines by the formatter; compare with whitespace collapsed.
    const collapsed = cockpitSrc.replace(/\s+/g, " ");
    expect(collapsed).toContain("You did not check out yesterday");
    expect(collapsed).toContain(
      "Your shift was closed automatically. Ask for a correction before payroll cutoff to avoid Loss of Pay (LOP).",
    );
  });

  it("provides a 1-click action to open the regularization dialog", () => {
    expect(cockpitSrc).toContain("handleOpenRegularization");
    expect(cockpitSrc).toContain("CorrectionDialog");
    expect(cockpitSrc).toContain("requestRegularization");
  });
});

describe("F-08 / E-04: AttendanceCalendar Split-Shift Glyph", () => {
  const calendarSrc = readFileSync(CALENDAR_PATH, "utf8");

  it("detects dates with multiple work sessions", () => {
    expect(calendarSrc).toMatch(/hasMultipleSessions/);
    expect(calendarSrc).toContain("sessionCountMap");
  });

  it("renders a discrete dual status glyph with dual indicator dots for split shifts", () => {
    expect(calendarSrc).toContain('data-testid="split-shift-glyph"');
    expect(calendarSrc).toContain("Split shift: dual indicator dots");
  });

  it("supports dual status custom label e.g. P • WFH", () => {
    expect(calendarSrc).toContain("customGlyphLabel");
    expect(calendarSrc).toContain("sessionLabelsByDate");
  });

  it("triggers session timeline opening on click", () => {
    expect(calendarSrc).toContain("onOpenTimeline");
    expect(calendarSrc).toContain("handleCellClickInternal");
  });
});
