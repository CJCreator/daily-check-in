/**
 * Personal shift times (`employees.shift_start_time` / `shift_end_time`).
 *
 * These used to be written straight from the work-hours dashboard in the browser. Migration 0098
 * removes that column grant, so the write goes through this server function: it checks who is
 * asking, validates the times, writes with the service-role client and leaves an audit row.
 *
 * Who may set them: company-wide HR (`people.edit`), anyone who manages policies
 * (`policies.manage`), and the manager of the employee's team (the recorded exception from 0076).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  grantedFrom,
  hasOrgPermission,
  requireOrgPermission,
  type UserClient,
} from "@/lib/authz.server";
import { fields, parseInput } from "@/lib/validation";
import { dbError } from "@/lib/user-message";

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const timeOrBlank = z
  .string()
  .trim()
  .refine((v) => v === "" || TIME.test(v), "Use a time such as 09:30.")
  .transform((v) => (v === "" ? null : v));

/** Both times, or neither (blank means "use the company shift"). Start must be before end. */
export function validateShiftTimes(
  start: string | null,
  end: string | null,
): string | null {
  if ((start === null) !== (end === null)) {
    return "Set both a start and an end time, or clear both.";
  }
  if (start !== null && end !== null && start.slice(0, 5) >= end.slice(0, 5)) {
    return "The shift must start before it ends.";
  }
  return null;
}

export const setEmployeeShift = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    parseInput(
      z.object({
        employeeId: fields.id("Employee"),
        start: timeOrBlank,
        end: timeOrBlank,
      }),
    ),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const problem = validateShiftTimes(data.start, data.end);
    if (problem) throw new Error(problem);

    const db = (await import("@/integrations/supabase/client.server"))
      .supabaseAdmin;
    const { data: employee, error } = await db
      .from("employees")
      .select("id, team_id, shift_start_time, shift_end_time")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (error) throw dbError(error, "Could not load employee details.");
    if (!employee) throw new Error("Employee not found.");

    const orgWide =
      (await hasOrgPermission(supabase, "people.edit")) ||
      (await hasOrgPermission(supabase, "policies.manage"));
    if (!orgWide) {
      const manages = employee.team_id
        ? await supabase.rpc("can_manage_team", { _team_id: employee.team_id })
        : { data: false, error: null };
      if (!grantedFrom(manages.data, manages.error)) {
        throw new Error("You cannot change this person's shift times.");
      }
    }

    const { error: updateError } = await db
      .from("employees")
      .update({ shift_start_time: data.start, shift_end_time: data.end })
      .eq("id", data.employeeId);
    if (updateError)
      throw dbError(updateError, "Could not update employee details.");

    const { recordCriticalAudit } = await import("@/lib/audit-events.server");
    await recordCriticalAudit(db, {
      actorUserId: userId,
      action: "employee_shift_changed",
      entityType: "employees",
      entityId: data.employeeId,
      metadata: {
        employeeId: data.employeeId,
        previousStart: employee.shift_start_time,
        previousEnd: employee.shift_end_time,
        start: data.start,
        end: data.end,
      },
    });
    return { ok: true as const };
  });

const DENIED_STANDARDS =
  "Only people who can manage policies can change the standard shift.";

const standardsSchema = z.object({
  startTime: z.string().trim().regex(TIME, "Use a time such as 09:30."),
  endTime: z.string().trim().regex(TIME, "Use a time such as 18:30."),
  maxDailyHours: z
    .number()
    .finite()
    .min(1, "The daily cap must be at least 1 hour.")
    .max(24, "The daily cap cannot exceed 24 hours."),
});

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

/**
 * Organization shift standards (`work_shift_settings`, row 1). Checks `policies.manage` first,
 * then validates, writes, and records a critical audit row. If the audit row cannot be written
 * the previous standards are put back, so a change never survives without its audit trail.
 */
export async function saveShiftStandardsCore(
  ctx: { supabase: UserClient; db: AdminClient; userId: string },
  input: unknown,
): Promise<{ ok: true }> {
  await requireOrgPermission(ctx.supabase, "policies.manage", DENIED_STANDARDS);
  const parsed = parseInput(standardsSchema)(input);
  const problem = validateShiftTimes(parsed.startTime, parsed.endTime);
  if (problem) throw new Error(problem);

  const start = parsed.startTime.slice(0, 5);
  const end = parsed.endTime.slice(0, 5);
  const table = () => ctx.db.from("work_shift_settings");

  const { data: previous, error: loadError } = await table()
    .select("start_time, end_time, max_daily_hours")
    .eq("id", 1)
    .maybeSingle();
  if (loadError)
    throw dbError(loadError, "Could not load work shift settings.");
  if (!previous) throw new Error("Shift standards are not configured.");

  const { error: updateError } = await table()
    .update({
      start_time: start,
      end_time: end,
      max_daily_hours: parsed.maxDailyHours,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);
  if (updateError)
    throw dbError(updateError, "Could not update work shift settings.");

  const { recordCriticalAudit } = await import("@/lib/audit-events.server");
  try {
    await recordCriticalAudit(ctx.db, {
      actorUserId: ctx.userId,
      action: "update_shift_standards",
      entityType: "work_shift_settings",
      entityId: "1",
      metadata: {
        previousStart: previous.start_time,
        previousEnd: previous.end_time,
        previousMaxDailyHours: previous.max_daily_hours,
        start,
        end,
        maxDailyHours: parsed.maxDailyHours,
      },
    });
  } catch (auditError) {
    const { error: restoreError } = await table()
      .update({
        start_time: previous.start_time,
        end_time: previous.end_time,
        max_daily_hours: previous.max_daily_hours,
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);
    if (restoreError) {
      console.error(
        "[saveShiftStandards] Could not restore previous shift standards:",
        restoreError,
      );
      const cause =
        auditError instanceof Error
          ? auditError.message
          : "Could not record audit log.";
      throw new Error(
        `${cause} The previous shift standards could not be restored.`,
      );
    }
    throw auditError;
  }
  return { ok: true as const };
}

export const saveShiftStandards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(parseInput(standardsSchema))
  .handler(async ({ data, context }) => {
    const db = (await import("@/integrations/supabase/client.server"))
      .supabaseAdmin;
    return saveShiftStandardsCore(
      { supabase: context.supabase, db, userId: context.userId },
      data,
    );
  });
