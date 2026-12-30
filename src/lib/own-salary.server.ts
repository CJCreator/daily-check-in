/**
 * Who may change an HR person's own salary: another active HR person when there is one. A lone HR
 * person may, and every Admin is told. "Active" follows admin_may_decide_request in the database.
 */
import { dbError } from "@/lib/user-message";
import { notify, usersWithRole } from "@/lib/notify.server";
import { getTodayInIst } from "@/lib/timezone";

export const OWN_SALARY_MESSAGE =
  "Another HR person has to change your own salary.";

/** Throws when someone else must do it. Returns what to run once the change is saved. */
export async function guardOwnSalaryChange(
  db: any,
  change: {
    employeeId: string;
    actorUserId: string;
    action: "recorded" | "withdrew";
  },
): Promise<() => Promise<void>> {
  const nothing = async () => {};
  const { data: target, error } = await db
    .from("employees")
    .select("id, name, user_id")
    .eq("id", change.employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load the employee.");
  if (!target || target.user_id !== change.actorUserId) return nothing;

  const others = (await usersWithRole(db, "hr_admin")).filter(
    (id) => id !== change.actorUserId,
  );
  if (others.length) {
    const { data: rows, error: othersError } = await db
      .from("employees")
      .select("active, status, exit_date, last_working_day")
      .in("user_id", others);
    if (othersError)
      throw dbError(othersError, "Could not check who else is in HR.");
    const today = getTodayInIst();
    const another = (rows ?? []).some(
      (r: any) =>
        r.active &&
        r.status === "active" &&
        (r.last_working_day ?? r.exit_date ?? "9999-12-31") >= today,
    );
    if (another) throw new Error(OWN_SALARY_MESSAGE);
  }

  return async () => {
    const admins = await usersWithRole(db, "admin");
    await notify(
      db,
      admins.map((userId) => ({
        userId,
        type: "own_salary_changed",
        entityType: "employees",
        entityId: target.id,
        message: `${target.name}, the only active HR person, ${change.action} a change to their own salary.`,
      })),
    );
  };
}
