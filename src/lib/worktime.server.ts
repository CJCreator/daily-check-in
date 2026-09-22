/**
 * Scheduled sweep for work sessions:
 *  - reminds people who have not logged in after the grace period,
 *  - reminds people who are still logged in after their shift end,
 *  - auto logs out anyone still open an hour after shift end, recording the standard end time.
 */

import { notify } from "@/lib/notify.server";
import { getTodayInIst } from "@/lib/timezone";
import {
  cappedWorkedMinutes,
  DEFAULT_SHIFT,
  grossMinutes,
  istInstant,
  shortTime,
  totalBreakMinutes,
} from "@/lib/worktime";

type Db = any;

/** Statuses that mean the person is expected at work today. */
const PRESENT_CODES = new Set(["P", "WFH", "OD"]);

export type WorkSweepResult = {
  date: string;
  checkinReminders: number;
  checkoutReminders: number;
  autoCheckouts: number;
};

export async function sweepWorkSessions(
  db: Db,
  now = new Date(),
): Promise<WorkSweepResult> {
  const date = getTodayInIst();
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

  // Non-working day for the whole company → nothing to chase.
  const { data: holiday } = await db
    .from("company_holidays")
    .select("id, is_optional")
    .eq("date", date)
    .eq("is_optional", false)
    .maybeSingle();
  if (holiday) return result;

  const { data: employees } = await db
    .from("employees")
    .select(
      "id, name, user_id, active, status, offboarding_status, shift_start_time, shift_end_time",
    )
    .eq("active", true);

  const people = ((employees ?? []) as any[]).filter(
    (e) =>
      e.user_id &&
      e.status === "active" &&
      e.offboarding_status !== "settled_and_archived",
  );
  if (people.length === 0) return result;

  const ids = people.map((p) => p.id as string);

  const [
    { data: entries },
    { data: codes },
    { data: sessions },
    { data: sentToday },
  ] = await Promise.all([
    db
      .from("attendance_entries")
      .select("employee_id, code_id, approval_state")
      .eq("date", date),
    db.from("attendance_codes").select("id, short_code"),
    db
      .from("work_sessions")
      .select("*")
      .eq("date", date)
      .in("employee_id", ids),
    db
      .from("notifications")
      .select("type, related_entity_id")
      .in("type", ["work_checkin_reminder", "work_checkout_reminder"])
      .like("related_entity_id", `%:${date}`),
  ]);

  const codeById = new Map(
    ((codes ?? []) as any[]).map((c) => [
      c.id as string,
      c.short_code as string,
    ]),
  );
  const entryByEmployee = new Map(
    ((entries ?? []) as any[]).map((e) => [e.employee_id as string, e]),
  );
  const sessionByEmployee = new Map(
    ((sessions ?? []) as any[]).map((s) => [s.employee_id as string, s]),
  );
  const alreadySent = new Set(
    ((sentToday ?? []) as any[]).map((n) => `${n.type}|${n.related_entity_id}`),
  );

  const checkinRows: any[] = [];
  const checkoutRows: any[] = [];

  for (const person of people) {
    const key = `${person.id}:${date}`;
    const start = istInstant(
      date,
      person.shift_start_time || settings.start_time,
    );
    const end = istInstant(date, person.shift_end_time || settings.end_time);
    const session = sessionByEmployee.get(person.id);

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
            person.shift_start_time || settings.start_time,
          )}.`,
        });
        result.checkinReminders += 1;
      }
      continue;
    }

    if (session.check_out_at) continue;

    const autoAt = end.getTime() + settings.checkout_grace_minutes * 60_000;
    if (now.getTime() >= autoAt) {
      const checkOutAt = new Date(
        Math.max(end.getTime(), new Date(session.check_in_at).getTime()),
      );

      // Close any break still running, capped at the auto check-out moment.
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
        const original = ((breakRows ?? []) as any[]).find(
          (r) => r.id === b.id,
        );
        if (original && !original.ended_at) {
          await db
            .from("work_breaks")
            .update({ ended_at: b.ended_at, minutes: b.minutes })
            .eq("id", b.id);
        }
      }
      const breakTotal = totalBreakMinutes(allBreaks as any, checkOutAt);

      await db
        .from("work_sessions")
        .update({
          check_out_at: checkOutAt.toISOString(),
          auto_checked_out: true,
          break_minutes: breakTotal,
          worked_minutes: cappedWorkedMinutes(
            session.check_in_at,
            checkOutAt,
            settings.max_daily_hours,
            breakTotal,
          ),
        })
        .eq("id", session.id);
      result.autoCheckouts += 1;
      checkoutRows.push({
        userId: person.user_id,
        type: "work_checkout_reminder",
        entityType: "work_session",
        entityId: key,
        message: `You were logged out automatically at ${shortTime(
          person.shift_end_time || settings.end_time,
        )} (standard shift end) because no log out was recorded.`,
      });
      continue;
    }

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
          person.shift_end_time || settings.end_time,
        )} — remember to log out.`,
      });
      result.checkoutReminders += 1;
    }
  }

  if (checkinRows.length > 0) await notify(db, checkinRows);
  if (checkoutRows.length > 0) await notify(db, checkoutRows);

  return result;
}
