import { describe, expect, it } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { sweepWorkSessions } from "@/lib/worktime.server";
import { computePayslip, DEFAULT_RULE } from "@/lib/payroll";
import { payrollLockState } from "@/lib/attendance-correction.server";
import { summarize, weightFor } from "@/lib/attendance";

describe("Ticket 01: Incomplete Punch Lifecycle & 0.5-Day Loss of Pay Deduction", () => {
  // W5-1: the sweep no longer downgrades a forgotten check-out to INC (a silent half-day). The day
  // becomes an Unconfirmed Day (work_sessions.is_missing_punch) and the attendance is left as it is
  // until the manager confirms it as worked or absent.
  describe("1. Nightly auto-checkout sweep makes an Unconfirmed Day instead of INC", () => {
    it("leaves the existing attendance entry alone and flags the session when the sweep auto-closes it", async () => {
      const db = new InMemoryTestDatabase();
      const client = db.createClient();

      // Configure shift settings
      await client.from("work_shift_settings").insert({
        id: 1,
        start_time: "09:00:00",
        end_time: "18:00:00",
        checkin_grace_minutes: 30,
        checkout_grace_minutes: 60,
        max_daily_hours: 10,
      });

      // Insert codes: P and INC
      const pCodeId = "code-present-p";
      const incCodeId = "code-incomplete-inc";
      await client.from("attendance_codes").insert([
        {
          id: pCodeId,
          short_code: "P",
          label: "Present",
          payroll_treatment: "paid_working",
          day_weight: 1.0,
          requires_approval: false,
          archived: false,
        },
        {
          id: incCodeId,
          short_code: "INC",
          label: "Incomplete Punch",
          payroll_treatment: "paid_working",
          day_weight: 0.5,
          requires_approval: false,
          archived: false,
        },
      ]);

      const empId = "emp-001";
      const userId = "user-001";
      await client.from("employees").insert({
        id: empId,
        user_id: userId,
        name: "Rahul Verma",
        active: true,
        status: "active",
        offboarding_status: "active",
        shift_start_time: "09:00:00",
        shift_end_time: "18:00:00",
      });

      const yesterday = "2026-10-10";
      // Employee checked in yesterday morning but forgot to check out
      await client.from("work_sessions").insert({
        id: "ws-unclosed-1",
        employee_id: empId,
        date: yesterday,
        check_in_at: new Date(`${yesterday}T09:05:00+05:30`).toISOString(),
        check_out_at: null,
        auto_checked_out: false,
      });

      // Morning punch created a 'P' attendance entry
      await client.from("attendance_entries").insert({
        id: "ae-1",
        employee_id: empId,
        date: yesterday,
        code_id: pCodeId,
        approval_state: "approved",
      });

      // Sweep runs next day at 02:00 AM IST (well after shift end + grace)
      const sweepTime = new Date("2026-10-11T02:00:00+05:30");
      const sweepRes = await sweepWorkSessions(client, sweepTime);

      expect(sweepRes.autoCheckouts).toBe(1);

      // Verify work session was auto-checked out
      const { data: updatedSession } = await client
        .from("work_sessions")
        .select("*")
        .eq("id", "ws-unclosed-1")
        .single();
      expect(updatedSession.auto_checked_out).toBe(true);
      expect(updatedSession.check_out_at).not.toBeNull();
      expect(updatedSession.is_missing_punch).toBe(true);

      // The attendance entry is not downgraded to INC; it waits for the manager's decision.
      const { data: updatedEntry } = await client
        .from("attendance_entries")
        .select("*")
        .eq("employee_id", empId)
        .eq("date", yesterday)
        .single();
      expect(updatedEntry.code_id).toBe(pCodeId);
      expect(updatedEntry.code_id).not.toBe(incCodeId);
      expect(updatedEntry.approval_state).toBe("approved");
    });

    it("does not insert an INC attendance entry when none existed; the session is flagged instead", async () => {
      const db = new InMemoryTestDatabase();
      const client = db.createClient();

      await client.from("work_shift_settings").insert({
        id: 1,
        start_time: "09:00:00",
        end_time: "18:00:00",
        checkin_grace_minutes: 30,
        checkout_grace_minutes: 60,
        max_daily_hours: 10,
      });

      const incCodeId = "code-incomplete-inc";
      await client.from("attendance_codes").insert([
        {
          id: incCodeId,
          short_code: "INC",
          label: "Incomplete Punch",
          payroll_treatment: "paid_working",
          day_weight: 0.5,
          requires_approval: false,
          archived: false,
        },
      ]);

      const empId = "emp-002";
      await client.from("employees").insert({
        id: empId,
        user_id: "user-002",
        name: "Sneha Nair",
        active: true,
        status: "active",
        offboarding_status: "active",
        shift_start_time: "09:00:00",
        shift_end_time: "18:00:00",
      });

      const yesterday = "2026-10-10";
      await client.from("work_sessions").insert({
        id: "ws-unclosed-2",
        employee_id: empId,
        date: yesterday,
        check_in_at: new Date(`${yesterday}T09:00:00+05:30`).toISOString(),
        check_out_at: null,
        auto_checked_out: false,
      });

      // No attendance entry created beforehand
      const sweepTime = new Date("2026-10-11T03:00:00+05:30");
      await sweepWorkSessions(client, sweepTime);

      const { data: entries } = await client
        .from("attendance_entries")
        .select("*")
        .eq("employee_id", empId)
        .eq("date", yesterday);
      expect(
        (entries ?? []).filter(
          (e: { code_id: string | null }) => e.code_id === incCodeId,
        ),
      ).toEqual([]);

      const { data: session } = await client
        .from("work_sessions")
        .select("*")
        .eq("id", "ws-unclosed-2")
        .single();
      expect(session.auto_checked_out).toBe(true);
      expect(session.is_missing_punch).toBe(true);
    });
  });

  describe("2. computePayslip evaluates INC entries as a 0.5-day Loss of Pay deduction", () => {
    it("recognizes morning arrival (0.5 payable) while docking 0.5-day LOP for single INC entry", () => {
      // 30 standard days: 29 days full Present ('P') + 1 day Incomplete Punch ('INC')
      const approvedCodes = Array(29).fill("P").concat("INC");
      const baseSalary = 30000;

      const result = computePayslip({
        approvedCodes,
        scopedDays: 30,
        baseSalary,
        rule: DEFAULT_RULE,
        fullPeriod: true,
      });

      // Morning arrival recognized: 29.5 present days and 29.5 payable days
      expect(result.present_days).toBe(29.5);
      expect(result.payable_days).toBe(29.5);
      // Unclosed shift penalized: exactly 0.5 day Loss of Pay
      expect(result.loss_of_pay_days).toBe(0.5);

      // Financial math: base 30,000 / 30 = 1,000/day. 0.5 day LOP docks ₹500.
      expect(result.gross_pay).toBe(29500);
      expect(result.basic_wage).toBe(14750); // 50% of 29,500
    });

    it("evaluates multiple INC entries proportionally (2 INC = 1.0 day LOP)", () => {
      // 28 'P' + 2 'INC' = 29 payable days, 1.0 day LOP
      const approvedCodes = Array(28).fill("P").concat(["INC", "INC"]);
      const baseSalary = 60000;

      const result = computePayslip({
        approvedCodes,
        scopedDays: 30,
        baseSalary,
        rule: DEFAULT_RULE,
        fullPeriod: true,
      });

      expect(result.present_days).toBe(29);
      expect(result.payable_days).toBe(29);
      expect(result.loss_of_pay_days).toBe(1.0);

      // 60,000 / 30 * 29 = 58,000
      expect(result.gross_pay).toBe(58000);
    });

    it("evaluates INC entry with codeTreatmentMap snapshot", () => {
      const treatmentMap = {
        P: {
          treatment: "paid_working" as const,
          weight: 1.0,
          category: "present" as const,
        },
        INC: {
          treatment: "paid_working" as const,
          weight: 0.5,
          category: "present" as const,
        },
      };

      const result = computePayslip({
        approvedCodes: ["INC"],
        scopedDays: 1,
        baseSalary: 30000,
        rule: DEFAULT_RULE,
        codeTreatmentMap: treatmentMap,
      });

      expect(result.present_days).toBe(0.5);
      expect(result.payable_days).toBe(0.5);
      expect(result.loss_of_pay_days).toBe(0.5);
      expect(result.gross_pay).toBe(500); // 30000 / 30 * 0.5 = 500
    });

    it("treats summarize() and weightFor() correctly for INC", () => {
      expect(weightFor("INC")).toBe(0.5);
      const summary = summarize(["P", "INC"]);
      expect(summary.present).toBe(1.5);
      expect(summary.payable).toBe(1.5);
    });
  });

  describe("3. Regularization locking lifecycle with payroll runs", () => {
    it("regularization remains UNLOCKED while payroll run is in 'draft' status", async () => {
      const db = new InMemoryTestDatabase();
      const client = db.createClient();

      const empId = "emp-003";
      const targetDate = "2026-09-15";

      // A draft payroll run covering September 2026
      await client.from("payroll_runs").insert({
        id: "run-draft-sep",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        status: "draft",
      });

      const lock = await payrollLockState(client, [empId], [targetDate]);
      // Run exists but is not finalized -> unlocked
      expect(lock.hasLockedRun).toBe(false);
      expect(lock.locked).toBe(false);
    });

    it("regularization becomes LOCKED once payroll run status is 'finalized'", async () => {
      const db = new InMemoryTestDatabase();
      const client = db.createClient();

      const empId = "emp-003";
      const targetDate = "2026-09-15";

      // Payroll run transitioned to finalized
      await client.from("payroll_runs").insert({
        id: "run-finalized-sep",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        status: "finalized",
      });

      const lock = await payrollLockState(client, [empId], [targetDate]);
      expect(lock.hasLockedRun).toBe(true);
      expect(lock.locked).toBe(true);
    });

    it("approving regularization restores entry to 'P' and eliminates LOP before payroll finalization", () => {
      // Before regularization: 29 P + 1 INC -> 0.5 LOP
      const beforeResult = computePayslip({
        approvedCodes: Array(29).fill("P").concat("INC"),
        scopedDays: 30,
        baseSalary: 30000,
        rule: DEFAULT_RULE,
        fullPeriod: true,
      });
      expect(beforeResult.loss_of_pay_days).toBe(0.5);
      expect(beforeResult.gross_pay).toBe(29500);

      // After manager approves regularization: INC is upgraded to P -> 30 P -> 0 LOP
      const afterResult = computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        baseSalary: 30000,
        rule: DEFAULT_RULE,
        fullPeriod: true,
      });
      expect(afterResult.loss_of_pay_days).toBe(0);
      expect(afterResult.present_days).toBe(30);
      expect(afterResult.payable_days).toBe(30);
      expect(afterResult.gross_pay).toBe(30000);
    });
  });
});
