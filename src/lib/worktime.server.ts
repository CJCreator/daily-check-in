/**
 * Scheduled sweep for work sessions (hourly):
 *  - closes any open session whose shift ended more than the checkout grace period ago,
 *    on any day (yesterday's and older forgotten sessions included),
 *  - reminds people who have not logged in after the grace period,
 *  - reminds people who are still logged in after their shift end.
 */

import { notify } from "@/lib/notify.server";
import { addDaysIso, formatDateInIst } from "@/lib/timezone";
import { isArchivedStatus } from "@/lib/fnf";
import { holidaysForEmployee } from "@/lib/holidays";
import {
  DEFAULT_SHIFT,
  deriveWorkSession,
  getMajorityDateForSession,
  grossMinutes,
  istInstant,
  shiftEndFor,
  shortTime,
} from "@/lib/worktime";
import { dbError } from "@/lib/server-utils.server";

export { shiftEndFor, getMajorityDateForSession };

type Db = any;

/**
 * Raises the comp-off credit for a day once its worked minutes are known.
 * Uses the day's attendance code; a day with no code or a non-working code
 * raises nothing. Errors propagate to the caller.
 */
export async function creditCompOffForSession(
  db: Db,
  employeeId: string,
  date: string,
): Promise<void> {
  const { data: entry, error: entryErr } = await db
    .from("attendance_entries")
    .select("code_id")
    .eq("employee_id", employeeId)
    .eq("date", date)
    .maybeSingle();
  if (entryErr) throw dbError(entryErr, "Could not load attendance entry.");
  if (!entry?.code_id) return;

  const { data: code, error: codeErr } = await db
    .from("attendance_codes")
    .select("short_code")
    .eq("id", entry.code_id)
    .maybeSingle();
  if (codeErr) throw dbError(codeErr, "Could not load attendance codes.");
  if (!code?.short_code) return;

  const { data: session } = await db
    .from("work_sessions")
    .select("check_in_at, check_out_at")
    .eq("employee_id", employeeId)
    .eq("date", date)
    .order("punch_sequence", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { creditCompOffIfEligible } =
    await import("@/lib/leave-balance.server");
  await creditCompOffIfEligible(db, {
    employeeId,
    date,
    codeShortCode: code.short_code,
    checkInAt: session?.check_in_at,
    checkOutAt: session?.check_out_at,
  });
}

/** Statuses that mean the person is expected at work today. */
const PRESENT_CODES = new Set(["P", "WFH", "OD"]);

/**
 * True when a session is still open and its shift ended more than the checkout grace
 * period before `now`. The sweep closes these, whatever day the session belongs to.
 */
export function isWorkSessionStale(
  session: { date: string; check_out_at: string | null },
  shift: { start_time: string; end_time: string },
  checkoutGraceMinutes: number,
  now: Date,
): boolean {
  if (session.check_out_at) return false;
  const end = shiftEndFor(session.date, shift.start_time, shift.end_time);
  return now.getTime() >= end.getTime() + checkoutGraceMinutes * 60_000;
}

export type WorkSweepResult = {
  date: string;
  checkinReminders: number;
  checkoutReminders: number;
  autoCheckouts: number;
};

async function autoCheckOutSession(
  db: Db,
  session: any,
  _person: any,
  shiftEndTime: Date,
  maxDailyHours: number,
  now: Date,
): Promise<{ checkOutAt: Date; breakTotal: number; workedMinutes: number }> {
  const checkOutAt = new Date(
    Math.max(shiftEndTime.getTime(), new Date(session.check_in_at).getTime()),
  );

  const { data: breakRows } = await db
    .from("work_breaks")
    .select("*")
    .eq("session_id", session.id);
  const allBreaks = ((breakRows ?? []) as any[]).map((b) => {
    if (b.ended_at) return b;
    const ended = new Date(
      Math.max(
        new Date(b.started_at).getTime(),
        Math.min(checkOutAt.getTime(), now.getTime()),
      ),
    ).toISOString();
    return {
      ...b,
      ended_at: ended,
      minutes: grossMinutes(b.started_at, ended),
    };
  });
  for (const b of allBreaks) {
    const original = ((breakRows ?? []) as any[]).find((r) => r.id === b.id);
    if (original && !original.ended_at) {
      await db
        .from("work_breaks")
        .update({ ended_at: b.ended_at, minutes: b.minutes })
        .eq("id", b.id);
    }
  }
  const derived = deriveWorkSession(
    { ...session, check_out_at: checkOutAt.toISOString() },
    allBreaks as any,
    maxDailyHours,
    checkOutAt,
  );
  const breakTotal = derived.breakMinutes;
  const workedMinutes = derived.netMinutes;

  await db
    .from("work_sessions")
    .update({
      check_out_at: checkOutAt.toISOString(),
      auto_checked_out: true,
      break_minutes: breakTotal,
      worked_minutes: workedMinutes,
    })
    .eq("id", session.id);

  // Downgrade attendance_entries.code_id to 'INC' for unclosed sessions (Ticket 01)
  try {
    const { data: incCode } = await db
      .from("attendance_codes")
      .select("id")
      .eq("short_code", "INC")
      .maybeSingle();

    if (incCode?.id) {
      const { data: existingEntry } = await db
        .from("attendance_entries")
        .select("id")
        .eq("employee_id", session.employee_id)
        .eq("date", session.date)
        .maybeSingle();

      if (existingEntry) {
        await db
          .from("attendance_entries")
          .update({ code_id: incCode.id })
          .eq("id", existingEntry.id);
      } else {
        await db.from("attendance_entries").insert({
          employee_id: session.employee_id,
          date: session.date,
          code_id: incCode.id,
          approval_state: "approved",
        });
      }
    }
  } catch (err) {
    console.error(
      `Attendance entry downgrade to INC failed for employee ${session.employee_id} on ${session.date}:`,
      err,
    );
  }

  // The session is already closed above. A comp-off failure is logged and the sweep goes on.
  try {
    await creditCompOffForSession(db, session.employee_id, session.date);
  } catch (err) {
    console.error(
      `Comp-off credit failed after auto checkout for employee ${session.employee_id} on ${session.date}:`,
      err,
    );
  }

  return { checkOutAt, breakTotal, workedMinutes };
}

/**
 * Closes every open session, on any day, whose shift ended more than the checkout grace
 * period ago. Returns how many were closed.
 */
async function closeStaleWorkSessions(
  db: Db,
  settings: {
    start_time: string;
    end_time: string;
    checkout_grace_minutes: number;
    max_daily_hours: number;
  },
  date: string,
  now: Date,
): Promise<number> {
  const { data: openSessions } = await db
    .from("work_sessions")
    .select("*")
    .is("check_out_at", null)
    .lte("date", date);
  const open = (openSessions ?? []) as any[];
  if (open.length === 0) return 0;

  const { data: owners } = await db
    .from("employees")
    .select("id, user_id, shift_start_time, shift_end_time")
    .in("id", [...new Set(open.map((s) => s.employee_id as string))]);
  const ownerById = new Map(
    ((owners ?? []) as any[]).map((e) => [e.id as string, e]),
  );

  const notices: any[] = [];
  let closed = 0;
  for (const session of open) {
    const person = ownerById.get(session.employee_id);
    if (!person) continue;

    const shift = {
      start_time: person.shift_start_time || settings.start_time,
      end_time: person.shift_end_time || settings.end_time,
    };
    if (
      !isWorkSessionStale(session, shift, settings.checkout_grace_minutes, now)
    ) {
      continue;
    }

    const shiftEnd = shiftEndFor(
      session.date,
      shift.start_time,
      shift.end_time,
    );
    await autoCheckOutSession(
      db,
      session,
      person,
      shiftEnd,
      settings.max_daily_hours,
      now,
    );
    closed += 1;
    if (person.user_id) {
      notices.push({
        userId: person.user_id,
        type: "work_checkout_reminder",
        entityType: "work_session",
        entityId: `${person.id}:${session.date}`,
        message: `You were logged out automatically at ${shortTime(
          shift.end_time,
        )} (standard shift end) because no log out was recorded.`,
      });
    }
  }

  if (notices.length > 0) await notify(db, notices);
  return closed;
}

export async function sweepWorkSessions(
  db: Db,
  now = new Date(),
): Promise<WorkSweepResult> {
  const date = formatDateInIst(now);
  const result: WorkSweepResult = {
    date,
    checkinReminders: 0,
    checkoutReminders: 0,
    autoCheckouts: 0,
  };

  const { data: settingsRow } = await db
    .from("work_shift_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  const settings = {
    start_time: String(settingsRow?.start_time ?? DEFAULT_SHIFT.start_time),
    end_time: String(settingsRow?.end_time ?? DEFAULT_SHIFT.end_time),
    checkin_grace_minutes: Number(
      settingsRow?.checkin_grace_minutes ?? DEFAULT_SHIFT.checkin_grace_minutes,
    ),
    checkout_grace_minutes: Number(
      settingsRow?.checkout_grace_minutes ??
        DEFAULT_SHIFT.checkout_grace_minutes,
    ),
    max_daily_hours: Number(
      settingsRow?.max_daily_hours ?? DEFAULT_SHIFT.max_daily_hours,
    ),
  };

  // Runs before the holiday check so stale sessions are closed on company holidays too.
  result.autoCheckouts = await closeStaleWorkSessions(db, settings, date, now);

  // WP 6.8: a holiday for every location ends the run here; a location's own holiday
  // skips only the people at that location (below).
  const { data: holidayRows } = await db
    .from("company_holidays")
    .select("id, is_optional, location_id")
    .eq("date", date)
    .eq("is_optional", false);
  const dayHolidays = (holidayRows ?? []) as any[];
  if (dayHolidays.some((h) => !h.location_id)) return result;

  const { data: employees } = await db
    .from("employees")
    .select(
      "id, name, user_id, team_id, location_id, active, status, offboarding_status, shift_start_time, shift_end_time",
    )
    .eq("active", true);

  const people = ((employees ?? []) as any[]).filter(
    (e) =>
      e.user_id &&
      e.status === "active" &&
      !isArchivedStatus(e.offboarding_status) &&
      holidaysForEmployee(dayHolidays, e.location_id ?? null).length === 0,
  );
  if (people.length === 0) return result;

  const ids = people.map((p) => p.id as string);

  const yesterday = addDaysIso(date, -1);

  const [
    { data: entries },
    { data: codes },
    { data: sessions },
    { data: sentToday },
    { data: rules },
  ] = await Promise.all([
    db
      .from("attendance_entries")
      .select("employee_id, code_id, approval_state")
      .eq("date", date),
    db.from("attendance_codes").select("id, short_code"),
    db
      .from("work_sessions")
      .select("*")
      .in("date", [yesterday, date])
      .in("employee_id", ids),
    db
      .from("notifications")
      .select("type, related_entity_id")
      .in("type", ["work_checkin_reminder", "work_checkout_reminder"])
      .like("related_entity_id", `%:${date}`),
    db.from("salary_rules").select("*"),
  ]);

  const { buildSnapshot, ruleFor, isWeekOff } = await import("@/lib/payroll");
  const snapshot = buildSnapshot(
    ((rules ?? []) as any[]).map((r) => ({
      id: r.id,
      team_id: r.team_id,
      standard_days_per_period: r.standard_days_per_period,
      cl_monthly_allowance: r.cl_monthly_allowance,
      late_arrivals_per_lop: r.late_arrivals_per_lop,
      basic_percentage: r.basic_percentage,
      pt_amount: r.pt_amount,
      pt_threshold_gross: r.pt_threshold_gross,
      max_cl_carry_forward: r.max_cl_carry_forward,
      pf_rate_percentage: r.pf_rate_percentage,
      pf_wage_ceiling: r.pf_wage_ceiling,
      esi_rate_percentage: r.esi_rate_percentage,
      esi_wage_ceiling: r.esi_wage_ceiling,
      week_off_pattern: r.week_off_pattern ?? null,
      custom_week_off_days: Array.isArray(r.custom_week_off_days)
        ? r.custom_week_off_days.map((d: unknown) => Number(d))
        : null,
    })),
  );

  const codeById = new Map(
    ((codes ?? []) as any[]).map((c) => [
      c.id as string,
      c.short_code as string,
    ]),
  );
  const entryByEmployee = new Map(
    ((entries ?? []) as any[]).map((e) => [e.employee_id as string, e]),
  );
  const sessionMap = new Map(
    ((sessions ?? []) as any[]).map((s) => [`${s.employee_id}:${s.date}`, s]),
  );
  const alreadySent = new Set(
    ((sentToday ?? []) as any[]).map((n) => `${n.type}|${n.related_entity_id}`),
  );

  const checkinRows: any[] = [];
  const checkoutRows: any[] = [];

  for (const person of people) {
    const key = `${person.id}:${date}`;
    const startShift = person.shift_start_time || settings.start_time;
    const endShift = person.shift_end_time || settings.end_time;

    // Yesterday's session still open (inside its grace period, since stale ones are
    // closed above): remind to log out once the shift has ended.
    const yKey = `${person.id}:${yesterday}`;
    const ySession = sessionMap.get(yKey);
    if (ySession && !ySession.check_out_at) {
      const yEnd = shiftEndFor(yesterday, startShift, endShift);
      if (
        now.getTime() >= yEnd.getTime() &&
        !alreadySent.has(`work_checkout_reminder|${yKey}`)
      ) {
        checkoutRows.push({
          userId: person.user_id,
          type: "work_checkout_reminder",
          entityType: "work_session",
          entityId: yKey,
          message: `Your shift ended at ${shortTime(
            endShift,
          )} — remember to log out.`,
        });
        result.checkoutReminders += 1;
      }
    }

    const session = sessionMap.get(key);

    // Scheduled week-off and no session logged: skip reminders
    const empRule = ruleFor(snapshot, person.team_id ?? null);
    if (
      !session &&
      isWeekOff(date, empRule.week_off_pattern, empRule.custom_week_off_days)
    ) {
      continue;
    }

    const start = istInstant(date, startShift);
    const end = shiftEndFor(date, startShift, endShift);

    // On approved leave (anything that is not a present-at-work code) → skip entirely.
    const entry = entryByEmployee.get(person.id);
    const shortCode = entry ? codeById.get(entry.code_id) : undefined;
    const onLeave = !!shortCode && !PRESENT_CODES.has(shortCode);
    if (onLeave) continue;

    if (!session) {
      const dueAt = start.getTime() + settings.checkin_grace_minutes * 60_000;
      if (
        now.getTime() >= dueAt &&
        !alreadySent.has(`work_checkin_reminder|${key}`)
      ) {
        checkinRows.push({
          userId: person.user_id,
          type: "work_checkin_reminder",
          entityType: "work_session",
          entityId: key,
          message: `You haven't logged in today. Your shift started at ${shortTime(
            startShift,
          )}.`,
        });
        result.checkinReminders += 1;
      }
      continue;
    }

    if (session.check_out_at) continue;

    if (
      now.getTime() >= end.getTime() &&
      !alreadySent.has(`work_checkout_reminder|${key}`)
    ) {
      checkoutRows.push({
        userId: person.user_id,
        type: "work_checkout_reminder",
        entityType: "work_session",
        entityId: key,
        message: `Your shift ended at ${shortTime(
          endShift,
        )} — remember to log out.`,
      });
      result.checkoutReminders += 1;
    }
  }

  if (checkinRows.length > 0) await notify(db, checkinRows);
  if (checkoutRows.length > 0) await notify(db, checkoutRows);

  return result;
}
