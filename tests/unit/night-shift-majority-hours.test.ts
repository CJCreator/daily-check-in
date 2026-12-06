import { describe, expect, it, beforeEach } from "bun:test";
import type { UserClient } from "@/lib/authz.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { TEST_IDS } from "../fixtures/seed";
import {
  shiftEndFor,
  deriveWorkSession,
  getMajorityDateForSession,
  computeOvertimeAndNightHours,
  type WorkSession,
} from "@/lib/worktime";
import { deriveDailyWorkSessions } from "@/lib/home-bootstrap";
import { creditCompOffIfEligible } from "@/lib/leave-balance.server";

describe("Ticket 06: Night Shift Majority Hours Rule & Comp-Off Alignment", () => {
  describe("getMajorityDateForSession and shiftEndFor", () => {
    it("attributes Friday 22:00 to Saturday 06:00 shift to Saturday (>50% hours)", () => {
      // 2026-05-15 is Friday, 2026-05-16 is Saturday
      const start = "2026-05-15T22:00:00+05:30";
      const end = "2026-05-16T06:00:00+05:30";

      const res = getMajorityDateForSession(start, end, "2026-05-15");
      expect(res.isCrossMidnight).toBe(true);
      expect(res.startDate).toBe("2026-05-15");
      expect(res.endDate).toBe("2026-05-16");
      expect(res.startMinutes).toBe(120); // 2 hours Friday
      expect(res.endMinutes).toBe(360); // 6 hours Saturday
      expect(res.majorityDate).toBe("2026-05-16");
      expect(res.minutesByDate).toEqual({
        "2026-05-15": 120,
        "2026-05-16": 360,
      });

      const shiftEnd = shiftEndFor("2026-05-15", "22:00:00", "06:00:00");
      expect(shiftEnd.majorityDate).toBe("2026-05-16");
      expect(shiftEnd.isCrossMidnight).toBe(true);
      expect(shiftEnd.minutesByDate["2026-05-16"]).toBe(360);
    });

    it("attributes Sunday 22:00 to Monday 06:00 shift to Monday (>50% hours)", () => {
      // 2026-05-17 is Sunday, 2026-05-18 is Monday
      const start = "2026-05-17T22:00:00+05:30";
      const end = "2026-05-18T06:00:00+05:30";

      const res = getMajorityDateForSession(start, end, "2026-05-17");
      expect(res.isCrossMidnight).toBe(true);
      expect(res.startDate).toBe("2026-05-17");
      expect(res.endDate).toBe("2026-05-18");
      expect(res.startMinutes).toBe(120);
      expect(res.endMinutes).toBe(360);
      expect(res.majorityDate).toBe("2026-05-18");
    });

    it("attributes early evening shift crossing midnight to start date when majority is before midnight", () => {
      // 18:00 to 01:00 next day: 6h before midnight, 1h after midnight
      const start = "2026-05-15T18:00:00+05:30";
      const end = "2026-05-16T01:00:00+05:30";

      const res = getMajorityDateForSession(start, end, "2026-05-15");
      expect(res.isCrossMidnight).toBe(true);
      expect(res.startMinutes).toBe(360);
      expect(res.endMinutes).toBe(60);
      expect(res.majorityDate).toBe("2026-05-15");
    });

    it("attributes single-calendar-day shift to its own date", () => {
      const start = "2026-05-15T09:30:00+05:30";
      const end = "2026-05-15T18:30:00+05:30";

      const res = getMajorityDateForSession(start, end, "2026-05-15");
      expect(res.isCrossMidnight).toBe(false);
      expect(res.majorityDate).toBe("2026-05-15");
      expect(res.minutesByDate).toEqual({ "2026-05-15": 540 });
    });
  });

  describe("deriveWorkSession and deriveDailyWorkSessions", () => {
    it("deriveWorkSession reports majority date and splits worked minutes", () => {
      const session: WorkSession = {
        id: "ws-1",
        employee_id: "emp-1",
        date: "2026-05-15",
        check_in_at: "2026-05-15T22:00:00+05:30",
        check_out_at: "2026-05-16T06:00:00+05:30",
        auto_checked_out: false,
        worked_minutes: 480,
        break_minutes: 0,
        note: null,
      };

      const derived = deriveWorkSession(session, [], 10);
      expect(derived.isCrossMidnight).toBe(true);
      expect(derived.majorityDate).toBe("2026-05-16");
      expect(derived.netMinutes).toBe(480);
      expect(derived.minutesByDate["2026-05-15"]).toBe(120);
      expect(derived.minutesByDate["2026-05-16"]).toBe(360);
    });

    it("deriveDailyWorkSessions exposes aggregate majorityDate and minutesByDate", () => {
      const session: WorkSession = {
        id: "ws-1",
        employee_id: "emp-1",
        date: "2026-05-15",
        check_in_at: "2026-05-15T22:00:00+05:30",
        check_out_at: "2026-05-16T06:00:00+05:30",
        auto_checked_out: false,
        worked_minutes: 480,
        break_minutes: 0,
        note: null,
      };

      const summary = deriveDailyWorkSessions([session], [], 10);
      expect(summary.majorityDate).toBe("2026-05-16");
      expect(summary.minutesByDate).toEqual({
        "2026-05-15": 120,
        "2026-05-16": 360,
      });
    });
  });

  describe("computeOvertimeAndNightHours", () => {
    it("attributes cross-midnight session hours to the majority date", () => {
      const session: WorkSession = {
        id: "ws-1",
        employee_id: "emp-1",
        date: "2026-05-15",
        check_in_at: "2026-05-15T22:00:00+05:30",
        check_out_at: "2026-05-16T06:00:00+05:30",
        auto_checked_out: false,
        worked_minutes: 480,
        break_minutes: 0,
        note: null,
      };

      const breakdown = computeOvertimeAndNightHours([session]);
      // Attributed to 2026-05-16 (Saturday), not 2026-05-15 (Friday)
      expect(breakdown.dailyBreakdown["2026-05-16"]).toBeDefined();
      expect(breakdown.dailyBreakdown["2026-05-16"].workedMinutes).toBe(480);
      expect(breakdown.dailyBreakdown["2026-05-15"]).toBeUndefined();
    });
  });

  describe("creditCompOffIfEligible with Majority Hours Rule", () => {
    let db: InMemoryTestDatabase;
    let client: UserClient;

    beforeEach(() => {
      db = new InMemoryTestDatabase();
      client = db.createClient() as unknown as UserClient;

      db.tables.employees = [
        {
          id: TEST_IDS.employees.employee,
          user_id: TEST_IDS.users.employee,
          name: "Night Shift Worker",
          active: true,
          team_id: null,
          location_id: null,
        },
      ];

      db.tables.attendance_codes = [
        {
          id: "code-p",
          short_code: "P",
          label: "Present",
          payroll_treatment: "paid_working",
        },
        {
          id: "code-ccl",
          short_code: "CCL",
          label: "Comp-off",
          payroll_treatment: "leave_deduction",
          is_comp_off_credit_target: true,
        },
      ];

      // Standard salary rule: 5-day week (Sat and Sun are week-offs)
      db.tables.salary_rules = [
        {
          id: "rule-1",
          team_id: null,
          standard_days_per_period: 22,
          cl_monthly_allowance: 1,
          late_arrivals_per_lop: 3,
          basic_percentage: 50,
          pt_amount: 200,
          pt_threshold_gross: 15000,
          max_cl_carry_forward: 3,
          pf_rate_percentage: 12,
          pf_wage_ceiling: 15000,
          esi_rate_percentage: 0.75,
          esi_wage_ceiling: 21000,
          week_off_pattern: "five_day",
          custom_week_off_days: null,
        },
      ];

      db.tables.company_holidays = [];
    });

    it("Friday night shift (22:00 Fri -> 06:00 Sat) is evaluated as Saturday and qualifies for weekend comp-off", async () => {
      // 2026-05-15 is Friday, 2026-05-16 is Saturday (Week-off)
      db.tables.work_sessions = [
        {
          id: "ws-fri-night",
          employee_id: TEST_IDS.employees.employee,
          date: "2026-05-15",
          check_in_at: "2026-05-15T22:00:00+05:30",
          check_out_at: "2026-05-16T06:00:00+05:30",
          worked_minutes: 480,
        },
      ];

      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-05-15",
        codeShortCode: "P",
        checkInAt: "2026-05-15T22:00:00+05:30",
        checkOutAt: "2026-05-16T06:00:00+05:30",
      });

      expect(res.credited).toBe(false);
      expect(res.reason).toBe("pending_approval");
      expect(res.creditId).toBeDefined();

      // Check that comp_off_credits row recorded date as Saturday (2026-05-16)
      const { data: credits } = await client
        .from("comp_off_credits")
        .select("*")
        .eq("employee_id", TEST_IDS.employees.employee);
      expect(credits).toHaveLength(1);
      expect(credits?.[0]?.date).toBe("2026-05-16");
    });

    it("Sunday night shift (22:00 Sun -> 06:00 Mon) is evaluated as Monday normal workday and rejects comp-off", async () => {
      // 2026-05-17 is Sunday (Week-off), 2026-05-18 is Monday (Regular workday)
      db.tables.work_sessions = [
        {
          id: "ws-sun-night",
          employee_id: TEST_IDS.employees.employee,
          date: "2026-05-17",
          check_in_at: "2026-05-17T22:00:00+05:30",
          check_out_at: "2026-05-18T06:00:00+05:30",
          worked_minutes: 480,
        },
      ];

      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-05-17",
        codeShortCode: "P",
        checkInAt: "2026-05-17T22:00:00+05:30",
        checkOutAt: "2026-05-18T06:00:00+05:30",
      });

      expect(res.credited).toBe(false);
      expect(res.reason).toBe("regular_workday");

      // No credit row should be inserted
      const { data: credits } = await client
        .from("comp_off_credits")
        .select("*")
        .eq("employee_id", TEST_IDS.employees.employee);
      expect(credits).toHaveLength(0);
    });

    it("Holiday boundary: Eve of holiday attributes to holiday date and qualifies for comp-off", async () => {
      // 2026-05-21 is Thursday (regular workday), 2026-05-22 is Friday (Holiday)
      db.tables.company_holidays = [
        {
          id: "h-fest",
          date: "2026-05-22",
          name: "Festival Holiday",
          is_optional: false,
          location_id: null,
        },
      ];

      db.tables.work_sessions = [
        {
          id: "ws-eve",
          employee_id: TEST_IDS.employees.employee,
          date: "2026-05-21",
          check_in_at: "2026-05-21T22:00:00+05:30",
          check_out_at: "2026-05-22T06:00:00+05:30",
          worked_minutes: 480,
        },
      ];

      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-05-21",
        codeShortCode: "P",
        checkInAt: "2026-05-21T22:00:00+05:30",
        checkOutAt: "2026-05-22T06:00:00+05:30",
      });

      expect(res.reason).toBe("pending_approval");
      const { data: credits } = await client
        .from("comp_off_credits")
        .select("*")
        .eq("employee_id", TEST_IDS.employees.employee);
      expect(credits?.[0]?.date).toBe("2026-05-22");
    });

    it("Holiday boundary: Night of holiday attributes to next day and rejects comp-off if next day is normal working day", async () => {
      // Configure 6-day week so Saturday is a regular working day
      db.tables.salary_rules[0].week_off_pattern = "six_day"; // Sunday only
      // 2026-05-22 is Friday (Holiday), 2026-05-23 is Saturday (Regular workday)
      db.tables.company_holidays = [
        {
          id: "h-fest",
          date: "2026-05-22",
          name: "Festival Holiday",
          is_optional: false,
          location_id: null,
        },
      ];

      db.tables.work_sessions = [
        {
          id: "ws-night-of-holiday",
          employee_id: TEST_IDS.employees.employee,
          date: "2026-05-22",
          check_in_at: "2026-05-22T22:00:00+05:30",
          check_out_at: "2026-05-23T06:00:00+05:30",
          worked_minutes: 480,
        },
      ];

      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-05-22",
        codeShortCode: "P",
        checkInAt: "2026-05-22T22:00:00+05:30",
        checkOutAt: "2026-05-23T06:00:00+05:30",
      });

      expect(res.credited).toBe(false);
      expect(res.reason).toBe("regular_workday");
    });

    it("Holiday boundary: Early holiday shift (18:00 to 01:00) attributes to holiday (6h > 1h) and qualifies for comp-off", async () => {
      // 2026-05-22 is Friday (Holiday), 2026-05-23 is Saturday
      db.tables.company_holidays = [
        {
          id: "h-fest",
          date: "2026-05-22",
          name: "Festival Holiday",
          is_optional: false,
          location_id: null,
        },
      ];

      db.tables.work_sessions = [
        {
          id: "ws-early-holiday",
          employee_id: TEST_IDS.employees.employee,
          date: "2026-05-22",
          check_in_at: "2026-05-22T18:00:00+05:30",
          check_out_at: "2026-05-23T01:00:00+05:30",
          worked_minutes: 420,
        },
      ];

      const res = await creditCompOffIfEligible(client, {
        employeeId: TEST_IDS.employees.employee,
        date: "2026-05-22",
        codeShortCode: "P",
        checkInAt: "2026-05-22T18:00:00+05:30",
        checkOutAt: "2026-05-23T01:00:00+05:30",
      });

      expect(res.reason).toBe("pending_approval");
      const { data: credits } = await client
        .from("comp_off_credits")
        .select("*")
        .eq("employee_id", TEST_IDS.employees.employee);
      expect(credits?.[0]?.date).toBe("2026-05-22");
    });
  });
});
