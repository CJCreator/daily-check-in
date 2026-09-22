/**
 * Work session (check-in / check-out) helpers and queries.
 * All shift times are stored as plain clock times in the operational timezone (IST).
 */

import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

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
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as WorkSession | null;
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
      if (error) throw error;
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
      if (error) throw error;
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
      if (error) throw error;
      return (data ?? []) as unknown as WorkSession[];
    },
  });
}
