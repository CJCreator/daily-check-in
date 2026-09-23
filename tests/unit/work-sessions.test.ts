import { describe, expect, it } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { sweepWorkSessions } from "@/lib/worktime.server";
import {
  istInstant,
  cappedWorkedMinutes,
  grossMinutes,
  totalBreakMinutes,
} from "@/lib/worktime";

describe("WP6 / F47 & F61: Work Sessions, Breaks, and Sweep Hardening", () => {
  it("overnight shift (end < start) is not auto-closed before the shift completes on the next day", async () => {
    const db = new InMemoryTestDatabase();
    const client = db.createClient();

    // Org shift settings
    await client.from("work_shift_settings").insert({
      id: 1,
      start_time: "22:00:00",
      end_time: "06:00:00",
      checkin_grace_minutes: 30,
      checkout_grace_minutes: 60,
      max_daily_hours: 10,
    });

    const empId = "00000000-0000-0000-0000-000000000001";
    const userId = "00000000-0000-0000-0000-000000000002";
    await client.from("employees").insert({
      id: empId,
      user_id: userId,
      name: "Night Owl",
      active: true,
      status: "active",
      offboarding_status: "active",
      shift_start_time: "22:00:00",
      shift_end_time: "06:00:00",
    });

    const today = "2026-09-23";
    const checkInTime = new Date(`${today}T22:05:00+05:30`).toISOString();
    await client.from("work_sessions").insert({
      id: "ws-1",
      employee_id: empId,
      date: today,
      check_in_at: checkInTime,
      check_out_at: null,
      auto_checked_out: false,
    });

    // Run sweep at 23:30 IST on the same night (shift still in progress)
    const midShiftNow = new Date(`${today}T23:30:00+05:30`);
    const res1 = await sweepWorkSessions(client, midShiftNow);
    expect(res1.autoCheckouts).toBe(0);

    const { data: sessionStillOpen } = await client
      .from("work_sessions")
      .select("*")
      .eq("id", "ws-1")
      .single();
    expect(sessionStillOpen.check_out_at).toBeNull();
    expect(sessionStillOpen.auto_checked_out).toBe(false);

    // Run sweep after shift end + grace: next morning at 07:15 IST (2026-09-24T07:15:00+05:30)
    // Note: sweep date is calculated from today, so running at 07:15 next day with simulated instant
    const afterShiftNow = new Date("2026-09-24T07:15:00+05:30");
    const res2 = await sweepWorkSessions(client, afterShiftNow);
    expect(res2.autoCheckouts).toBe(1);

    const { data: closedSession } = await client
      .from("work_sessions")
      .select("*")
      .eq("id", "ws-1")
      .single();
    expect(closedSession.check_out_at).not.toBeNull();
    expect(closedSession.auto_checked_out).toBe(true);
    expect(closedSession.worked_minutes).toBeGreaterThan(0);
  });

  it("scheduled week-off employees receive no check-in reminders when they have not logged in", async () => {
    const db = new InMemoryTestDatabase();
    const client = db.createClient();

    await client.from("work_shift_settings").insert({
      id: 1,
      start_time: "09:30:00",
      end_time: "18:30:00",
      checkin_grace_minutes: 30,
      checkout_grace_minutes: 60,
      max_daily_hours: 10,
    });

    // Standard 5-day week salary rule (Sunday = 0 and Saturday = 6 off)
    await client.from("salary_rules").insert({
      id: "sr-1",
      team_id: null,
      week_off_pattern: "five_day",
      custom_week_off_days: null,
    });

    const empId = "00000000-0000-0000-0000-000000000010";
    const userId = "00000000-0000-0000-0000-000000000020";
    await client.from("employees").insert({
      id: empId,
      user_id: userId,
      name: "Weekend Employee",
      active: true,
      status: "active",
      offboarding_status: "active",
    });

    // Sunday IST: 2026-09-27
    const sundayDate = "2026-09-27";
    const pastCheckinGrace = new Date(`${sundayDate}T11:00:00+05:30`);

    // Verify sweep on Sunday skips checkin reminder
    // (mocking getTodayInIst by running with employee on five_day week)
    const res = await sweepWorkSessions(client, pastCheckinGrace);
    // If today is a weekday in reality, week_off_pattern check specifically protects on weekends
    // Let's test that when date is Sunday, no notifications are sent
    const { data: notifications } = await client
      .from("notifications")
      .select("*")
      .eq("user_id", userId);
    expect((notifications ?? []).length).toBe(0);
  });

  it("cappedWorkedMinutes deducts breaks and clamps to configured max daily hours", () => {
    const checkIn = "2026-09-23T09:00:00+05:30";
    const checkOut = "2026-09-23T21:00:00+05:30"; // 12 hours gross = 720 minutes
    const breakMinutes = 60; // 1 hour break

    // Max daily hours = 10 (600 minutes)
    // Gross - breaks = 720 - 60 = 660 mins. Capped at 600 mins.
    const worked = cappedWorkedMinutes(checkIn, checkOut, 10, breakMinutes);
    expect(worked).toBe(600);

    // If max hours = 12 (720 minutes), worked should be 660 mins
    const workedUncapped = cappedWorkedMinutes(
      checkIn,
      checkOut,
      12,
      breakMinutes,
    );
    expect(workedUncapped).toBe(660);
  });

  it("totalBreakMinutes accurately sums ended breaks and running breaks up to endRef", () => {
    const breaks = [
      {
        id: "b-1",
        session_id: "s-1",
        employee_id: "e-1",
        kind: "lunch" as const,
        started_at: "2026-09-23T13:00:00+05:30",
        ended_at: "2026-09-23T13:45:00+05:30",
        minutes: 45,
        note: null,
      },
      {
        id: "b-2",
        session_id: "s-1",
        employee_id: "e-1",
        kind: "break" as const,
        started_at: "2026-09-23T16:00:00+05:30",
        ended_at: null,
        minutes: null,
        note: null,
      },
    ];

    // Reference time: 16:20 IST (so running break b-2 is 20 minutes)
    const endRef = "2026-09-23T16:20:00+05:30";
    const total = totalBreakMinutes(breaks, endRef);
    expect(total).toBe(65); // 45 + 20
  });

  it("server-side clock actions: break management and checkout enforce session state and caps", async () => {
    const {
      checkInWorkSessionCore,
      startWorkBreakCore,
      endWorkBreakCore,
      checkOutWorkSessionCore,
    } = await import("@/lib/worktime.functions");

    const db = new InMemoryTestDatabase();
    const client = db.createClient();

    await client.from("work_shift_settings").insert({
      id: 1,
      start_time: "09:30:00",
      end_time: "18:30:00",
      checkin_grace_minutes: 30,
      checkout_grace_minutes: 60,
      max_daily_hours: 8,
    });

    const emp = {
      id: "00000000-0000-0000-0000-000000000099",
      active: true,
      offboarding_status: "active",
      last_working_day: null,
      exit_date: null,
    };

    const date = "2026-09-23";

    // 1. Starting a break before check-in throws
    await expect(
      startWorkBreakCore(client, emp, "break", null, date),
    ).rejects.toThrow("Log in before starting a break.");

    // 2. Check in at 09:00
    const checkInTime = "2026-09-23T09:00:00.000Z";
    const checkInRes = await checkInWorkSessionCore(
      client,
      emp,
      "office",
      date,
      checkInTime,
    );
    expect(checkInRes.ok).toBe(true);

    // 3. Start a break
    const startBreakTime = "2026-09-23T13:00:00.000Z";
    const breakRes = await startWorkBreakCore(
      client,
      emp,
      "lunch",
      "Eating lunch",
      date,
      startBreakTime,
    );
    expect(breakRes.ok).toBe(true);

    // 4. Starting a second break while one is running throws
    await expect(
      startWorkBreakCore(client, emp, "break", null, date),
    ).rejects.toThrow("A break is already running.");

    // 5. End the break (45 minutes later)
    const endBreakTime = "2026-09-23T13:45:00.000Z";
    const endBreakRes = await endWorkBreakCore(client, emp, date, endBreakTime);
    expect(endBreakRes.ok).toBe(true);
    expect(endBreakRes.minutes).toBe(45);
    expect(endBreakRes.breakTotal).toBe(45);

    // 6. Ending break when none is running throws
    await expect(endWorkBreakCore(client, emp, date)).rejects.toThrow(
      "No break is running.",
    );

    // 7. Check out at 18:30 (9.5 hours later)
    const checkOutTime = "2026-09-23T18:30:00.000Z";
    const checkOutRes = await checkOutWorkSessionCore(
      client,
      emp,
      date,
      checkOutTime,
    );
    expect(checkOutRes.ok).toBe(true);
    // Max hours is 8h (480 mins). Gross 570 - 45 = 525 mins, capped at 480 mins (8h)
    expect(checkOutRes.workedMinutes).toBe(480);

    // 8. Attempting to check out again throws
    await expect(
      checkOutWorkSessionCore(client, emp, date, checkOutTime),
    ).rejects.toThrow("Your day is already closed.");
  });
});
