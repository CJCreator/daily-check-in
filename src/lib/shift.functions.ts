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
import { grantedFrom, hasOrgPermission } from "@/lib/authz.server";
import { fields, parseInput } from "@/lib/validation";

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
    if (error) throw new Error(error.message);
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
    if (updateError) throw new Error(updateError.message);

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
