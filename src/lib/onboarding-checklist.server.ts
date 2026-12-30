/**
 * Server side of the onboarding checklist and probation: creating a new hire's checklist
 * and probation dates, and the daily reminders. Nothing here checks who the caller is; the server
 * functions in onboarding-checklist.functions.ts do that before they call in.
 */

import {
  DEFAULT_PROBATION_MONTHS,
  DEFAULT_REVIEW_REMINDER_DAYS,
  isIsoDate,
  pickReviewerUserIds,
  probationEndDate,
  probationReminderMessage,
  probationReminderWindow,
  taskDueDate,
} from "@/lib/onboarding-checklist";
import { userIdsWithOrgPermission } from "@/lib/documents.server";
import { notify } from "@/lib/notify.server";
import { addDaysIso } from "@/lib/timezone";
import { dbError } from "@/lib/server-utils.server";

type Db = any;

type OnboardingSettings = {
  probation_months: number;
  review_reminder_days: number;
};

export type ChecklistResult = {
  ok: boolean;
  tasksCreated: number;
  probationEndDate: string | null;
  /** Plain-language reason shown to the person onboarding, set only when ok is false. */
  warning?: string;
};

export async function loadOnboardingSettings(
  db: Db,
): Promise<OnboardingSettings> {
  const { data, error } = await db
    .from("onboarding_settings")
    .select("probation_months, review_reminder_days")
    .eq("id", true)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load onboarding settings.");
  return {
    probation_months: data?.probation_months ?? DEFAULT_PROBATION_MONTHS,
    review_reminder_days:
      data?.review_reminder_days ?? DEFAULT_REVIEW_REMINDER_DAYS,
  };
}

/**
 * Creates the checklist and sets the probation end date for a new hire. Safe to call twice: tasks
 * are unique per (employee, template key) and existing ones are left alone. It never throws. A
 * failure is audited and returned as a warning so the hire itself is not rolled back.
 */
export async function createOnboardingChecklist(
  db: Db,
  input: { employeeId: string; joinDate: string; actorUserId: string },
): Promise<ChecklistResult> {
  const { recordAuditLog } = await import("@/lib/security");
  try {
    if (!isIsoDate(input.joinDate))
      throw new Error("The join date is invalid.");
    const settings = await loadOnboardingSettings(db);

    const { data: templates, error: tplErr } = await db
      .from("onboarding_task_templates")
      .select("key, title, category, owner, due_offset_days, required")
      .eq("active", true)
      .order("sort_order");
    if (tplErr)
      throw dbError(tplErr, "Could not load onboarding task templates.");

    const rows = ((templates ?? []) as any[]).map((t) => ({
      employee_id: input.employeeId,
      template_key: t.key,
      title: t.title,
      category: t.category,
      owner: t.owner,
      due_on: taskDueDate(input.joinDate, t.due_offset_days),
      required: t.required,
    }));

    let tasksCreated = 0;
    if (rows.length > 0) {
      const { data: inserted, error } = await db
        .from("onboarding_tasks")
        .upsert(rows, {
          onConflict: "employee_id,template_key",
          ignoreDuplicates: true,
        })
        .select("id");
      if (error) throw dbError(error, "Could not load onboarding tasks.");
      tasksCreated = inserted?.length ?? 0;
    }

    const endDate = probationEndDate(input.joinDate, settings.probation_months);
    const { error: probErr } = await db
      .from("employees")
      .update({
        probation_status: endDate ? "on_probation" : "confirmed",
        probation_end_date: endDate,
        probation_confirmed_on: null,
      })
      .eq("id", input.employeeId);
    if (probErr) throw dbError(probErr, "Could not update employee details.");

    await recordAuditLog(db, {
      actorUserId: input.actorUserId,
      action: "onboarding_checklist_created",
      entityType: "employees",
      entityId: input.employeeId,
      metadata: {
        tasksCreated,
        probationEndDate: endDate,
        probationMonths: settings.probation_months,
      },
    });
    return { ok: true, tasksCreated, probationEndDate: endDate };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Onboarding checklist could not be created:", message);
    await recordAuditLog(db, {
      actorUserId: input.actorUserId,
      action: "onboarding_checklist_failed",
      entityType: "employees",
      entityId: input.employeeId,
      metadata: { error: message },
    });
    return {
      ok: false,
      tasksCreated: 0,
      probationEndDate: null,
      warning:
        "The person was added, but their onboarding checklist and probation dates could not be set up. The failure is recorded in the audit log; tell HR so it can be put right.",
    };
  }
}

type ReminderDeps = {
  notify: (...args: Parameters<typeof notify>) => Promise<boolean | void>;
  userIdsWithOrgPermission: typeof userIdsWithOrgPermission;
};
const DEFAULT_DEPS: ReminderDeps = { notify, userIdsWithOrgPermission };

type PersonRow = {
  id: string;
  name: string;
  user_id: string | null;
  team_id: string | null;
  reporting_manager_id: string | null;
};

/** The reporting manager's sign-in, else the team lead's, else null, for each person. */
async function reviewerUserIds(
  db: Db,
  people: PersonRow[],
): Promise<
  Map<string, { managerUserId: string | null; leadUserId: string | null }>
> {
  const managerIds = [
    ...new Set(people.map((p) => p.reporting_manager_id).filter(Boolean)),
  ] as string[];
  const teamIds = [
    ...new Set(people.map((p) => p.team_id).filter(Boolean)),
  ] as string[];

  const managerUser = new Map<string, string | null>();
  if (managerIds.length > 0) {
    const { data, error } = await db
      .from("employees")
      .select("id, user_id")
      .in("id", managerIds);
    if (error) throw dbError(error, "Could not load reporting managers.");
    for (const m of data ?? []) managerUser.set(m.id, m.user_id);
  }
  const teamLead = new Map<string, string | null>();
  if (teamIds.length > 0) {
    const { data: teams, error: teamsError } = await db
      .from("teams")
      .select("id, lead_employee_id")
      .in("id", teamIds);
    if (teamsError) throw dbError(teamsError, "Could not load teams.");
    const leadIds = [
      ...new Set(
        (teams ?? []).map((t: any) => t.lead_employee_id).filter(Boolean),
      ),
    ] as string[];
    const leadUser = new Map<string, string | null>();
    if (leadIds.length > 0) {
      const { data: leads, error: leadsError } = await db
        .from("employees")
        .select("id, user_id")
        .in("id", leadIds);
      if (leadsError) throw dbError(leadsError, "Could not load team leads.");
      for (const l of leads ?? []) leadUser.set(l.id, l.user_id);
    }
    for (const t of teams ?? [])
      teamLead.set(t.id, leadUser.get(t.lead_employee_id) ?? null);
  }

  const out = new Map<
    string,
    { managerUserId: string | null; leadUserId: string | null }
  >();
  for (const p of people) {
    const leadUserId = p.team_id ? (teamLead.get(p.team_id) ?? null) : null;
    out.set(p.id, {
      managerUserId: p.reporting_manager_id
        ? (managerUser.get(p.reporting_manager_id) ?? null)
        : null,
      // A person never reviews their own probation.
      leadUserId: leadUserId && leadUserId !== p.user_id ? leadUserId : null,
    });
  }
  return out;
}

type ProbationRunResult = { reminders: number; people: number };

/**
 * Probation review reminders. The reporting manager (else team lead, else HR) and HR hear about
 * each person once in the reminder window before the end date and once on the day. Each reminder
 * is claimed in probation_review_notices before it is sent, so a re-run never duplicates it.
 */
export async function sendProbationReviewReminders(
  db: Db,
  today: string,
  deps: ReminderDeps = DEFAULT_DEPS,
): Promise<ProbationRunResult> {
  const settings = await loadOnboardingSettings(db);
  const { data, error } = await db
    .from("employees")
    .select(
      "id, name, user_id, team_id, reporting_manager_id, probation_end_date",
    )
    .in("probation_status", ["on_probation", "extended"])
    .eq("active", true)
    .not("probation_end_date", "is", null)
    .gte("probation_end_date", today)
    .lte(
      "probation_end_date",
      addDaysIso(today, settings.review_reminder_days),
    );
  if (error) throw dbError(error, "Could not load employee details.");
  const people = (data ?? []) as (PersonRow & { probation_end_date: string })[];
  if (people.length === 0) return { reminders: 0, people: 0 };

  const reviewers = await reviewerUserIds(db, people);
  const hrUserIds = await deps.userIdsWithOrgPermission(db, "people.edit");
  let reminders = 0;
  let failed = 0;
  let firstError: unknown = null;

  // One person who cannot be reminded about is counted and skipped; the others still get theirs.
  for (const person of people) {
    try {
      const window = probationReminderWindow(
        person.probation_end_date,
        today,
        settings.review_reminder_days,
      );
      if (window === null) continue;

      const { data: claimed, error: claimErr } = await db
        .from("probation_review_notices")
        .upsert(
          {
            employee_id: person.id,
            window_days: window,
            probation_end_date: person.probation_end_date,
          },
          {
            onConflict: "employee_id,window_days,probation_end_date",
            ignoreDuplicates: true,
          },
        )
        .select("employee_id");
      if (claimErr)
        throw dbError(claimErr, "Could not load probation review notices.");
      if (!claimed || claimed.length === 0) continue;

      try {
        const r = reviewers.get(person.id);
        const recipients = new Set<string>([
          ...pickReviewerUserIds({
            managerUserId: r?.managerUserId,
            leadUserId: r?.leadUserId,
            hrUserIds,
          }),
          ...hrUserIds,
        ]);
        if (person.user_id) recipients.delete(person.user_id);
        const message = probationReminderMessage(
          window,
          person.probation_end_date,
          person.name,
        );
        if (
          (await deps.notify(
            db,
            [...recipients].map((userId) => ({
              userId,
              type: "probation_review",
              entityType: "employees",
              entityId: person.id,
              message,
            })),
          )) === false
        ) {
          throw new Error("Could not save the reminder.");
        }
        reminders += 1;
      } catch (err) {
        const { error: releaseErr } = await db
          .from("probation_review_notices")
          .delete()
          .eq("employee_id", person.id)
          .eq("window_days", window)
          .eq("probation_end_date", person.probation_end_date);
        if (releaseErr) {
          console.error(
            "Could not release a probation reminder claim:",
            releaseErr,
          );
        }
        throw err;
      }
    } catch (err) {
      failed += 1;
      firstError ??= err;
      console.error(
        `Failed to send the probation reminder for ${person.id}:`,
        err,
      );
    }
  }

  if (failed > 0) {
    const detail =
      firstError instanceof Error ? firstError.message : String(firstError);
    throw new Error(
      `Probation reminders: ${failed} of ${people.length} people failed (${reminders} sent). First error: ${detail}`,
    );
  }
  return { reminders, people: people.length };
}

function overdueNotices(type: string, counts: Map<string, number>) {
  return [...counts].map(([userId, count]) => ({
    userId,
    type,
    entityType: "onboarding_tasks",
    entityId: null,
    message:
      count === 1
        ? "You have 1 overdue onboarding task."
        : `You have ${count} overdue onboarding tasks.`,
  }));
}

type OverdueRunResult = { recipients: number; tasks: number };

/**
 * One reminder a day to whoever owns an overdue onboarding task: the employee for their own
 * tasks, the reporting manager (else team lead, else HR) for manager tasks, HR for HR tasks.
 * Claimed per task per day in onboarding_task_reminders.
 */
export async function sendOverdueTaskReminders(
  db: Db,
  today: string,
  deps: ReminderDeps = DEFAULT_DEPS,
): Promise<OverdueRunResult> {
  const { data, error } = await db
    .from("onboarding_tasks")
    .select(
      "id, owner, employee:employees!inner(id, name, user_id, team_id, reporting_manager_id, active)",
    )
    .eq("status", "pending")
    .lt("due_on", today)
    .eq("employee.active", true);
  if (error) throw dbError(error, "Could not load onboarding tasks.");
  const tasks = (data ?? []) as {
    id: string;
    owner: "hr" | "manager" | "employee";
    employee: PersonRow;
  }[];
  if (tasks.length === 0) return { recipients: 0, tasks: 0 };

  const reviewers = await reviewerUserIds(
    db,
    tasks.map((t) => t.employee),
  );
  const hrUserIds = await deps.userIdsWithOrgPermission(db, "people.edit");

  const claimedIds: string[] = [];
  const perRecipient = new Map<string, number>();
  // The person's own tasks are on their profile, not on the checklist page.
  const perOwner = new Map<string, number>();
  for (const task of tasks) {
    const { data: claimed, error: claimErr } = await db
      .from("onboarding_task_reminders")
      .upsert(
        { task_id: task.id, reminded_on: today },
        { onConflict: "task_id,reminded_on", ignoreDuplicates: true },
      )
      .select("task_id");
    if (claimErr)
      throw dbError(claimErr, "Could not load onboarding task reminders.");
    if (!claimed || claimed.length === 0) continue;
    claimedIds.push(task.id);

    const r = reviewers.get(task.employee.id);
    const owners =
      task.owner === "employee"
        ? task.employee.user_id
          ? [task.employee.user_id]
          : []
        : task.owner === "hr"
          ? hrUserIds
          : pickReviewerUserIds({
              managerUserId: r?.managerUserId,
              leadUserId: r?.leadUserId,
              hrUserIds,
            });
    const counts = task.owner === "employee" ? perOwner : perRecipient;
    for (const userId of owners)
      counts.set(userId, (counts.get(userId) ?? 0) + 1);
  }

  try {
    if (
      (await deps.notify(db, [
        ...overdueNotices("onboarding_task_overdue", perRecipient),
        ...overdueNotices("onboarding_task_overdue_own", perOwner),
      ])) === false
    ) {
      throw new Error("Could not save the reminder.");
    }
  } catch (err) {
    if (claimedIds.length > 0) {
      const { error: releaseErr } = await db
        .from("onboarding_task_reminders")
        .delete()
        .in("task_id", claimedIds)
        .eq("reminded_on", today);
      if (releaseErr) {
        console.error(
          "Could not release onboarding reminder claims:",
          releaseErr,
        );
      }
    }
    throw err;
  }
  const recipients = new Set([...perRecipient.keys(), ...perOwner.keys()]);
  return { recipients: recipients.size, tasks: claimedIds.length };
}
