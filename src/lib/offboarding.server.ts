/**
 * Scheduled offboarding transitions.
 *
 * `initiateOffboarding` puts someone straight into `clearance_pending` when their last working day
 * is today or earlier, and into `notice_period` when it is still ahead. Nothing moved a person on
 * once that date arrived, so the pipeline stalled until someone remembered. The daily job applies
 * the same rule to people whose date has since come round.
 */

import { isArchivedStatus } from "@/lib/fnf";
import { dbError } from "@/lib/server-utils.server";

type Db = any;

/**
 * The offboarding status to store when someone is (re-)initiated. Before a settlement is drafted
 * HR may correct the last working day either way, so the date decides between `notice_period` and
 * `clearance_pending`. From `settlement_drafted` onwards the person never moves back: re-running
 * initiation must not undo a drafted settlement's place in the pipeline.
 */
export function nextOffboardingStatus(
  current: string | null | undefined,
  lastWorkingDay: string,
  today: string,
): string {
  if (current === "settlement_drafted") return current;
  if (isArchivedStatus(current)) return current as string;
  return lastWorkingDay > today ? "notice_period" : "clearance_pending";
}

export async function advanceNoticePeriodEmployees(
  db: Db,
  today: string,
): Promise<{ advanced: number }> {
  const { data: due, error } = await db
    .from("employees")
    .select("id, name")
    .eq("offboarding_status", "notice_period")
    .lte("last_working_day", today);
  if (error) throw dbError(error, "Could not load employee details.");

  const moved: { id: string; name: string }[] = [];
  for (const employee of (due ?? []) as { id: string; name: string }[]) {
    // Conditional on the status still being notice_period, so a concurrent run (or HR moving the
    // person by hand) is never overwritten or counted twice.
    const { data: rows, error: updateError } = await db
      .from("employees")
      .update({ offboarding_status: "clearance_pending" })
      .eq("id", employee.id)
      .eq("offboarding_status", "notice_period")
      .select("id");
    if (updateError)
      throw dbError(updateError, "Could not load employee details.");
    if (rows && rows.length > 0) moved.push(employee);
  }

  if (moved.length > 0) await notifyHr(db, moved);
  return { advanced: moved.length };
}

/**
 * D6: ends the alumni window. Bans the login first, so a failed ban leaves the
 * row as `alumni` and the next run retries it. Then archives the row.
 */
export async function expireAlumniAccess(
  db: Db,
  nowIso: string,
): Promise<{ expired: number }> {
  const { data: due, error } = await db
    .from("employees")
    .select("id, user_id")
    .eq("offboarding_status", "alumni")
    .lt("alumni_access_until", nowIso);
  if (error) throw dbError(error, "Could not load employee details.");

  let expired = 0;
  for (const employee of (due ?? []) as {
    id: string;
    user_id: string | null;
  }[]) {
    if (employee.user_id) {
      const { error: banError } = await db.auth.admin.updateUserById(
        employee.user_id,
        { ban_duration: "876000h" },
      );
      if (banError) throw dbError(banError, "Could not load employee details.");
    }
    const { data: rows, error: updateError } = await db
      .from("employees")
      .update({ offboarding_status: "settled_and_archived" })
      .eq("id", employee.id)
      .eq("offboarding_status", "alumni")
      .select("id");
    if (updateError)
      throw dbError(updateError, "Could not load employee details.");
    if (rows && rows.length > 0) expired += 1;
  }
  return { expired };
}

async function notifyHr(db: Db, moved: { id: string; name: string }[]) {
  const { notify } = await import("@/lib/notify.server");
  const { data: hr } = await db
    .from("user_roles")
    .select("user_id")
    .eq("role", "hr_admin");
  const hrUserIds = ((hr ?? []) as { user_id: string }[]).map((r) => r.user_id);
  if (hrUserIds.length === 0) return;

  await notify(
    db,
    moved.flatMap((employee) =>
      hrUserIds.map((userId) => ({
        userId,
        type: "offboarding_clearance",
        entityType: "employee",
        entityId: employee.id,
        message: `${employee.name}'s last working day has arrived. Clearance checkpoints are now open.`,
      })),
    ),
  );
}
