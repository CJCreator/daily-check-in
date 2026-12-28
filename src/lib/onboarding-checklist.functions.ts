import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  hasOrgPermission,
  hasPermission,
  requireOrgPermission,
  requirePermission,
} from "@/lib/authz.server";
import {
  applyProbationDecision,
  isIsoDate,
  isTaskStatus,
  TASK_OWNERS,
  type ProbationStatus,
  type TaskOwner,
  type TaskStatus,
} from "@/lib/onboarding-checklist";
import { getTodayInIst } from "@/lib/timezone";
import { dbError } from "@/lib/user-message";

export type OnboardingTaskRow = {
  id: string;
  employee_id: string;
  template_key: string;
  title: string;
  category: string;
  owner: TaskOwner;
  due_on: string;
  required: boolean;
  status: TaskStatus;
  completed_at: string | null;
  note: string | null;
  employee: {
    id: string;
    name: string;
    employee_code: string | null;
    join_date: string | null;
  } | null;
};

type OnboardingOverview = {
  /** Whether the caller is HR: may waive, reopen, confirm and extend. */
  canManage: boolean;
  tasks: OnboardingTaskRow[];
};

export type ProbationRow = {
  id: string;
  name: string;
  employee_code: string | null;
  join_date: string | null;
  probation_end_date: string | null;
  probation_status: ProbationStatus;
};

type ProbationOverview = { canManage: boolean; people: ProbationRow[] };

export type OnboardingSettingsRow = {
  probation_months: number;
  review_reminder_days: number;
};

const TASK_COLUMNS =
  "id, employee_id, template_key, title, category, owner, due_on, required, status, completed_at, note, employee:employees(id, name, employee_code, join_date)";

const VIEW_DENIED = "You can't see onboarding checklists.";
const MANAGE_DENIED = "Only HR can do this.";

type AdminClient = Awaited<
  typeof import("@/integrations/supabase/client.server")
>["supabaseAdmin"];

async function admin(): Promise<AdminClient> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function uuid(value: unknown, label: string): string {
  const s = String(value ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Error(`${label} is required.`);
  return s;
}

/** Open tasks (or all, when includeClosed) for the people the caller may see. Row-level security scopes them. */
export const listOnboardingTasks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input?: { owner?: TaskOwner | "all"; includeClosed?: boolean }) => {
      const owner = input?.owner ?? "all";
      if (owner !== "all" && !TASK_OWNERS.includes(owner))
        throw new Error("Unknown task owner.");
      return { owner, includeClosed: !!input?.includeClosed };
    },
  )
  .handler(async ({ data, context }): Promise<OnboardingOverview> => {
    await requirePermission(context.supabase, "people.view", VIEW_DENIED);
    const canManage = await hasOrgPermission(context.supabase, "people.edit");
    let query = context.supabase
      .from("onboarding_tasks")
      .select(TASK_COLUMNS)
      .order("due_on");
    if (!data.includeClosed) query = query.eq("status", "pending");
    if (data.owner !== "all") query = query.eq("owner", data.owner);
    const { data: rows, error } = await query;
    if (error) throw dbError(error, "Could not load onboarding tasks.");
    return { canManage, tasks: (rows ?? []) as unknown as OnboardingTaskRow[] };
  });

/** The signed-in employee's own tasks that they are the owner of. */
export const listMyOnboardingTasks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OnboardingTaskRow[]> => {
    const { data: me, error: meErr } = await context.supabase
      .from("employees")
      .select("id")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (meErr) throw dbError(meErr, "Could not load employee details.");
    if (!me) return [];
    const { data, error } = await context.supabase
      .from("onboarding_tasks")
      .select(TASK_COLUMNS)
      .eq("employee_id", me.id)
      .eq("owner", "employee")
      .order("due_on");
    if (error) throw dbError(error, "Could not load onboarding tasks.");
    return (data ?? []) as unknown as OnboardingTaskRow[];
  });

/**
 * Marks a task done, waived or open again. HR may do any of it; the employee may finish their
 * own tasks; a manager or team lead may finish manager-owned tasks for people in their scope.
 */
export const updateOnboardingTask = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: { taskId: string; status: TaskStatus; note?: string | null }) => {
      if (!isTaskStatus(input?.status)) throw new Error("Unknown task status.");
      const note = input?.note ? String(input.note).trim().slice(0, 500) : null;
      return {
        taskId: uuid(input?.taskId, "Task"),
        status: input.status,
        note,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: task, error: taskErr } = await db
      .from("onboarding_tasks")
      .select("id, employee_id, owner, status, title")
      .eq("id", data.taskId)
      .maybeSingle();
    if (taskErr) throw dbError(taskErr, "Could not load onboarding tasks.");
    if (!task) throw new Error("Task not found.");

    const isHr = await hasOrgPermission(context.supabase, "people.edit");
    if (!isHr) {
      if (data.status !== "done")
        throw new Error("Only HR can waive or reopen a task.");
      const { data: me, error: meErr } = await context.supabase
        .from("employees")
        .select("id")
        .eq("user_id", context.userId)
        .maybeSingle();
      if (meErr) throw dbError(meErr, "Could not load employee details.");
      const isSelf = !!me && me.id === task.employee_id;
      const allowed =
        task.owner === "employee"
          ? isSelf
          : task.owner === "manager"
            ? !isSelf &&
              (await hasPermission(
                context.supabase,
                "people.view",
                task.employee_id,
              ))
            : false;
      if (!allowed) throw new Error("This task is not yours to complete.");
    }

    const closing = data.status !== "pending";
    const { error } = await db
      .from("onboarding_tasks")
      .update({
        status: data.status,
        completed_by: closing ? context.userId : null,
        completed_at: closing ? new Date().toISOString() : null,
        note: data.note,
      })
      .eq("id", task.id);
    if (error) throw dbError(error, "Could not update onboarding tasks.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(db, {
      actorUserId: context.userId,
      action: `onboarding_task_${data.status}`,
      entityType: "onboarding_tasks",
      entityId: task.id,
      metadata: {
        employeeId: task.employee_id,
        title: task.title,
        from: task.status,
        note: data.note,
      },
    });
    return { ok: true as const };
  });

/** People on probation (or extended), soonest end date first. */
export const listProbation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ProbationOverview> => {
    await requirePermission(context.supabase, "people.view", VIEW_DENIED);
    const canManage = await hasOrgPermission(context.supabase, "people.edit");
    const { data, error } = await context.supabase
      .from("employees")
      .select(
        "id, name, employee_code, join_date, probation_end_date, probation_status",
      )
      .eq("active", true)
      .in("probation_status", ["on_probation", "extended"])
      .order("probation_end_date", { ascending: true, nullsFirst: false });
    if (error) throw dbError(error, "Could not load employee details.");
    return { canManage, people: (data ?? []) as unknown as ProbationRow[] };
  });

/** HR confirms or extends someone's probation. Audited as critical: a failed audit write fails the change. */
export const decideProbation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      employeeId: string;
      action: "confirm" | "extend";
      newEndDate?: string | null;
    }) => {
      if (input?.action !== "confirm" && input?.action !== "extend")
        throw new Error("Choose confirm or extend.");
      if (input.action === "extend" && !isIsoDate(input.newEndDate))
        throw new Error("A valid new end date is required.");
      return {
        employeeId: uuid(input.employeeId, "Employee"),
        action: input.action,
        newEndDate: input.newEndDate ?? null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await requireOrgPermission(context.supabase, "people.edit", MANAGE_DENIED);
    const db = await admin();
    const { data: emp, error: empErr } = await db
      .from("employees")
      .select("id, name, probation_end_date, probation_status")
      .eq("id", data.employeeId)
      .maybeSingle();
    if (empErr) throw dbError(empErr, "Could not load employee details.");
    if (!emp) throw new Error("Employee not found.");
    const current = {
      probation_end_date: emp.probation_end_date as string | null,
      probation_status: emp.probation_status as ProbationStatus,
    };
    const next = applyProbationDecision(
      current,
      data.action === "confirm"
        ? { action: "confirm", confirmedOn: getTodayInIst() }
        : { action: "extend", newEndDate: data.newEndDate as string },
    );
    const { error } = await db.from("employees").update(next).eq("id", emp.id);
    if (error) throw dbError(error, "Could not update employee details.");

    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action:
          data.action === "confirm"
            ? "probation_confirmed"
            : "probation_extended",
        entityType: "employees",
        entityId: emp.id,
        metadata: { before: current, after: next },
      },
      { critical: true },
    );
    return { ok: true as const };
  });

export const getOnboardingSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<OnboardingSettingsRow & { canEdit: boolean }> => {
      const canEdit = await hasOrgPermission(
        context.supabase,
        "policies.manage",
      );
      if (
        !canEdit &&
        !(await hasOrgPermission(context.supabase, "people.edit"))
      )
        throw new Error(MANAGE_DENIED);
      const { loadOnboardingSettings } =
        await import("@/lib/onboarding-checklist.server");
      return { ...(await loadOnboardingSettings(await admin())), canEdit };
    },
  );

export const saveOnboardingSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: OnboardingSettingsRow) => {
    const months = Number(input?.probation_months);
    const days = Number(input?.review_reminder_days);
    if (!Number.isInteger(months) || months < 0 || months > 24)
      throw new Error("Probation length must be 0 to 24 months.");
    if (!Number.isInteger(days) || days < 0 || days > 60)
      throw new Error("Reminder days must be 0 to 60.");
    return { probation_months: months, review_reminder_days: days };
  })
  .handler(async ({ data, context }) => {
    await requireOrgPermission(
      context.supabase,
      "policies.manage",
      "Only HR can change onboarding settings.",
    );
    const db = await admin();
    const { loadOnboardingSettings } =
      await import("@/lib/onboarding-checklist.server");
    const before = await loadOnboardingSettings(db);
    const { error } = await db.from("onboarding_settings").upsert({
      id: true,
      ...data,
      updated_at: new Date().toISOString(),
      updated_by: context.userId,
    });
    if (error) throw dbError(error, "Could not save onboarding settings.");
    const { recordAuditLog } = await import("@/lib/security");
    await recordAuditLog(
      db,
      {
        actorUserId: context.userId,
        action: "onboarding_settings_updated",
        entityType: "onboarding_settings",
        entityId: null,
        metadata: { before, after: data },
      },
      { critical: true },
    );
    return { ok: true as const };
  });
