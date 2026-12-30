import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { isArchivedStatus } from "@/lib/fnf";
import { checkPunchBounds } from "@/lib/punch-bounds";
import type { Role } from "@/lib/roles";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
import {
  DEFAULT_SHIFT,
  deriveWorkSession,
  grossMinutes,
  totalBreakMinutes,
  type BreakKind,
} from "@/lib/worktime";
import { dbError } from "@/lib/user-message";

/** The service-role client, or the caller's own client when no service credentials are set. */
type Db = SupabaseClient<Database>;

async function admin(fallback?: Db): Promise<Db> {
  if (
    !process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    !process.env["SUPABASE_URL"]
  ) {
    if (fallback) return fallback;
  }
  try {
    const mod = await import("@/integrations/supabase/client.server");
    return mod.supabaseAdmin;
  } catch (err) {
    if (fallback) return fallback;
    throw err;
  }
}

async function myContext(supabase: Db, userId: string) {
  const [
    { data: roleRows, error: roleErr },
    { data: employee, error: employeeErr },
  ] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase
      .from("employees")
      .select(
        "id, name, team_id, join_date, offboarding_status, last_working_day, exit_date, active",
      )
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  if (roleErr) throw dbError(roleErr, "Could not load user roles.");
  if (employeeErr)
    throw dbError(employeeErr, "Could not load employee details.");
  const roles = ((roleRows ?? []) as { role: Role }[]).map((r) => r.role);
  return {
    roles,
    employee: employee as {
      id: string;
      name: string | null;
      team_id: string | null;
      join_date: string | null;
      offboarding_status: string | null;
      last_working_day: string | null;
      exit_date: string | null;
      active: boolean;
    } | null,
  };
}

/** The employee's one session for a day (unique per employee and date, migration 0079). */
async function findSessionOnDay(db: Db, employeeId: string, date: string) {
  const { data, error } = await db
    .from("work_sessions")
    .select("*")
    .eq("employee_id", employeeId)
    .eq("date", date)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load work sessions.");
  return data ?? null;
}

/**
 * The session that is still open: today's, or yesterday's for an overnight shift
 * that started yesterday. Null when nothing is open.
 */
async function findOpenSession(db: Db, employeeId: string, today: string) {
  const { data, error } = await db
    .from("work_sessions")
    .select("*")
    .eq("employee_id", employeeId)
    .in("date", [addDaysIso(today, -1), today])
    .is("check_out_at", null)
    .order("date", { ascending: false })
    .limit(1);
  if (error) throw dbError(error, "Could not load work sessions.");
  return data?.[0] ?? null;
}

export async function checkInWorkSessionCore(
  db: any,
  employee: {
    id: string;
    offboarding_status?: string | null;
    active?: boolean;
    last_working_day?: string | null;
    exit_date?: string | null;
    join_date?: string | null;
  },
  mode: "office" | "wfh" = "office",
  today = getTodayInIst(),
  checkInAt = new Date().toISOString(),
  confirmCancelLeave = false,
) {
  if (
    isArchivedStatus(employee.offboarding_status) ||
    employee.active === false
  ) {
    throw new Error(
      "Account is inactive or has concluded settlement. Work clock is disabled.",
    );
  }

  if (
    (employee.last_working_day && today > employee.last_working_day) ||
    (employee.exit_date && today > employee.exit_date)
  ) {
    throw new Error("Cannot check in after your last working day.");
  }

  const bounds = checkPunchBounds(today, {
    joinDate: employee.join_date ?? null,
    lastWorkingDay: employee.last_working_day ?? employee.exit_date ?? null,
  });
  if (!bounds.allowed) {
    const boundsMessage = bounds.message;
    throw new Error(boundsMessage);
  }

  // One check-in per day: today's row is the only session this can use.
  const todaySession = await findSessionOnDay(db, employee.id, today);
  if (todaySession) {
    if (!todaySession.check_out_at) {
      return { ok: true as const, session: todaySession };
    }
    throw new Error(
      "You have already checked out today. Only one check-in per day is allowed.",
    );
  }

  // Approved leave today uses the same confirm-and-cancel flow as Start Day.
  // A half-day leave on the other half does not collide.
  const { resolveWorkClockLeaveCollision } =
    await import("@/lib/approvals.functions");
  await resolveWorkClockLeaveCollision(
    db,
    employee.id,
    today,
    confirmCancelLeave,
  );

  // A day can hold two half-day rows, so read a list: one row via
  // maybeSingle() errors on two and would look like "no entry".
  const { data: existingEntries, error: entriesErr } = await db
    .from("attendance_entries")
    .select("id, code_id, slot")
    .eq("employee_id", employee.id)
    .eq("date", today)
    .limit(2);
  if (entriesErr)
    throw dbError(entriesErr, "Could not load attendance entries.");

  if (!existingEntries || existingEntries.length === 0) {
    const targetShortCode = mode === "wfh" ? "WFH" : "P";
    const { data: code, error: codeErr } = await db
      .from("attendance_codes")
      .select("id")
      .eq("short_code", targetShortCode)
      .eq("self_punchable", true)
      .eq("archived", false)
      .maybeSingle();
    if (codeErr) throw dbError(codeErr, "Could not load attendance codes.");

    if (code) {
      const { punchAttendance } = await import("@/lib/approvals.functions");
      return await punchAttendance({ data: { codeId: code.id, mode } });
    }
  }

  const nowIso = checkInAt;
  const { data: session, error } = await db
    .from("work_sessions")
    .insert({
      employee_id: employee.id,
      date: today,
      check_in_at: nowIso,
    })
    .select()
    .single();

  if (error) {
    // Unique violation: a concurrent check-in for the same day won the race.
    if (error.code === "23505") {
      throw new Error("You have already checked in today.");
    }
    throw dbError(error, "Could not load work sessions.");
  }
  return { ok: true as const, session };
}

export async function startWorkBreakCore(
  db: any,
  employee: {
    id: string;
    offboarding_status?: string | null;
    active?: boolean;
  },
  kind: BreakKind,
  note?: string | null,
  today = getTodayInIst(),
  nowIso = new Date().toISOString(),
) {
  if (kind !== "break" && kind !== "lunch") {
    throw new Error("Invalid break kind.");
  }
  if (
    isArchivedStatus(employee.offboarding_status) ||
    employee.active === false
  ) {
    throw new Error(
      "Account is inactive or has concluded settlement. Work clock is disabled.",
    );
  }

  const session = await findOpenSession(db, employee.id, today);
  if (!session) {
    if (await findSessionOnDay(db, employee.id, today)) {
      throw new Error("Your day is already closed.");
    }
    throw new Error("Log in before starting a break.");
  }

  const { data: openBreak, error: openErr } = await db
    .from("work_breaks")
    .select("id")
    .eq("session_id", session.id)
    .is("ended_at", null)
    .limit(1)
    .maybeSingle();
  if (openErr) throw dbError(openErr, "Could not load work breaks.");

  if (openBreak) {
    throw new Error("A break is already running.");
  }

  const { data: inserted, error } = await db
    .from("work_breaks")
    .insert({
      session_id: session.id,
      employee_id: employee.id,
      kind,
      started_at: nowIso,
      ended_at: null,
      note: note ? String(note).slice(0, 500) : null,
    })
    .select()
    .single();

  if (error) throw dbError(error, "Could not load work breaks.");
  return { ok: true as const, break: inserted };
}

export async function endWorkBreakCore(
  db: any,
  employee: { id: string },
  today = getTodayInIst(),
  nowIso = new Date().toISOString(),
) {
  const session = await findOpenSession(db, employee.id, today);
  if (!session) {
    if (await findSessionOnDay(db, employee.id, today)) {
      throw new Error("Your day is already closed.");
    }
    throw new Error("No session found for today.");
  }

  // A list: two tabs can each have started a break, and all of them end together.
  const { data: openBreaks, error: openErr } = await db
    .from("work_breaks")
    .select("*")
    .eq("session_id", session.id)
    .is("ended_at", null)
    .order("started_at");
  if (openErr) throw dbError(openErr, "Could not load work breaks.");

  if (!openBreaks || openBreaks.length === 0) {
    throw new Error("No break is running.");
  }

  // Read before saving, so nothing can fail between ending the break and answering.
  const { data: allBreaks, error: allErr } = await db
    .from("work_breaks")
    .select("*")
    .eq("session_id", session.id);
  if (allErr) throw dbError(allErr, "Could not load work breaks.");

  const endedMinutes = new Map<string, number>();
  for (const openBreak of openBreaks) {
    const breakMins = grossMinutes(openBreak.started_at, nowIso);
    const { error: updateErr } = await db
      .from("work_breaks")
      .update({ ended_at: nowIso, minutes: breakMins })
      .eq("id", openBreak.id);
    if (updateErr) throw dbError(updateErr, "Could not update work breaks.");
    endedMinutes.set(openBreak.id, breakMins);
  }
  const minutes = endedMinutes.get(openBreaks[0].id) ?? 0;

  const total = totalBreakMinutes(
    (allBreaks ?? []).map((b: { id: string }) =>
      endedMinutes.has(b.id)
        ? { ...b, ended_at: nowIso, minutes: endedMinutes.get(b.id) }
        : b,
    ),
  );
  const { error: totalErr } = await db
    .from("work_sessions")
    .update({ break_minutes: total })
    .eq("id", session.id);
  // The break is ended, and check-out works the total out again from the breaks.
  if (totalErr) console.error("Could not save the break total:", totalErr);

  return { ok: true as const, minutes, breakTotal: total };
}

export async function checkOutWorkSessionCore(
  db: any,
  employee: { id: string },
  today = getTodayInIst(),
  nowIso = new Date().toISOString(),
) {
  // Finds yesterday's open session too, so an overnight shift closes on its start date.
  const session = await findOpenSession(db, employee.id, today);
  if (!session) {
    if (await findSessionOnDay(db, employee.id, today)) {
      throw new Error("Your day is already closed.");
    }
    throw new Error("You have not logged in today.");
  }

  // A list: two tabs can each have started a break, and that must not block check-out.
  const { data: openBreaks, error: openErr } = await db
    .from("work_breaks")
    .select("*")
    .eq("session_id", session.id)
    .is("ended_at", null);
  if (openErr) throw dbError(openErr, "Could not load work breaks.");

  for (const openBreak of openBreaks ?? []) {
    const breakMins = grossMinutes(openBreak.started_at, nowIso);
    const { error: closeBreakErr } = await db
      .from("work_breaks")
      .update({ ended_at: nowIso, minutes: breakMins })
      .eq("id", openBreak.id);
    if (closeBreakErr)
      throw dbError(closeBreakErr, "Could not update work breaks.");
  }

  const { data: allBreaks, error: allErr } = await db
    .from("work_breaks")
    .select("*")
    .eq("session_id", session.id);
  if (allErr) throw dbError(allErr, "Could not load work breaks.");

  const { data: settingsRow, error: settingsErr } = await db
    .from("work_shift_settings")
    .select("max_daily_hours")
    .eq("id", 1)
    .maybeSingle();
  if (settingsErr)
    throw dbError(settingsErr, "Could not load the shift settings.");

  const maxHours = Number(
    settingsRow?.max_daily_hours ?? DEFAULT_SHIFT.max_daily_hours,
  );

  const derived = deriveWorkSession(session, allBreaks ?? [], maxHours, nowIso);
  const breakTotal = derived.breakMinutes;
  const worked = derived.netMinutes;

  const { error: sessionErr } = await db
    .from("work_sessions")
    .update({
      check_out_at: nowIso,
      break_minutes: breakTotal,
      worked_minutes: Math.max(0, worked),
      auto_checked_out: false,
    })
    .eq("id", session.id);

  if (sessionErr) throw dbError(sessionErr, "Could not update work sessions.");

  // Worked minutes are now set, so evaluate the comp-off credit for the session's day.
  const { creditCompOffForSession } = await import("@/lib/worktime.server");
  // The day is already closed, so a failed credit is logged, not shown as a failed check-out.
  try {
    await creditCompOffForSession(db, employee.id, session.date);
  } catch (err) {
    console.error(
      `Comp-off credit failed after check-out of ${employee.id} on ${session.date}:`,
      err,
    );
  }

  return { ok: true as const, workedMinutes: Math.max(0, worked), breakTotal };
}

/** Check-in / Start Shift from work clock or mark screen */
export const checkInWorkSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input?: { mode?: "office" | "wfh"; confirmCancelLeave?: boolean }) => {
      const mode: "office" | "wfh" = input?.mode === "wfh" ? "wfh" : "office";
      return { mode, confirmCancelLeave: Boolean(input?.confirmCancelLeave) };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) {
      throw new Error("Your account isn't linked to an employee record.");
    }

    const db = await admin(supabase);
    return await checkInWorkSessionCore(
      db,
      employee,
      data.mode,
      getTodayInIst(),
      new Date().toISOString(),
      data.confirmCancelLeave,
    );
  });

/** Start a break or lunch */
export const startWorkBreak = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { kind: BreakKind; note?: string | null }) => {
    if (input.kind !== "break" && input.kind !== "lunch") {
      throw new Error("Invalid break kind.");
    }
    return {
      kind: input.kind,
      note: input.note ? String(input.note).slice(0, 500) : null,
    };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) {
      throw new Error("Your account isn't linked to an employee record.");
    }

    const db = await admin(supabase);
    return await startWorkBreakCore(db, employee, data.kind, data.note);
  });

/** End an active break or lunch */
export const endWorkBreak = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((_input?: unknown) => ({}))
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) {
      throw new Error("Your account isn't linked to an employee record.");
    }

    const db = await admin(supabase);
    return await endWorkBreakCore(db, employee);
  });

/** Check out and close day's work session */
export const checkOutWorkSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((_input?: unknown) => ({}))
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { employee } = await myContext(supabase, userId);
    if (!employee) {
      throw new Error("Your account isn't linked to an employee record.");
    }

    const db = await admin(supabase);
    return await checkOutWorkSessionCore(db, employee);
  });
