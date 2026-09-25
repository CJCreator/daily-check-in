import { describe, expect, it } from "bun:test";
import {
  applyRounding,
  computeDailyWorkedMinutes,
  computeNightMinutesForInterval,
  computeOvertimeAndNightHours,
  getTimekeepingSummary,
  reconcileWorkSessionsAndAttendance,
  type WorkSession,
} from "@/lib/worktime";
import { DEFAULT_RULE } from "@/lib/payroll";

describe("Timekeeping & Multi-Punch Engine", () => {
  describe("applyRounding", () => {
    it("rounds to nearest quarter-hour (15 minutes) by default", () => {
      expect(applyRounding(0)).toBe(0);
      expect(applyRounding(7)).toBe(0);
      expect(applyRounding(8)).toBe(15);
      expect(applyRounding(22)).toBe(15);
      expect(applyRounding(23)).toBe(30);
      expect(applyRounding(490)).toBe(495); // 8h 10m -> 8h 15m
    });

    it("respects quarter_up with threshold", () => {
      // remainder >= threshold (10) rounds up to next 15
      expect(
        applyRounding(16, {
          rounding_rule: "quarter_up",
          rounding_threshold_minutes: 10,
        }),
      ).toBe(15);
      expect(
        applyRounding(25, {
          rounding_rule: "quarter_up",
          rounding_threshold_minutes: 10,
        }),
      ).toBe(30);
    });

    it("respects quarter_down", () => {
      expect(applyRounding(29, { rounding_rule: "quarter_down" })).toBe(15);
      expect(applyRounding(44, { rounding_rule: "quarter_down" })).toBe(30);
    });

    it("respects six_min (tenths of hour) and five_min", () => {
      expect(applyRounding(23, { rounding_rule: "six_min" })).toBe(24); // 0.4h = 24m
      expect(applyRounding(23, { rounding_rule: "five_min" })).toBe(25);
      expect(applyRounding(23, { rounding_rule: "none" })).toBe(23);
    });
  });

  describe("computeDailyWorkedMinutes (Option A Multi-Punch)", () => {
    it("aggregates multiple punches for a split shift and rounds daily total", () => {
      const morningSession: WorkSession = {
        id: "s1",
        employee_id: "emp1",
        date: "2026-04-01",
        check_in_at: "2026-04-01T09:00:00+05:30",
        check_out_at: "2026-04-01T13:00:00+05:30", // 240m gross
        break_minutes: 15, // 225m net
        auto_checked_out: false,
        worked_minutes: null,
        note: null,
        punch_sequence: 1,
      };

      const afternoonSession: WorkSession = {
        id: "s2",
        employee_id: "emp1",
        date: "2026-04-01",
        check_in_at: "2026-04-01T14:00:00+05:30",
        check_out_at: "2026-04-01T18:00:00+05:30", // 240m gross
        break_minutes: 0, // 240m net
        auto_checked_out: false,
        worked_minutes: null,
        note: null,
        punch_sequence: 2,
      };

      // Total net = 225 + 240 = 465m (7h 45m). Nearest 15m is 465m.
      const totalMinutes = computeDailyWorkedMinutes([
        morningSession,
        afternoonSession,
      ]);
      expect(totalMinutes).toBe(465);
    });
  });

  describe("computeNightMinutesForInterval", () => {
    it("calculates night minutes across the 22:00 to 06:00 window in IST", () => {
      // 21:00 to 23:00 IST -> 1 hour of night (22:00 to 23:00) = 60 minutes
      const nightMins = computeNightMinutesForInterval(
        "2026-04-01T21:00:00+05:30",
        "2026-04-01T23:00:00+05:30",
      );
      expect(nightMins).toBe(60);
    });

    it("calculates overnight shifts correctly (22:00 to 06:00 = 480m)", () => {
      const nightMins = computeNightMinutesForInterval(
        "2026-04-01T22:00:00+05:30",
        "2026-04-02T06:00:00+05:30",
      );
      expect(nightMins).toBe(480);
    });
  });

  describe("computeOvertimeAndNightHours", () => {
    it("splits daily hours into regular and overtime above 9 hours", () => {
      // 11 hours worked on 2026-04-06 (Monday): 9h regular, 2h overtime
      const session: WorkSession = {
        id: "s1",
        employee_id: "emp1",
        date: "2026-04-06",
        check_in_at: "2026-04-06T08:00:00+05:30",
        check_out_at: "2026-04-06T19:00:00+05:30",
        break_minutes: 0,
        auto_checked_out: false,
        worked_minutes: 660, // 11 hours
        note: null,
      };

      const result = computeOvertimeAndNightHours([session], DEFAULT_RULE);
      expect(result.regularHours).toBe(9);
      expect(result.overtimeHours).toBe(2);
      expect(result.dailyBreakdown["2026-04-06"].regular).toBe(9);
      expect(result.dailyBreakdown["2026-04-06"].ot).toBe(2);
    });

    it("triggers weekly overtime when weekly regular hours exceed 48 hours", () => {
      // 6 days of 9 hours = 54 regular hours without daily OT
      // Weekly OT threshold = 48 -> 6 hours weekly OT, 48 hours regular
      const sessions: WorkSession[] = [
        "2026-04-06",
        "2026-04-07",
        "2026-04-08",
        "2026-04-09",
        "2026-04-10",
        "2026-04-11",
      ].map((date, idx) => ({
        id: `s-${idx}`,
        employee_id: "emp1",
        date,
        check_in_at: `${date}T09:00:00+05:30`,
        check_out_at: `${date}T18:00:00+05:30`,
        break_minutes: 0,
        auto_checked_out: false,
        worked_minutes: 540, // 9 hours exactly (no daily OT)
        note: null,
      }));

      const result = computeOvertimeAndNightHours(sessions, DEFAULT_RULE);
      expect(result.regularHours).toBe(48);
      expect(result.overtimeHours).toBe(6);
    });
  });

  describe("reconcileWorkSessionsAndAttendance", () => {
    it("flags when attendance is marked Present but 0 hours worked", () => {
      const mismatches = reconcileWorkSessionsAndAttendance(
        [],
        [{ date: "2026-04-01", code: "P" }],
      );
      expect(mismatches.length).toBe(1);
      expect(mismatches[0].expectedCode).toBe("ABS");
      expect(mismatches[0].actualCode).toBe("P");
    });

    it("flags when 8 hours are worked but attendance is marked Absent", () => {
      const session: WorkSession = {
        id: "s1",
        employee_id: "emp1",
        date: "2026-04-01",
        check_in_at: "2026-04-01T09:00:00+05:30",
        check_out_at: "2026-04-01T17:00:00+05:30",
        break_minutes: 0,
        auto_checked_out: false,
        worked_minutes: 480, // 8 hours
        note: null,
      };

      const mismatches = reconcileWorkSessionsAndAttendance(
        [session],
        [{ date: "2026-04-01", code: "ABS" }],
      );
      expect(mismatches.length).toBe(1);
      expect(mismatches[0].expectedCode).toBe("P");
      expect(mismatches[0].actualCode).toBe("ABS");
    });
  });

  describe("getTimekeepingSummary", () => {
    it("aggregates hours, leave usage, mismatches, and working days", () => {
      const session: WorkSession = {
        id: "s1",
        employee_id: "emp1",
        date: "2026-04-01",
        check_in_at: "2026-04-01T09:00:00+05:30",
        check_out_at: "2026-04-01T18:00:00+05:30",
        break_minutes: 0,
        auto_checked_out: false,
        worked_minutes: 540,
        note: null,
      };

      const attendance = [
        { date: "2026-04-01", code: "P" },
        { date: "2026-04-02", code: "CL" },
        { date: "2026-04-03", code: "SL" },
        { date: "2026-04-04", code: "WO" },
      ];

      const summary = getTimekeepingSummary({
        employeeId: "emp1",
        sessions: [session],
        attendanceEntries: attendance,
        periodStart: "2026-04-01",
        periodEnd: "2026-04-30",
        rule: DEFAULT_RULE,
      });

      expect(summary.regularHours).toBe(9);
      expect(summary.overtimeHours).toBe(0);
      expect(summary.leaveUsed["CL"]).toBe(1);
      expect(summary.leaveUsed["SL"]).toBe(1);
      expect(summary.workingDaysInPeriod).toBe(3); // 4 total - 1 WO
      expect(summary.calendarDaysInPeriod).toBe(30);
    });
  });
});
