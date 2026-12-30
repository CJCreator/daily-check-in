/**
 * Scheduled sweep for work sessions (hourly):
 *  - closes any open session whose shift ended more than the checkout grace period ago,
 *    on any day (yesterday's and older forgotten sessions included); each such day becomes an
 *    Unconfirmed Day (is_missing_punch) and the employee and their manager are told,
 *  - reminds people who have not logged in after the grace period,
 *  - reminds people who are still logged in after their shift end.
 */

import { hasPermission, type UserClient } from "@/lib/authz.server";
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
import { fetchAll } from "@/lib/fetch-all";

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

  const { data: session, error: sessionErr } = await db
    .from("work_sessions")
    .select("check_in_at, check_out_at")
    .eq("employee_id", employeeId)
    .eq("date", date)
    .order("punch_sequence", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (sessionErr) throw dbError(sessionErr, "Could not load the work session.");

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

type WorkSweepResult = {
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

  const { data: breakRows, error: breakReadErr } = await db
    .from("work_breaks")
    .select("*")
    .eq("session_id", session.id);
  if (breakReadErr) throw dbError(breakReadErr, "Could not load the breaks.");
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
      const { error: breakErr } = await db
        .from("work_breaks")
        .update({ ended_at: b.ended_at, minutes: b.minutes })
        .eq("id", b.id);
      if (breakErr) throw dbError(breakErr, "Could not close a break.");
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

  // Unconfirmed Day: the day is neither paid nor docked until the manager confirms it. The
  // attendance entry is left as it is; payroll refuses to finalize while the flag is still set.
  // `is_missing_punch` exists since migration 0049, so this works before and after 0132.
  const { error: closeErr } = await db
    .from("work_sessions")
    .update({
      check_out_at: checkOutAt.toISOString(),
      auto_checked_out: true,
      is_missing_punch: true,
      break_minutes: breakTotal,
      worked_minutes: workedMinutes,
    })
    .eq("id", session.id);
  if (closeErr) throw dbError(closeErr, "Could not close the work session.");

  // No comp-off credit here: the day is not confirmed yet. Confirming it as worked credits it.
  return { checkOutAt, breakTotal, workedMinutes };
}

/* ------------------------------------------------------------------ Unconfirmed Day */

type UnconfirmedOutcome = "worked" | "absent";

export type UnconfirmedDay = {
  sessionId: string;
  employeeId: string;
  employeeName: string;
  date: string;
  checkInAt: string;
  checkOutAt: string | null;
};

type ConfirmUnconfirmedDayInput = {
  sessionId: string;
  outcome: UnconfirmedOutcome;
  /** Only for "worked"; defaults to the recorded check-in. */
  checkInTime: string | null;
  checkOutTime: string | null;
  note: string | null;
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function parseConfirmUnconfirmedDayInput(
  input: unknown,
): ConfirmUnconfirmedDayInput {
  const raw = (input ?? {}) as {
    sessionId?: unknown;
    outcome?: unknown;
    checkInTime?: unknown;
    checkOutTime?: unknown;
    note?: unknown;
  };
  const sessionId = String(raw.sessionId ?? "").trim();
  if (!sessionId || sessionId.length > 60) throw new Error("Missing day.");
  const outcome = String(raw.outcome ?? "");
  if (outcome !== "worked" && outcome !== "absent")
    throw new Error("Choose whether the day was worked or absent.");
  const checkInTime = raw.checkInTime ? String(raw.checkInTime).trim() : "";
  const checkOutTime = raw.checkOutTime ? String(raw.checkOutTime).trim() : "";
  if (checkInTime && !HHMM.test(checkInTime))
    throw new Error("Enter the check-in time as HH:MM.");
  if (outcome === "worked") {
    if (!checkOutTime) throw new Error("Enter the actual check-out time.");
    if (!HHMM.test(checkOutTime))
      throw new Error("Enter the check-out time as HH:MM.");
  }
  const note = raw.note ? String(raw.note).trim().slice(0, 500) : "";
  if (outcome === "absent" && !note)
    throw new Error("Give a reason for marking the day absent.");
  return {
    sessionId,
    outcome,
    checkInTime: outcome === "worked" && checkInTime ? checkInTime : null,
    checkOutTime: outcome === "worked" ? checkOutTime : null,
    note: note || null,
  };
}

/**
 * The actual check-in and check-out instants for a day confirmed as worked. Times are IST on the
 * session's date; a check-out at or before the check-in is taken as the next morning (a shift that
 * crossed midnight). Returns an error message instead when the times cannot be right.
 */
export function confirmedTimes(params: {
  date: string;
  recordedCheckInAt: string;
  checkInTime: string | null;
  checkOutTime: string;
  now: Date;
}): { checkInAt: Date; checkOutAt: Date } | { error: string } {
  const checkInAt = params.checkInTime
    ? istInstant(params.date, params.checkInTime)
    : new Date(params.recordedCheckInAt);
  let checkOutAt = istInstant(params.date, params.checkOutTime);
  if (checkOutAt.getTime() <= checkInAt.getTime()) {
    checkOutAt = istInstant(addDaysIso(params.date, 1), params.checkOutTime);
  }
  if (checkOutAt.getTime() - checkInAt.getTime() > 24 * 60 * 60_000)
    return { error: "The check-out must be within 24 hours of the check-in." };
  if (checkOutAt.getTime() > params.now.getTime())
    return { error: "The check-out time cannot be in the future." };
  return { checkInAt, checkOutAt };
}

/**
 * Who may confirm an Unconfirmed Day: only someone with attendance.correct over the employee
 * (their manager or HR). Never the employee themself.
 */
export function confirmUnconfirmedDayError(params: {
  found: boolean;
  stillOpen: boolean;
  isSelf: boolean;
  mayCorrect: boolean;
  payrollLocked: boolean;
}): string | null {
  if (!params.found) return "This day was not found.";
  if (!params.stillOpen)
    return "This day was already confirmed. Reload to see the latest.";
  if (params.isSelf)
    return "Your manager confirms your unconfirmed days. Ask them to confirm this one.";
  if (!params.mayCorrect)
    return "You can confirm days only for people whose attendance you manage.";
  if (params.payrollLocked)
    return "This day is in a finalized or published payroll period, so it can no longer be changed.";
  return null;
}

export function formatIstDay(date: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(`${date}T12:00:00+05:30`));
}

export function unconfirmedDaysFinalizeError(
  days: { employeeName: string; date: string }[],
): string | null {
  if (days.length === 0) return null;
  const sorted = [...days].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.employeeName.localeCompare(b.employeeName),
  );
  const shown = sorted
    .slice(0, 20)
    .map((d) => `${d.employeeName} on ${formatIstDay(d.date)}`);
  const more = sorted.length > 20 ? `, and ${sorted.length - 20} more` : "";
  const noun = sorted.length === 1 ? "day still needs" : "days still need";
  return `${sorted.length} Unconfirmed ${noun} confirming in this period: ${shown.join(", ")}${more}. These people forgot to check out, so it is not yet known how the day counts. Ask each person's manager to confirm the day in Approvals, recalculate the run, then finalize.`;
}

export async function loadOpenUnconfirmedDays(
  db: Db,
  employeeIds: string[],
  from: string,
  to: string,
): Promise<{ sessionId: string; employeeId: string; date: string }[]> {
  if (employeeIds.length === 0) return [];
  const { data, error } = await db
    .from("work_sessions")
    .select("id, employee_id, date")
    .eq("is_missing_punch", true)
    .in("employee_id", employeeIds)
    .gte("date", from)
    .lte("date", to);
  if (error) throw dbError(error, "Could not load unconfirmed days.");
  return ((data ?? []) as any[]).map((r) => ({
    sessionId: r.id as string,
    employeeId: r.employee_id as string,
    date: r.date as string,
  }));
}

async function managerUserIds(
  db: Db,
  person: {
    id: string;
    user_id?: string | null;
    team_id?: string | null;
    reporting_manager_id?: string | null;
  },
): Promise<string[]> {
  const { userIdsForEmployees } = await import("@/lib/notify.server");
  if (
    person.reporting_manager_id &&
    person.reporting_manager_id !== person.id
  ) {
    const direct = (
      await userIdsForEmployees(db, [person.reporting_manager_id])
    ).filter((id) => id !== person.user_id);
    if (direct.length > 0) return direct;
    // The reporting manager has left or never signed in: fall back to the team's managers.
  }
  let managerEmployeeIds: string[] = [];
  if (person.team_id) {
    const [teamRes, linksRes] = await Promise.all([
      db
        .from("teams")
        .select("lead_employee_id")
        .eq("id", person.team_id)
        .maybeSingle(),
      db
        .from("manager_teams")
        .select("manager_employee_id")
        .eq("team_id", person.team_id),
    ]);
    if (teamRes.error || linksRes.error) {
      throw dbError(
        (teamRes.error ?? linksRes.error) as { message: string },
        "Could not load the managers.",
      );
    }
    const team = teamRes.data;
    managerEmployeeIds = [
      ...(team?.lead_employee_id ? [team.lead_employee_id as string] : []),
      ...((linksRes.data ?? []) as any[]).map(
        (l) => l.manager_employee_id as string,
      ),
    ];
  }
  managerEmployeeIds = [...new Set(managerEmployeeIds)].filter(
    (id) => id && id !== person.id,
  );
  const userIds = await userIdsForEmployees(db, managerEmployeeIds);
  return userIds.filter((id) => id !== person.user_id);
}

async function shiftMaxDailyHours(db: Db): Promise<number> {
  const { data, error } = await db
    .from("work_shift_settings")
    .select("max_daily_hours")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load the shift settings.");
  return Number(data?.max_daily_hours ?? DEFAULT_SHIFT.max_daily_hours);
}

/** Before migration 0132 the outcome columns are missing. Only that error means "not yet". */
export function isUnconfirmedColumnMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42703" || e.code === "PGRST204") return true;
  return (
    /missing_punch_(outcome|confirmed|note)/i.test(String(e.message ?? "")) &&
    /does not exist|could not find/i.test(String(e.message ?? ""))
  );
}

type UnconfirmedContext = { supabase: UserClient; userId: string };

async function serviceDb(): Promise<Db> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function callerEmployeeId(
  supabase: UserClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await (supabase as any)
    .from("employees")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load your employee record.");
  return (data?.id as string | undefined) ?? null;
}

/**
 * Open Unconfirmed Days the signed-in user may confirm: those of people whose attendance they
 * may correct (attendance.correct over the employee), excluding their own days.
 */
export async function listUnconfirmedDaysCore(
  context: UnconfirmedContext,
): Promise<{ items: UnconfirmedDay[] }> {
  const db = await serviceDb();
  const { data, error } = await db
    .from("work_sessions")
    .select("id, employee_id, date, check_in_at, check_out_at")
    .eq("is_missing_punch", true)
    .order("date", { ascending: true })
    .limit(500);
  if (error) throw dbError(error, "Could not load unconfirmed days.");
  const rows = (data ?? []) as any[];
  if (rows.length === 0) return { items: [] };

  const me = await callerEmployeeId(context.supabase, context.userId);
  const ids = [...new Set(rows.map((r) => r.employee_id as string))];
  const allowed = new Set<string>();
  await Promise.all(
    ids.map(async (id) => {
      // Never the caller's own days: the manager confirms those.
      if (id === me) return;
      if (await hasPermission(context.supabase, "attendance.correct", id))
        allowed.add(id);
    }),
  );
  // The only HR person's own days have no other HR to confirm them: an Admin stands in.
  const { hasOrgPermission } = await import("@/lib/authz.server");
  if (await hasOrgPermission(context.supabase, "roles.assign")) {
    const { standsInForSoleHr } = await import("@/lib/leave-approval.server");
    for (const id of ids) {
      if (id === me || allowed.has(id)) continue;
      if ((await standsInForSoleHr(db, id, context.userId)) === "yes") {
        allowed.add(id);
      }
    }
  }
  if (allowed.size === 0) return { items: [] };

  const { data: people, error: peopleError } = await db
    .from("employees")
    .select("id, name")
    .in("id", [...allowed]);
  if (peopleError) throw dbError(peopleError, "Could not load the employees.");
  const names = new Map<string, string>(
    ((people ?? []) as any[]).map((p) => [
      p.id as string,
      (p.name as string) ?? "Employee",
    ]),
  );
  return {
    items: rows
      .filter((r) => allowed.has(r.employee_id))
      .map((r) => ({
        sessionId: r.id as string,
        employeeId: r.employee_id as string,
        employeeName: names.get(r.employee_id) ?? "Employee",
        date: r.date as string,
        checkInAt: r.check_in_at as string,
        checkOutAt: (r.check_out_at ?? null) as string | null,
      })),
  };
}

/**
 * Confirms how an Unconfirmed Day counts. The actor comes from the session and needs
 * attendance.correct over the employee; nobody confirms their own day. Refused inside a
 * finalized or published payroll period. Written only while the day is still open, so two people
 * confirming at once cannot both win. Marks draft runs covering the day as needing recalculation
 * and records a critical audit row.
 *
 * - worked: the session gets the actual times (still flagged auto_checked_out, so it never earns
 *   overtime), and the day is marked present if it was not already a paid working code.
 * - absent: the day's working entry becomes Absent (unpaid). Paid leave is not offered here
 *   because it must go through the leave balance; the employee applies for leave instead.
 */
export async function confirmUnconfirmedDayCore(
  data: ConfirmUnconfirmedDayInput,
  context: UnconfirmedContext,
): Promise<{ ok: true; outcome: UnconfirmedOutcome }> {
  const db = await serviceDb();
  const { data: session, error: sessionError } = await db
    .from("work_sessions")
    .select("*")
    .eq("id", data.sessionId)
    .maybeSingle();
  if (sessionError) throw dbError(sessionError, "Could not load the day.");

  const me = await callerEmployeeId(context.supabase, context.userId);
  const isSelf = !!session && !!me && session.employee_id === me;
  let mayCorrect =
    !!session && !isSelf
      ? await hasPermission(
          context.supabase,
          "attendance.correct",
          session.employee_id,
        )
      : false;
  let adminStandIn = false;
  if (session && !isSelf && !mayCorrect) {
    const { hasOrgPermission } = await import("@/lib/authz.server");
    if (await hasOrgPermission(context.supabase, "roles.assign")) {
      const { standsInForSoleHr } = await import("@/lib/leave-approval.server");
      const standIn = await standsInForSoleHr(
        db,
        session.employee_id,
        context.userId,
      );
      if (standIn === "needs_update") {
        throw new Error(
          "Ask your admin to apply update 0171 so an Admin can confirm the HR person's missed check-outs.",
        );
      }
      adminStandIn = standIn === "yes";
      mayCorrect = adminStandIn;
    }
  }
  const { payrollLockState, markDraftRunsNeedRecalc } =
    await import("@/lib/attendance-correction.server");
  const lock = session
    ? await payrollLockState(db, [session.employee_id], [session.date])
    : { locked: false };
  const problem = confirmUnconfirmedDayError({
    found: !!session,
    stillOpen: session?.is_missing_punch === true,
    isSelf,
    mayCorrect,
    payrollLocked: lock.locked,
  });
  if (problem) throw new Error(problem);

  const update: {
    is_missing_punch: boolean;
    check_in_at?: string;
    check_out_at?: string;
    break_minutes?: number;
    worked_minutes?: number;
  } = { is_missing_punch: false };
  let times: { checkInAt: Date; checkOutAt: Date } | null = null;
  if (data.outcome === "worked") {
    const result = confirmedTimes({
      date: session.date,
      recordedCheckInAt: session.check_in_at,
      checkInTime: data.checkInTime,
      checkOutTime: data.checkOutTime ?? "",
      now: new Date(),
    });
    if ("error" in result) throw new Error(result.error);
    times = result;
    const { data: breakRows, error: breakErr } = await db
      .from("work_breaks")
      .select("*")
      .eq("session_id", session.id);
    if (breakErr) throw dbError(breakErr, "Could not load the breaks.");
    const derived = deriveWorkSession(
      {
        ...session,
        check_in_at: times.checkInAt.toISOString(),
        check_out_at: times.checkOutAt.toISOString(),
      },
      (breakRows ?? []) as any,
      await shiftMaxDailyHours(db),
      times.checkOutAt,
    );
    update.check_in_at = times.checkInAt.toISOString();
    update.check_out_at = times.checkOutAt.toISOString();
    update.break_minutes = derived.breakMinutes;
    update.worked_minutes = derived.netMinutes;
  }
  const recorded = {
    missing_punch_outcome: data.outcome,
    missing_punch_confirmed_by: context.userId,
    missing_punch_confirmed_at: new Date().toISOString(),
    missing_punch_note: data.note,
  };

  // Work out the attendance change first, so a missing code stops everything before the day
  // leaves the queue.
  const plan = await loadAttendancePlan(
    db,
    session.employee_id,
    session.date,
    data.outcome,
  );

  const write = (values: Record<string, unknown>) =>
    db
      .from("work_sessions")
      .update(values)
      .eq("id", session.id)
      .eq("is_missing_punch", true)
      .select("id");
  let { data: written, error: writeError } = await write({
    ...update,
    ...recorded,
  });
  if (writeError && isUnconfirmedColumnMissing(writeError)) {
    // Before migration 0132: the outcome is kept in the audit row only.
    ({ data: written, error: writeError } = await write(update));
  }
  if (writeError) throw dbError(writeError, "Could not confirm the day.");
  if (!written || (written as any[]).length === 0)
    throw new Error(
      "This day was already confirmed. Reload to see the latest.",
    );

  try {
    await applyAttendancePlan(db, session.employee_id, session.date, plan);
  } catch (err) {
    // Put the day back in the queue exactly as it was, so it is never paid unconfirmed.
    const { error: undoError } = await db
      .from("work_sessions")
      .update({
        is_missing_punch: true,
        check_in_at: session.check_in_at,
        check_out_at: session.check_out_at,
        break_minutes: session.break_minutes,
        worked_minutes: session.worked_minutes,
      })
      .eq("id", session.id);
    if (undoError)
      console.error(
        `Could not reopen unconfirmed day ${session.id} after a failed attendance write:`,
        undoError,
      );
    throw err;
  }

  if (data.outcome === "worked") {
    try {
      await creditCompOffForSession(db, session.employee_id, session.date);
    } catch (err) {
      console.error(
        `Comp-off credit failed after confirming ${session.employee_id} on ${session.date}:`,
        err,
      );
    }
  }
  await markDraftRunsNeedRecalc(db, [session.date]);

  const { recordAuditLog } = await import("@/lib/security");
  await recordAuditLog(
    db,
    {
      actorUserId: context.userId,
      action: "unconfirmed_day_confirmed",
      entityType: "work_sessions",
      entityId: session.id,
      metadata: {
        employeeId: session.employee_id,
        date: session.date,
        outcome: data.outcome,
        before: {
          checkInAt: session.check_in_at,
          checkOutAt: session.check_out_at,
        },
        checkInAt: times?.checkInAt.toISOString() ?? null,
        checkOutAt: times?.checkOutAt.toISOString() ?? null,
        note: data.note,
        ...(adminStandIn ? { adminStandIn: true } : {}),
      },
    },
    { critical: true },
  );

  {
    const { employeeUserId } = await import("@/lib/notify.server");
    const userId = await employeeUserId(db, session.employee_id);
    const who = adminStandIn ? "An Admin" : "Your manager";
    await notify(db, [
      {
        userId,
        type: "unconfirmed_day_confirmed",
        entityType: "work_session",
        entityId: `${session.employee_id}:${session.date}`,
        message:
          data.outcome === "worked"
            ? `${who} confirmed ${formatIstDay(session.date)} as worked, logged out at ${data.checkOutTime}.`
            : `${who} marked ${formatIstDay(session.date)} as absent (unpaid).`,
      },
    ]);
  }
  return { ok: true, outcome: data.outcome };
}

export type AttendanceOutcomePlan =
  | { kind: "none" }
  | { kind: "update"; ids: string[]; codeId: string }
  | { kind: "insert"; codeId: string };

/**
 * What confirming does to the day's attendance entries. Pure; throws a plain-English error when
 * the needed code is missing, so nothing is written.
 * - worked: a day with a paid working entry keeps it; an INC entry left by the old auto-checkout
 *   becomes Present (P); a day with no entry at all gets P.
 * - absent: every paid working or INC entry becomes Absent (ABS, else LWP, else UL); a day with no
 *   entry at all gets Absent. Leave entries on the other half of the day are never touched.
 */
export function planAttendanceOutcome(
  entries: { id: string; code_id: string }[],
  codes: {
    id: string;
    short_code: string;
    payroll_treatment?: string | null;
  }[],
  outcome: UnconfirmedOutcome,
): AttendanceOutcomePlan {
  const byId = new Map(codes.map((c) => [c.id, c]));
  const byShort = (short: string) =>
    codes.find((c) => c.short_code === short) ?? null;
  const isInc = (e: { code_id: string }) =>
    byId.get(e.code_id)?.short_code === "INC";
  const isWorking = (e: { code_id: string }) =>
    byId.get(e.code_id)?.payroll_treatment === "paid_working";

  if (outcome === "worked") {
    if (entries.some((e) => isWorking(e) && !isInc(e))) return { kind: "none" };
    const present = byShort("P");
    if (!present)
      throw new Error(
        "The Present (P) attendance code is missing. Ask HR to add it.",
      );
    const inc = entries.filter(isInc);
    if (inc.length > 0)
      return { kind: "update", ids: inc.map((e) => e.id), codeId: present.id };
    if (entries.length > 0) return { kind: "none" };
    return { kind: "insert", codeId: present.id };
  }

  const absent = byShort("ABS") ?? byShort("LWP") ?? byShort("UL");
  if (!absent)
    throw new Error(
      "There is no Absent attendance code set up. Ask HR to add one.",
    );
  const working = entries.filter((e) => isWorking(e) || isInc(e));
  if (working.length > 0)
    return { kind: "update", ids: working.map((e) => e.id), codeId: absent.id };
  if (entries.length > 0) return { kind: "none" };
  return { kind: "insert", codeId: absent.id };
}

export async function loadAttendancePlan(
  db: Db,
  employeeId: string,
  date: string,
  outcome: UnconfirmedOutcome,
): Promise<AttendanceOutcomePlan> {
  const [
    { data: entries, error: entryError },
    { data: codes, error: codeError },
  ] = await Promise.all([
    db
      .from("attendance_entries")
      .select("id, code_id")
      .eq("employee_id", employeeId)
      .eq("date", date),
    db.from("attendance_codes").select("id, short_code, payroll_treatment"),
  ]);
  if (entryError) throw dbError(entryError, "Could not load attendance entry.");
  if (codeError) throw dbError(codeError, "Could not load attendance codes.");
  return planAttendanceOutcome(
    (entries ?? []) as any[],
    (codes ?? []) as any[],
    outcome,
  );
}

export async function applyAttendancePlan(
  db: Db,
  employeeId: string,
  date: string,
  plan: AttendanceOutcomePlan,
): Promise<void> {
  if (plan.kind === "none") return;
  if (plan.kind === "update") {
    const { error } = await db
      .from("attendance_entries")
      .update({ code_id: plan.codeId, approval_state: "approved" })
      .in("id", plan.ids);
    if (error) throw dbError(error, "Could not update attendance.");
    return;
  }
  const { error } = await db.from("attendance_entries").insert({
    employee_id: employeeId,
    date,
    code_id: plan.codeId,
    approval_state: "approved",
  });
  if (error) throw dbError(error, "Could not save attendance.");
}

/**
 * Closes every open session, on any day, whose shift ended more than the checkout grace
 * period ago. A session that cannot be closed is counted and skipped, so the others still close.
 * Returns how many were closed, how many failed, how many were open, and how many notices could not
 * be looked up or saved (the sessions themselves are closed either way).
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
): Promise<{
  closed: number;
  failed: number;
  total: number;
  noticesFailed: number;
}> {
  const openSessions = await fetchAll<any>((from, to) =>
    db
      .from("work_sessions")
      .select("*")
      .is("check_out_at", null)
      .lte("date", date)
      .order("id")
      .range(from, to),
  );
  const open = openSessions as any[];
  if (open.length === 0)
    return { closed: 0, failed: 0, total: 0, noticesFailed: 0 };

  const { data: owners, error: ownersError } = await db
    .from("employees")
    .select(
      "id, name, user_id, team_id, reporting_manager_id, shift_start_time, shift_end_time",
    )
    .in("id", [...new Set(open.map((s) => s.employee_id as string))]);
  if (ownersError) throw dbError(ownersError, "Could not load the employees.");
  const ownerById = new Map(
    ((owners ?? []) as any[]).map((e) => [e.id as string, e]),
  );

  const notices: any[] = [];
  let closed = 0;
  let failed = 0;
  let noticesFailed = 0;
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
    try {
      await autoCheckOutSession(
        db,
        session,
        person,
        shiftEnd,
        settings.max_daily_hours,
        now,
      );
    } catch (err) {
      failed += 1;
      console.error(
        `Could not close the open work session ${session.id} for ${person.id}:`,
        err,
      );
      continue;
    }
    closed += 1;
    const day = formatIstDay(session.date);
    if (person.user_id) {
      notices.push({
        userId: person.user_id,
        type: "unconfirmed_day",
        entityType: "work_session",
        entityId: `${person.id}:${session.date}`,
        message: `You did not log out on ${day}, so you were logged out automatically at ${shortTime(
          shift.end_time,
        )}. The day is unconfirmed: it is not paid or docked until your manager confirms your actual log-out time, or marks it absent. Tell your manager when you actually logged out.`,
      });
    }
    try {
      const managers = await managerUserIds(db, person);
      const { standInAdminUserIds } =
        await import("@/lib/leave-approval.server");
      const standIns = await standInAdminUserIds(db, {
        id: person.id,
        userId: person.user_id ?? null,
      });
      for (const managerUserId of new Set([...managers, ...standIns])) {
        notices.push({
          userId: managerUserId,
          type: "unconfirmed_day",
          entityType: "work_session",
          entityId: `${person.id}:${session.date}`,
          message: `${person.name ?? "An employee"} did not log out on ${day}. Confirm the actual log-out time, or mark the day absent, in Approvals before payroll is finalized.`,
        });
      }
    } catch (err) {
      noticesFailed += 1;
      console.error(
        `Could not find the manager to notify for ${person.id} on ${session.date}:`,
        err,
      );
    }
  }

  if (notices.length > 0) {
    if ((await notify(db, notices)) === false) {
      noticesFailed += 1;
      console.error("Could not save the notices for auto-closed sessions.");
    }
  }
  return { closed, failed, total: open.length, noticesFailed };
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
  let sessionsFailed = 0;
  let sessionsTotal = 0;
  let noticesUnsent = 0;
  let remindersUnsaved = false;

  // Every exit goes through here, so a run that skipped reminders still reports a failure.
  const finish = (): WorkSweepResult => {
    if (sessionsFailed > 0) {
      throw new Error(
        `Work-session sweep: ${sessionsFailed} of ${sessionsTotal} open sessions could not be closed (${result.autoCheckouts} closed).`,
      );
    }
    if (noticesUnsent > 0) {
      throw new Error(
        `Work-session sweep: notices for ${noticesUnsent} auto-closed sessions could not be looked up or saved.`,
      );
    }
    if (remindersUnsaved) {
      throw new Error("Could not save the work-session reminders.");
    }
    return result;
  };

  const { data: settingsRow, error: settingsError } = await db
    .from("work_shift_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  if (settingsError)
    throw dbError(settingsError, "Could not load the shift settings.");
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
  const closing = await closeStaleWorkSessions(db, settings, date, now);
  result.autoCheckouts = closing.closed;
  sessionsFailed = closing.failed;
  sessionsTotal = closing.total;
  noticesUnsent = closing.noticesFailed;

  // A holiday for every location ends the run here; a location's own holiday
  // skips only the people at that location (below).
  const { data: holidayRows, error: holidayError } = await db
    .from("company_holidays")
    .select("id, is_optional, location_id")
    .eq("date", date)
    .eq("is_optional", false);
  if (holidayError) throw dbError(holidayError, "Could not load the holidays.");
  const dayHolidays = (holidayRows ?? []) as any[];
  if (dayHolidays.some((h) => !h.location_id)) return finish();

  const employees = await fetchAll<any>((from, to) =>
    db
      .from("employees")
      .select(
        "id, name, user_id, team_id, location_id, active, status, offboarding_status, shift_start_time, shift_end_time",
      )
      .eq("active", true)
      .order("id")
      .range(from, to),
  );

  const people = (employees as any[]).filter(
    (e) =>
      e.user_id &&
      e.status === "active" &&
      !isArchivedStatus(e.offboarding_status) &&
      holidaysForEmployee(dayHolidays, e.location_id ?? null).length === 0,
  );
  if (people.length === 0) return finish();

  const ids = people.map((p) => p.id as string);

  const yesterday = addDaysIso(date, -1);

  const [entriesRes, codesRes, sessionsRes, sentRes, rulesRes] =
    await Promise.all([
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
  const readFailed = [
    entriesRes,
    codesRes,
    sessionsRes,
    sentRes,
    rulesRes,
  ].find((r) => r.error);
  if (readFailed?.error) {
    throw dbError(
      readFailed.error,
      "Could not load the work-session reminders.",
    );
  }
  const entries = entriesRes.data;
  const codes = codesRes.data;
  const sessions = sessionsRes.data;
  const sentToday = sentRes.data;
  const rules = rulesRes.data;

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

    const empRule = ruleFor(snapshot, person.team_id ?? null);
    if (
      !session &&
      isWeekOff(date, empRule.week_off_pattern, empRule.custom_week_off_days)
    ) {
      continue;
    }

    const start = istInstant(date, startShift);
    const end = shiftEndFor(date, startShift, endShift);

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

  if (checkinRows.length > 0 && (await notify(db, checkinRows)) === false) {
    remindersUnsaved = true;
  }
  if (checkoutRows.length > 0 && (await notify(db, checkoutRows)) === false) {
    remindersUnsaved = true;
  }

  return finish();
}
