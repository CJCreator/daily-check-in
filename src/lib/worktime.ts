/**
 * Work session (check-in / check-out) helpers and queries.
 * All shift times are stored as plain clock times in the operational timezone (IST).
 */

import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { summarize } from "@/lib/attendance";
import type { RuleParams } from "@/lib/payroll";
import { formatDateInIst } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";

export type ShiftSettings = {
  id: number;
  start_time: string;
  end_time: string;
  checkin_grace_minutes: number;
  checkout_grace_minutes: number;
  max_daily_hours: number;
};

export type WorkSession = {
  id: string;
  employee_id: string;
  date: string;
  check_in_at: string;
  check_out_at: string | null;
  auto_checked_out: boolean;
  worked_minutes: number | null;
  break_minutes: number | null;
  note: string | null;
  punch_sequence?: number;
  is_missing_punch?: boolean;
  exception_resolved?: boolean;
};

export type WorkSessionCorrection = {
  id: string;
  session_id: string;
  requested_check_in: string | null;
  requested_check_out: string | null;
  requested_break_minutes: number | null;
  reason: string;
  requested_by: string;
  approver_id: string | null;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  resolved_at: string | null;
};

export type WorkPattern = {
  id: string;
  employee_id: string;
  pattern_type:
    "standard" | "compressed_4x10" | "compressed_9_80" | "flex_core" | "custom";
  config: Record<string, unknown>;
  effective_from: string;
  effective_to: string | null;
  created_at: string;
};

export type BreakKind = "break" | "lunch";

export type WorkBreak = {
  id: string;
  session_id: string;
  employee_id: string;
  kind: BreakKind;
  started_at: string;
  ended_at: string | null;
  minutes: number | null;
  note: string | null;
};

export const BREAK_LABEL: Record<BreakKind, string> = {
  break: "Break",
  lunch: "Lunch",
};

export const DEFAULT_SHIFT: ShiftSettings = {
  id: 1,
  start_time: "09:30:00",
  end_time: "18:30:00",
  checkin_grace_minutes: 30,
  checkout_grace_minutes: 60,
  max_daily_hours: 10,
};

/** "09:30:00" → "09:30" */
export function shortTime(t: string | null | undefined): string {
  if (!t) return "—";
  return t.slice(0, 5);
}

/** Per-employee override wins over the organization default. */
export function effectiveShift(
  employee:
    | { shift_start_time?: string | null; shift_end_time?: string | null }
    | null
    | undefined,
  settings: ShiftSettings,
): { start: string; end: string } {
  return {
    start: employee?.shift_start_time || settings.start_time,
    end: employee?.shift_end_time || settings.end_time,
  };
}

/** Absolute instant of a clock time on an IST calendar day. */
export function istInstant(date: string, time: string): Date {
  return new Date(`${date}T${shortTime(time)}:00+05:30`);
}

/** Gross minutes between check-in and check-out (no cap, no breaks removed). */
export function grossMinutes(
  checkInAt: string | Date,
  checkOutAt: string | Date,
): number {
  const start = new Date(checkInAt).getTime();
  const end = new Date(checkOutAt).getTime();
  if (!isFinite(start) || !isFinite(end) || end <= start) return 0;
  return Math.floor((end - start) / 60000);
}

/** Total break/lunch minutes, counting any break still running up to `now`. */
export function totalBreakMinutes(
  breaks: WorkBreak[],
  now: string | Date = new Date(),
): number {
  return breaks.reduce((sum, b) => {
    if (b.ended_at)
      return sum + (b.minutes ?? grossMinutes(b.started_at, b.ended_at));
    return sum + grossMinutes(b.started_at, now);
  }, 0);
}

/**
 * Minutes actually worked: time between check-in and check-out, minus breaks
 * and lunch, capped at the daily maximum.
 */
export function cappedWorkedMinutes(
  checkInAt: string | Date,
  checkOutAt: string | Date,
  maxDailyHours: number,
  breakMinutes = 0,
): number {
  const net = grossMinutes(checkInAt, checkOutAt) - Math.max(0, breakMinutes);
  if (net <= 0) return 0;
  return Math.min(net, Math.round(maxDailyHours * 60));
}

export type DerivedWorkSession = {
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  isOpen: boolean;
  isComplete: boolean;
  endAt: string | Date;
  majorityDate: string;
  minutesByDate: Record<string, number>;
  isCrossMidnight: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * End of a shift that starts on `date`. An end at or before the start means the shift
 * runs past midnight, so it ends on the next calendar day.
 * Attaches majority attribution date and worked minutes by calendar date (Ticket 06 / ADR 0031).
 */
export function shiftEndFor(
  date: string,
  startTime: string,
  endTime: string,
): Date & {
  majorityDate: string;
  minutesByDate: Record<string, number>;
  isCrossMidnight: boolean;
} {
  const start = istInstant(date, startTime);
  const end = istInstant(date, endTime);
  const isPastMidnight = end.getTime() <= start.getTime();
  const shiftEndDate = isPastMidnight ? new Date(end.getTime() + DAY_MS) : end;

  const breakdown = getMajorityDateForSession(start, shiftEndDate, date);
  const res = shiftEndDate as Date & {
    majorityDate: string;
    minutesByDate: Record<string, number>;
    isCrossMidnight: boolean;
  };
  res.majorityDate = breakdown.majorityDate;
  res.minutesByDate = breakdown.minutesByDate;
  res.isCrossMidnight = breakdown.isCrossMidnight;
  return res;
}

/**
 * Determines worked minutes breakdown per calendar date and majority attribution date (IST).
 * Cross-midnight shifts are attributed to whichever calendar date contains >50% of worked hours (Ticket 06 / ADR 0031).
 */
export function getMajorityDateForSession(
  checkInAt: string | Date,
  checkOutAt: string | Date,
  fallbackDate?: string,
): {
  majorityDate: string;
  startDate: string;
  endDate: string;
  startMinutes: number;
  endMinutes: number;
  minutesByDate: Record<string, number>;
  isCrossMidnight: boolean;
} {
  const inDate = new Date(checkInAt);
  const outDate = new Date(checkOutAt);

  if (
    isNaN(inDate.getTime()) ||
    isNaN(outDate.getTime()) ||
    outDate <= inDate
  ) {
    const d =
      fallbackDate ?? (isNaN(inDate.getTime()) ? "" : formatDateInIst(inDate));
    return {
      majorityDate: d,
      startDate: d,
      endDate: d,
      startMinutes: 0,
      endMinutes: 0,
      minutesByDate: d ? { [d]: 0 } : {},
      isCrossMidnight: false,
    };
  }

  const startDate = formatDateInIst(inDate);
  const endDate = formatDateInIst(outDate);

  if (startDate === endDate) {
    const mins = Math.max(
      0,
      Math.floor((outDate.getTime() - inDate.getTime()) / 60000),
    );
    return {
      majorityDate: startDate,
      startDate,
      endDate,
      startMinutes: mins,
      endMinutes: 0,
      minutesByDate: { [startDate]: mins },
      isCrossMidnight: false,
    };
  }

  // Cross-midnight in IST: midnight is at 00:00:00 IST on endDate
  const midnightMs = new Date(`${endDate}T00:00:00+05:30`).getTime();
  const startMs = inDate.getTime();
  const endMs = outDate.getTime();

  const startMinutes = Math.max(0, Math.floor((midnightMs - startMs) / 60000));
  const endMinutes = Math.max(0, Math.floor((endMs - midnightMs) / 60000));
  const minutesByDate: Record<string, number> = {
    [startDate]: startMinutes,
    [endDate]: endMinutes,
  };

  // Attributed to the date containing the majority (>50%) of worked hours
  const majorityDate = endMinutes > startMinutes ? endDate : startDate;

  return {
    majorityDate,
    startDate,
    endDate,
    startMinutes,
    endMinutes,
    minutesByDate,
    isCrossMidnight: true,
  };
}

/**
 * Returns the calendar date to which a work session belongs for reporting,
 * overtime and comp-off evaluation.
 */
export function attributionDateForSession(session: {
  date: string;
  check_in_at: string | Date;
  check_out_at?: string | Date | null;
}): string {
  if (!session.check_in_at || !session.check_out_at) return session.date;
  return getMajorityDateForSession(
    session.check_in_at,
    session.check_out_at,
    session.date,
  ).majorityDate;
}

/**
 * One derivation for every screen that shows a Work Session's hours. A closed
 * session trusts its stored net minutes; an open one is capped live.
 */
export function deriveWorkSession(
  session: WorkSession,
  breaks: WorkBreak[] = [],
  maxDailyHours = DEFAULT_SHIFT.max_daily_hours,
  now: string | Date = new Date(),
): DerivedWorkSession {
  const endAt = session.check_out_at ?? now;
  const liveBreakMinutes = totalBreakMinutes(breaks, endAt);
  const complete = Boolean(session.check_out_at);
  const totalBreak =
    complete && session.break_minutes != null
      ? session.break_minutes
      : liveBreakMinutes;
  const totalNet =
    complete && session.worked_minutes != null
      ? Math.max(0, session.worked_minutes)
      : cappedWorkedMinutes(
          session.check_in_at,
          endAt,
          maxDailyHours,
          liveBreakMinutes,
        );

  const breakdown = getMajorityDateForSession(
    session.check_in_at,
    endAt,
    session.date,
  );

  let minutesByDate: Record<string, number>;
  if (breakdown.isCrossMidnight) {
    const grossTotal = breakdown.startMinutes + breakdown.endMinutes;
    if (grossTotal > 0) {
      const netPre = Math.round(
        (totalNet * breakdown.startMinutes) / grossTotal,
      );
      const netPost = Math.max(0, totalNet - netPre);
      minutesByDate = {
        [breakdown.startDate]: netPre,
        [breakdown.endDate]: netPost,
      };
    } else {
      minutesByDate = { [breakdown.majorityDate]: totalNet };
    }
  } else {
    minutesByDate = { [breakdown.majorityDate]: totalNet };
  }

  return {
    grossMinutes: grossMinutes(session.check_in_at, endAt),
    endAt,
    isOpen: !complete,
    isComplete: complete,
    breakMinutes: totalBreak,
    netMinutes: totalNet,
    majorityDate: breakdown.majorityDate,
    minutesByDate,
    isCrossMidnight: breakdown.isCrossMidnight,
  };
}

/** 512 → "8h 32m" */
export function formatMinutes(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return "0h 00m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/** Clock time of day (HH:MM) in IST for an instant. */
export function istClock(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export const shiftSettingsQuery = queryOptions({
  queryKey: ["work-shift-settings"],
  queryFn: async (): Promise<ShiftSettings> => {
    const { data, error } = await supabase
      .from("work_shift_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error || !data) return DEFAULT_SHIFT;
    return {
      id: 1,
      start_time: String(data.start_time),
      end_time: String(data.end_time),
      checkin_grace_minutes: Number(data.checkin_grace_minutes),
      checkout_grace_minutes: Number(data.checkout_grace_minutes),
      max_daily_hours: Number(data.max_daily_hours),
    };
  },
});

/**
 * One employee's own session on a day. Preferred over `workSessionsQuery` for
 * screens that only need the viewer's shift (AppShell badge, home cockpit,
 * work clock): the day-wide query returns every session the viewer can see,
 * which for managers and HR is the whole roster.
 */
export function myWorkSessionQuery(date: string, employeeId?: string | null) {
  return queryOptions({
    queryKey: ["work-sessions", "employee", employeeId ?? "none", date],
    enabled: !!employeeId,
    queryFn: async (): Promise<WorkSession | null> => {
      if (!employeeId) return null;
      const { data, error } = await supabase
        .from("work_sessions")
        .select("*")
        .eq("employee_id", employeeId)
        .eq("date", date)
        .order("check_in_at", { ascending: false });
      if (error) throw dbError(error, "Could not load work sessions.");
      return (data?.[0] ?? null) as unknown as WorkSession | null;
    },
  });
}

/** The current employee's session for one day (at most one, see migration 0079). */
export function myWorkSessionsQuery(date: string, employeeId?: string | null) {
  return queryOptions({
    queryKey: ["work-sessions-all", "employee", employeeId ?? "none", date],
    enabled: !!employeeId,
    queryFn: async (): Promise<WorkSession[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("work_sessions")
        .select("*")
        .eq("employee_id", employeeId)
        .eq("date", date)
        .order("check_in_at", { ascending: true });
      if (error) throw dbError(error, "Could not load work sessions.");
      return (data ?? []) as unknown as WorkSession[];
    },
  });
}

/** Every work session on one day the viewer is allowed to see. */
export function workSessionsQuery(date: string) {
  return queryOptions({
    queryKey: ["work-sessions", date],
    queryFn: async (): Promise<WorkSession[]> => {
      const { data, error } = await supabase
        .from("work_sessions")
        .select("*")
        .eq("date", date);
      if (error) throw dbError(error, "Could not load work sessions.");
      return (data ?? []) as unknown as WorkSession[];
    },
  });
}

/** Break and lunch entries for the sessions of one day. */
export function workBreaksQuery(date: string, sessionIds: string[]) {
  return queryOptions({
    queryKey: ["work-breaks", date, [...sessionIds].sort().join(",")],
    enabled: sessionIds.length > 0,
    queryFn: async (): Promise<WorkBreak[]> => {
      if (sessionIds.length === 0) return [];
      const { data, error } = await supabase
        .from("work_breaks")
        .select("*")
        .in("session_id", sessionIds)
        .order("started_at");
      if (error) throw dbError(error, "Could not load work breaks.");
      return (data ?? []) as unknown as WorkBreak[];
    },
  });
}

/** One employee's sessions across a date range (month view / totals). */
export function employeeWorkSessionsQuery(
  employeeId: string | null | undefined,
  from: string,
  to: string,
) {
  return queryOptions({
    queryKey: ["work-sessions", "employee", employeeId ?? "none", from, to],
    queryFn: async (): Promise<WorkSession[]> => {
      if (!employeeId) return [];
      const { data, error } = await supabase
        .from("work_sessions")
        .select("*")
        .eq("employee_id", employeeId)
        .gte("date", from)
        .lte("date", to)
        .order("date", { ascending: false });
      if (error) throw dbError(error, "Could not load work sessions.");
      return (data ?? []) as unknown as WorkSession[];
    },
  });
}

/**
 * Apply rounding rules configured in salary rules to raw worked minutes.
 */
export function applyRounding(
  minutes: number,
  rule?: {
    rounding_rule?: string | null;
    rounding_threshold_minutes?: number | null;
  },
): number {
  if (minutes <= 0) return 0;
  const roundingRule = rule?.rounding_rule ?? "quarter_nearest";
  const threshold = rule?.rounding_threshold_minutes ?? 15;

  switch (roundingRule) {
    case "none":
      return minutes;
    case "quarter_nearest":
      return Math.round(minutes / 15) * 15;
    case "quarter_up": {
      const remainder = minutes % 15;
      if (remainder === 0) return minutes;
      return remainder >= (threshold < 15 && threshold > 0 ? threshold : 8)
        ? Math.ceil(minutes / 15) * 15
        : Math.floor(minutes / 15) * 15;
    }
    case "quarter_down":
      return Math.floor(minutes / 15) * 15;
    case "five_min":
      return Math.round(minutes / 5) * 5;
    case "six_min":
      return Math.round(minutes / 6) * 6;
    case "ten_min":
      return Math.round(minutes / 10) * 10;
    default:
      return Math.round(minutes / 15) * 15;
  }
}

/**
 * Calculate net worked minutes for a set of sessions on one calendar day,
 * applying daily rounding rule.
 */
export function computeDailyWorkedMinutes(
  sessions: WorkSession[],
  rule?: Partial<RuleParams>,
): number {
  if (!sessions || sessions.length === 0) return 0;

  let totalNetMinutes = 0;
  for (const s of sessions) {
    if (s.worked_minutes !== null && s.worked_minutes !== undefined) {
      totalNetMinutes += Math.max(0, s.worked_minutes);
    } else if (s.check_in_at && s.check_out_at) {
      const gross = grossMinutes(s.check_in_at, s.check_out_at);
      const net = Math.max(0, gross - (s.break_minutes ?? 0));
      totalNetMinutes += net;
    }
  }

  return applyRounding(totalNetMinutes, rule);
}

/**
 * Calculate night shift minutes for an interval overlapping with the operational night window (IST).
 */
export function computeNightMinutesForInterval(
  startStr: string,
  endStr: string,
  nightStartStr = "22:00:00",
  nightEndStr = "06:00:00",
): number {
  const start = new Date(startStr).getTime();
  const end = new Date(endStr).getTime();
  if (isNaN(start) || isNaN(end) || end <= start) return 0;

  const startHour = parseInt(nightStartStr.slice(0, 2), 10);
  const endHour = parseInt(nightEndStr.slice(0, 2), 10);

  // IST offset: +5h30m = 19,800,000 ms
  const IST_OFFSET_MS = (5 * 60 + 30) * 60000;

  let nightMinutes = 0;
  for (let t = start; t < end; t += 60000) {
    const istTime = new Date(t + IST_OFFSET_MS);
    const hour = istTime.getUTCHours();
    const isNight =
      startHour > endHour
        ? hour >= startHour || hour < endHour
        : hour >= startHour && hour < endHour;
    if (isNight) {
      nightMinutes++;
    }
  }
  return nightMinutes;
}

/**
 * Computes regular hours, overtime hours, and night hours across a range of sessions.
 */
export function computeOvertimeAndNightHours(
  sessions: WorkSession[],
  rule?: Partial<RuleParams>,
): {
  regularHours: number;
  overtimeHours: number;
  nightHours: number;
  dailyBreakdown: Record<
    string,
    { regular: number; ot: number; night: number; workedMinutes: number }
  >;
} {
  const dailyThreshold = rule?.ot_daily_threshold_hours ?? 9.0;
  const weeklyThreshold = rule?.ot_weekly_threshold_hours ?? 48.0;
  const nightStart = rule?.night_shift_start ?? "22:00:00";
  const nightEnd = rule?.night_shift_end ?? "06:00:00";

  const sessionsByDate = new Map<string, WorkSession[]>();
  for (const s of sessions) {
    const targetDate = attributionDateForSession(s);
    const list = sessionsByDate.get(targetDate) ?? [];
    list.push(s);
    sessionsByDate.set(targetDate, list);
  }

  const sortedDates = Array.from(sessionsByDate.keys()).sort();
  const dailyBreakdown: Record<
    string,
    { regular: number; ot: number; night: number; workedMinutes: number }
  > = {};

  let totalDailyRegularHours = 0;
  let totalDailyOtHours = 0;
  let totalNightHours = 0;

  const weeklyBuckets = new Map<string, number>();

  for (const dateStr of sortedDates) {
    const daySessions = sessionsByDate.get(dateStr) ?? [];
    const roundedMinutes = computeDailyWorkedMinutes(daySessions, rule);
    const dayWorkedHours = Math.round((roundedMinutes / 60) * 100) / 100;

    const regularHours = Math.min(dayWorkedHours, dailyThreshold);
    const dailyOtHours = Math.max(0, dayWorkedHours - dailyThreshold);

    let dayNightMinutes = 0;
    for (const s of daySessions) {
      if (s.check_in_at && s.check_out_at) {
        dayNightMinutes += computeNightMinutesForInterval(
          s.check_in_at,
          s.check_out_at,
          nightStart,
          nightEnd,
        );
      }
    }
    const nightHours = Math.round((dayNightMinutes / 60) * 100) / 100;

    dailyBreakdown[dateStr] = {
      regular: Math.round(regularHours * 100) / 100,
      ot: Math.round(dailyOtHours * 100) / 100,
      night: nightHours,
      workedMinutes: roundedMinutes,
    };

    totalDailyRegularHours += regularHours;
    totalDailyOtHours += dailyOtHours;
    totalNightHours += nightHours;

    const d = new Date(dateStr + "T00:00:00Z");
    const dayOfWeek = (d.getUTCDay() + 6) % 7;
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - dayOfWeek);
    const weekKey = monday.toISOString().slice(0, 10);

    const currentWeekRegular = weeklyBuckets.get(weekKey) ?? 0;
    weeklyBuckets.set(weekKey, currentWeekRegular + regularHours);
  }

  let weeklyOtExcess = 0;
  for (const [, weekRegularHours] of weeklyBuckets.entries()) {
    if (weekRegularHours > weeklyThreshold) {
      weeklyOtExcess += weekRegularHours - weeklyThreshold;
    }
  }

  const finalRegularHours = Math.max(
    0,
    Math.round((totalDailyRegularHours - weeklyOtExcess) * 100) / 100,
  );
  const finalOtHours =
    Math.round((totalDailyOtHours + weeklyOtExcess) * 100) / 100;
  const finalNightHours = Math.round(totalNightHours * 100) / 100;

  return {
    regularHours: finalRegularHours,
    overtimeHours: finalOtHours,
    nightHours: finalNightHours,
    dailyBreakdown,
  };
}

/** Overtime hours a work day produced, waiting for (or holding) a manager's decision. */
export type DailyOvertime = {
  /** The day the hours belong to (the session's attribution date, IST). */
  date: string;
  /** Overtime hours on this day: daily excess plus any weekly excess that fell on this day. */
  hours: number;
  /** Net worked minutes on this day after rounding, from sessions that count. */
  workedMinutes: number;
};

/** The Monday (ISO date) of the week a date falls in. */
export function weekStartOf(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00Z");
  const dayOfWeek = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dayOfWeek);
  return d.toISOString().slice(0, 10);
}

/**
 * Overtime Allowance candidates, one per day (CONTEXT.md: only manager-approved hours are paid).
 *
 * - Sessions that were checked out automatically never produce overtime, and they do not count
 *   towards the weekly total either. Open sessions (no check-out yet) are ignored.
 * - Daily excess: worked hours above the daily threshold on that day.
 * - Weekly excess: the regular (non-daily-overtime) hours of a Monday-to-Sunday week are added up
 *   day by day in date order; the hours that take the running total above the weekly threshold
 *   are overtime on the day they were worked. A day's figure therefore only depends on that day
 *   and earlier days of the same week, so pass the sessions from the Monday of the first week.
 *
 * The total over a whole set of sessions equals `computeOvertimeAndNightHours(...).overtimeHours`
 * for the same sessions with the automatic check-outs removed.
 */
export function overtimeByDay(
  sessions: WorkSession[],
  rule?: Partial<RuleParams>,
): DailyOvertime[] {
  const dailyThreshold = rule?.ot_daily_threshold_hours ?? 9.0;
  const weeklyThreshold = rule?.ot_weekly_threshold_hours ?? 48.0;
  const r2 = (n: number) => Math.round(n * 100) / 100;

  const sessionsByDate = new Map<string, WorkSession[]>();
  for (const s of sessions) {
    if (s.auto_checked_out === true) continue;
    if (!s.check_out_at) continue;
    const targetDate = attributionDateForSession(s);
    const list = sessionsByDate.get(targetDate) ?? [];
    list.push(s);
    sessionsByDate.set(targetDate, list);
  }

  const out: DailyOvertime[] = [];
  const weeklyRegular = new Map<string, number>();
  for (const date of Array.from(sessionsByDate.keys()).sort()) {
    const roundedMinutes = computeDailyWorkedMinutes(
      sessionsByDate.get(date) ?? [],
      rule,
    );
    const dayHours = r2(roundedMinutes / 60);
    const regular = Math.min(dayHours, dailyThreshold);
    const dailyOt = Math.max(0, dayHours - dailyThreshold);

    const week = weekStartOf(date);
    const before = weeklyRegular.get(week) ?? 0;
    const after = before + regular;
    weeklyRegular.set(week, after);
    const weeklyOt =
      Math.max(0, after - weeklyThreshold) -
      Math.max(0, before - weeklyThreshold);

    const hours = r2(dailyOt + weeklyOt);
    if (hours > 0) out.push({ date, hours, workedMinutes: roundedMinutes });
  }
  return out;
}

/**
 * Flags discrepancies between hour-level work sessions and day-level attendance entries.
 */
export function reconcileWorkSessionsAndAttendance(
  sessions: WorkSession[],
  attendanceEntries: Array<{ date: string; code: string }>,
  rule?: Partial<RuleParams>,
): Array<{
  date: string;
  expectedCode: string;
  actualCode: string;
  reason?: string;
}> {
  const sessionsByDate = new Map<string, WorkSession[]>();
  for (const s of sessions) {
    const targetDate = attributionDateForSession(s);
    const list = sessionsByDate.get(targetDate) ?? [];
    list.push(s);
    sessionsByDate.set(targetDate, list);
  }

  const entriesByDate = new Map<string, string>();
  for (const e of attendanceEntries) {
    entriesByDate.set(e.date, e.code);
  }

  const allDates = new Set([...sessionsByDate.keys(), ...entriesByDate.keys()]);
  const mismatches: Array<{
    date: string;
    expectedCode: string;
    actualCode: string;
    reason?: string;
  }> = [];

  for (const date of Array.from(allDates).sort()) {
    const actualCode = entriesByDate.get(date) ?? "NONE";
    const daySessions = sessionsByDate.get(date) ?? [];
    const workedMinutes = computeDailyWorkedMinutes(daySessions, rule);
    const workedHours = workedMinutes / 60;

    let derivedCode: string;
    if (workedHours >= 6.75) {
      derivedCode = "P";
    } else if (workedHours >= 4.0) {
      derivedCode = "HCL";
    } else if (workedHours > 0) {
      derivedCode = "P";
    } else {
      derivedCode = "ABS";
    }

    if (workedHours === 0 && (actualCode === "P" || actualCode === "HCL")) {
      mismatches.push({
        date,
        expectedCode: "ABS",
        actualCode,
        reason: "Attendance marked present but 0 work hours recorded.",
      });
    } else if (
      workedHours >= 4.0 &&
      (actualCode === "ABS" || actualCode === "NONE")
    ) {
      mismatches.push({
        date,
        expectedCode: derivedCode,
        actualCode,
        reason: `${workedHours} hours worked but marked absent/unmarked.`,
      });
    }
  }

  return mismatches;
}

export type TimekeepingSummary = {
  attendanceSummary?: ReturnType<typeof summarize>;
  approvedCodes: string[];
  regularHours: number;
  overtimeHours: number;
  nightHours: number;
  scheduledHours: number;
  leaveUsed: Record<string, number>;
  leaveBalances: Record<string, number>;
  mismatches: Array<{
    date: string;
    expectedCode: string;
    actualCode: string;
    reason?: string;
  }>;
  periodStart: string;
  periodEnd: string;
  workingDaysInPeriod: number;
  calendarDaysInPeriod: number;
  dailyBreakdown?: Record<
    string,
    { regular: number; ot: number; night: number; workedMinutes: number }
  >;
};

/**
 * Aggregates all timekeeping metrics for a given employee and period to feed payroll.
 */
export function getTimekeepingSummary(params: {
  employeeId?: string;
  sessions: WorkSession[];
  attendanceEntries: Array<{ date: string; code: string }>;
  periodStart: string;
  periodEnd: string;
  rule?: Partial<RuleParams>;
  leaveBalances?: Record<string, number>;
  scheduledHoursPerDay?: number;
}): TimekeepingSummary {
  const {
    sessions,
    attendanceEntries,
    periodStart,
    periodEnd,
    rule,
    leaveBalances = {},
    scheduledHoursPerDay = 8,
  } = params;

  const codes = attendanceEntries.map((e) => e.code);
  const attendanceSummary = summarize(codes);

  const { regularHours, overtimeHours, nightHours, dailyBreakdown } =
    computeOvertimeAndNightHours(sessions, rule);

  const mismatches = reconcileWorkSessionsAndAttendance(
    sessions,
    attendanceEntries,
    rule,
  );

  const leaveUsed: Record<string, number> = {};
  for (const entry of attendanceEntries) {
    if (["CL", "SL", "AL", "UL", "HCL"].includes(entry.code)) {
      const weight = entry.code === "HCL" ? 0.5 : 1.0;
      leaveUsed[entry.code] = (leaveUsed[entry.code] ?? 0) + weight;
    }
  }

  const startD = new Date(periodStart + "T00:00:00Z");
  const endD = new Date(periodEnd + "T00:00:00Z");
  const calendarDaysInPeriod = Math.max(
    1,
    Math.round((endD.getTime() - startD.getTime()) / 86400000) + 1,
  );

  const workingDaysInPeriod = attendanceEntries.filter(
    (e) => !["WO"].includes(e.code),
  ).length;

  const scheduledHours = workingDaysInPeriod * scheduledHoursPerDay;

  return {
    attendanceSummary,
    approvedCodes: codes,
    regularHours,
    overtimeHours,
    nightHours,
    scheduledHours,
    leaveUsed,
    leaveBalances,
    mismatches,
    periodStart,
    periodEnd,
    workingDaysInPeriod,
    calendarDaysInPeriod,
    dailyBreakdown,
  };
}
