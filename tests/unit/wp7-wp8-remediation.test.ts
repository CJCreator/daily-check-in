import { setDefaultTimeout } from "bun:test";

import { describe, it, expect } from "bun:test";
import fs from "fs";
import path from "path";
import { readReportSources } from "./report-sources";
import {
  countUnmarkedPastWorkingDays,
  formatRollingDayCode,
} from "@/lib/attendance";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

describe("WP7 & WP8 Remediation Suite (F73, F74, F75, F76, F78, F81, F82, F83, F84, F100)", () => {
  describe("F84: UI Truthfulness & Derived Attendance Numbers", () => {
    it("returns 0 unmarked past working days when all past working days are recorded", () => {
      // For month "2026-09", suppose today is "2026-09-04" (Friday).
      // Past working days in Sep 2026:
      // Sep 1 (Tue), Sep 2 (Wed), Sep 3 (Thu) -> 3 days.
      const entryDates = ["2026-09-01", "2026-09-02", "2026-09-03"];
      const count = countUnmarkedPastWorkingDays(
        "2026-09",
        entryDates,
        "2026-09-04",
      );
      expect(count).toBe(0);
    });

    it("correctly identifies missing past working days and excludes weekends", () => {
      // In Sep 2026:
      // Sep 1 (Tue) - marked
      // Sep 2 (Wed) - UNMARKED
      // Sep 3 (Thu) - UNMARKED
      // Sep 4 (Fri) - today (excluded from past days)
      // Sep 5 (Sat), Sep 6 (Sun) - weekends (excluded)
      const entryDates = ["2026-09-01"];
      const count = countUnmarkedPastWorkingDays(
        "2026-09",
        entryDates,
        "2026-09-04",
      );
      expect(count).toBe(2);
    });

    it("does not count weekends as unmarked past working days", () => {
      // Suppose today is Monday 2026-09-07.
      // Working days: Sep 1 (Tue), Sep 2 (Wed), Sep 3 (Thu), Sep 4 (Fri).
      // Weekends: Sep 5 (Sat), Sep 6 (Sun).
      // If employee only marked Sep 1 to Sep 4, unmarked count must still be 0!
      const entryDates = [
        "2026-09-01",
        "2026-09-02",
        "2026-09-03",
        "2026-09-04",
      ];
      const count = countUnmarkedPastWorkingDays(
        "2026-09",
        entryDates,
        "2026-09-07",
      );
      expect(count).toBe(0);
    });

    it("formats rolling timeline day codes accurately (F84)", () => {
      const today = "2026-09-17";

      // Weekend day (Saturday Sep 5, 2026) -> "WO"
      const saturday = new Date(2026, 8, 5);
      expect(formatRollingDayCode(saturday, "2026-09-05", today, null)).toBe(
        "WO",
      );

      // Past unmarked working day (Wednesday Sep 2, 2026) -> "·"
      const wednesday = new Date(2026, 8, 2);
      expect(formatRollingDayCode(wednesday, "2026-09-02", today, null)).toBe(
        "·",
      );

      // Recorded day with short code -> returns that code
      expect(formatRollingDayCode(wednesday, "2026-09-02", today, "P")).toBe(
        "P",
      );
      expect(formatRollingDayCode(saturday, "2026-09-05", today, "WFH")).toBe(
        "WFH",
      );

      // Future working day without code -> "—"
      const futureDate = new Date(2026, 8, 25);
      expect(formatRollingDayCode(futureDate, "2026-09-25", today, null)).toBe(
        "—",
      );
    });
  });

  describe("F74 & F82: Report Screen Responsive Touch Drawer & Grid Semantics", () => {
    const content = readReportSources();

    it("F74: narrows frozen column to <= 120px on mobile and retains desktop width", () => {
      expect(content).toContain("max-w-[120px]");
      expect(content).toContain("min-w-[110px]");
      expect(content).toContain("sm:min-w-48");
      expect(content).toContain("sm:max-w-none");
    });

    it("F74: provides interactive tap target opening Sheet touch drawer for full-month view", () => {
      expect(content).toContain("setDrawerEmployee(employee)");
      expect(content).toContain("<Sheet");
      expect(content).toContain("open={!!drawerEmployee}");
      expect(content).toContain("min-h-[44px] min-w-[44px]");
    });

    it("F82: implements role=grid, caption, skip link to totals, and roving tabindex on cells", () => {
      expect(content).toContain('role="grid"');
      expect(content).toContain('aria-label="Monthly attendance matrix"');
      expect(content).toContain('<caption className="sr-only">');
      expect(content).toContain('href="#report-totals"');
      expect(content).toContain('"report-totals"');
      expect(content).toContain("tabIndex={isFocused ? 0 : -1}");
      expect(content).toContain("handleGridKeyDown");
    });
  });

  describe("F81 & F100: Mark Attendance Screen Grid Semantics & Locked Day Controls", () => {
    // The attendance screen is split across the route and src/features/attendance (WP 5.6).
    const content = [
      "src/routes/_authenticated/mark.tsx",
      "src/features/attendance/AttendanceCalendar.tsx",
      "src/features/attendance/DayDialog.tsx",
      "src/features/attendance/SessionTimelinePanel.tsx",
      "src/features/attendance/CorrectionDialog.tsx",
    ]
      .map((f) => fs.readFileSync(path.resolve(process.cwd(), f), "utf8"))
      .join("\n");

    it("F81: implements role=grid with roving tabindex and arrow-key navigation", () => {
      expect(content).toContain('role="grid"');
      expect(content).toContain('role="columnheader"');
      expect(content).toContain('role="gridcell"');
      expect(content).toContain("tabIndex={focusedDayIndex === idx ? 0 : -1}");
      expect(content).toContain("handleCalendarKeyDown");
    });

    it("F81: provides full accessible labels including weekday, date, month, year, and approval status", () => {
      expect(content).toContain("accessibleLabel");
      expect(content).toContain('aria-current={isToday ? "date" : undefined}');
    });

    it("WP 5.2: the brush and eraser are gone from the attendance screen", () => {
      expect(content).not.toContain("brushMode");
      expect(content).not.toContain("Eraser");
      expect(content).toContain("openLeaveSheet");
    });

    it("F84: displays missing-day glyph (·) on past unmarked days in Mark calendar", () => {
      expect(content).toContain("·");
      expect(content).toContain("Recorded Days");
    });

    it("F100: locked day dialog hides all action buttons for past dates and offers a correction request", () => {
      expect(content).toContain("Request correction");
      expect(content).not.toContain("Ask your team lead");
      expect(content).toContain("selectedDay < today");
    });
  });

  describe("F73, F76, F78, F83: Mobile Layouts, Micro-Text Elimination, Reduced Motion", () => {
    it("F76: eliminates micro text under 11px across the entire src directory", () => {
      const srcDir = path.resolve(process.cwd(), "src");
      const offenders: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) {
            const text = fs.readFileSync(full, "utf8");
            if (/text-\[[0-9]px\]|text-\[10px\]/.test(text)) {
              offenders.push(full);
            }
          }
        }
      };
      walk(srcDir);
      expect(offenders).toEqual([]);
    }, 20000);

    it("F78: respects prefers-reduced-motion in styles.css and motion-safe on pulse classes", () => {
      const cssPath = path.resolve(process.cwd(), "src/styles.css");
      const css = fs.readFileSync(cssPath, "utf8");
      expect(css).toContain("prefers-reduced-motion: reduce");
      expect(css).toContain("animation: none !important");
    });

    it("F83: offboarding tabs render mounted content for all tabs to satisfy aria-controls", () => {
      const offboardingPath = path.resolve(
        process.cwd(),
        "src/features/offboarding/OffboardingPipeline.tsx",
      );
      const content = fs.readFileSync(offboardingPath, "utf8");
      expect(content).toContain("<TabsContent");
      expect(content).toContain("forceMount");
      expect(content).toContain("overflow-x-auto");
    });

    it("F83: system-health scrollable regions are focusable and labelled", () => {
      const healthPath = path.resolve(
        process.cwd(),
        "src/features/system-health/SweepsTab.tsx",
      );
      const content = fs.readFileSync(healthPath, "utf8");
      expect(content).toContain("tabIndex={0}");
      expect(content).toContain('role="region"');
    });
  });
});
