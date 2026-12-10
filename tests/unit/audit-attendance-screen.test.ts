import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const read = (f: string) =>
  fs.readFileSync(path.resolve(process.cwd(), f), "utf8");

const mark = read("src/routes/_authenticated/mark.tsx");
const dayDialog = read("src/features/attendance/DayDialog.tsx");
const calendar = read("src/features/attendance/AttendanceCalendar.tsx");
const correction = read("src/features/attendance/CorrectionDialog.tsx");
const timeline = read("src/features/attendance/SessionTimelinePanel.tsx");
const all = [mark, dayDialog, calendar, correction, timeline].join("\n");

describe("attendance screen audit fixes", () => {
  it("DAY-04: past-day copy no longer says locked and then offers a fix", () => {
    expect(dayDialog).not.toContain("Past days are locked");
    expect(dayDialog).not.toContain("<strong>Locked:</strong>");
    expect(dayDialog).toContain("ask for a correction");
    expect(dayDialog).toContain("Loss of Pay (LOP)");
  });

  it("DAY-05: marked past days get no correction button (server only accepts unmarked days)", () => {
    expect(dayDialog).toContain("!selectedEntry &&");
    expect(dayDialog).toContain("ask your approver or HR");
  });

  it("DAY-06: dates use the shared short helper", () => {
    expect(dayDialog).toContain("formatDayShortIst(selectedDay)");
    expect(correction).toContain("formatDayShortIst(correctionDay)");
    expect(timeline).toContain("formatDayShortIst(timelineDate)");
    expect(dayDialog).not.toMatch(/\{selectedDay\}\s*\n/);
  });

  it("DAY-07: code buttons expose pressed state, a focus ring and a text marker", () => {
    expect(dayDialog).toContain("aria-pressed={active}");
    expect(dayDialog).toContain("focus-visible:ring-2");
    expect(dayDialog).toContain("Waiting for approval");
    expect(dayDialog).toContain('aria-label="Check in as"');
  });

  it("DAY-08: the calendar has one row per week", () => {
    expect(calendar).toContain("weeks.map");
    expect(calendar).toContain("slots.length % 7 !== 0");
    expect(calendar).not.toContain(
      '<div role="row" className="grid grid-cols-7 gap-1">',
    );
  });

  it("DAY-09: pending days show a clock and the legend explains it", () => {
    expect(calendar).toContain('state === "applied"');
    expect(calendar).toContain("pending-clock");
    expect(calendar).toContain("Waiting for approval");
  });

  it("DAY-10: the grid scrolls instead of overflowing, and cells stay 44px", () => {
    expect(calendar).toContain("overflow-x-auto");
    expect(calendar).toContain("min-h-[44px] min-w-[44px]");
  });

  it("DAY-18: CheckInDaily name, no old product name, no 11px text, no raw palette", () => {
    expect(mark).toContain("Attendance — CheckInDaily");
    expect(all).not.toContain("Attendance Tracker");
    expect(all).not.toContain("text-[11px]");
    expect(all).not.toMatch(/(amber|emerald|red|green|rose)-\d{2,3}/);
  });

  it("errors go through the friendly helpers, not raw messages", () => {
    expect(mark).not.toContain("toast.error(e.message)");
    expect(mark).not.toContain("toast.error(err.message)");
    expect(mark).toContain("toastError(");
  });

  it("PR #4 behaviour stays: half-day and leave confirm, no Clear entry", () => {
    expect(dayDialog).toContain("SlotSelector");
    expect(dayDialog).toContain("confirmCancelLeave: true");
    expect(dayDialog).not.toContain("Clear entry");
  });
});
