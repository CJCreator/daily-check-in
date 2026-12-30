/**
 * Server-side notification inserts. Called from the same place each triggering
 * event already happens — never from a polling job.
 */

import type { ChainStage } from "@/lib/approval";
import { approverRoleForStage } from "@/lib/approval-authority";
import type { Role } from "@/lib/roles";
import { dbError } from "@/lib/server-utils.server";

type Db = any;

type NotifyRow = {
  userId: string | null | undefined;
  type: string;
  entityType?: string | null;
  entityId?: string | null;
  message: string;
};

// Cache to debounce runBlockers scans (at most once per run per 60 seconds)
export const lastBlockerScanByRun = new Map<string, number>();

export function _resetBlockerScanCache(): void {
  lastBlockerScanByRun.clear();
}

/**
 * Events that may be forwarded to the shared Zoho Cliq channel. Cliq text is
 * always one of the fixed strings below: it never includes employee names,
 * dates, reasons, notes or any other free text.
 */
type CliqEvent =
  "approval_waiting" | "payroll_ready" | "announcement" | "generic";

const CLIQ_EVENT_TEXT: Record<CliqEvent, string> = {
  approval_waiting:
    "A request is waiting for your approval. Open CheckInDaily to review it.",
  payroll_ready:
    "A payroll run is ready for review. Open CheckInDaily to continue.",
  announcement:
    "A new announcement has been posted. Open CheckInDaily to read it.",
  generic:
    "There is an update in CheckInDaily. Open CheckInDaily to review it.",
};

const CLIQ_EVENT_BY_TITLE: Record<string, CliqEvent> = {
  "Leave Approval Needed": "approval_waiting",
  "Payroll Ready": "payroll_ready",
  "Company Announcement": "announcement",
};

/**
 * Upper bound on how long a Cliq webhook call may hold up its caller. A timeout
 * is reported as a failed delivery (returns false and logs), never as success.
 */
const CLIQ_WEBHOOK_TIMEOUT_MS = 3000;

export async function sendZohoCliqEvent(
  event: CliqEvent,
  title?: string,
  db?: Db,
): Promise<boolean> {
  const webhookUrl = process.env["ZOHO_CLIQ_WEBHOOK_URL"];
  if (!webhookUrl) return false;

  try {
    const payload = {
      text: CLIQ_EVENT_TEXT[event],
      card: title ? { title, theme: "prompt" } : undefined,
    };
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(CLIQ_WEBHOOK_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Status code only: never the response body or the webhook URL.
      console.error(
        "Zoho Cliq notification rejected with HTTP status:",
        res.status,
      );
      await recordNoticeFailure(
        db,
        "cliq_not_sent",
        `${event} (HTTP ${res.status})`,
      );
      return false;
    }
    return true;
  } catch (err) {
    // Log name and message only. The webhook URL is redacted in case the
    // runtime's error message echoes it (e.g. a malformed-URL error).
    const { name, message } = describeError(err);
    const sanitizedError = webhookUrl
      ? message.split(webhookUrl).join("[webhook-url]")
      : message;
    console.error(
      "Failed to deliver Zoho Cliq notification:",
      name,
      sanitizedError,
    );
    await recordNoticeFailure(db, "cliq_not_sent", `${event} (${name})`);
    return false;
  }
}

type EventWriter = {
  from: (table: "system_events") => {
    insert: (row: {
      kind: "notice_not_saved" | "cliq_not_sent";
      detail: string;
      item_count: number;
    }) => PromiseLike<{ error: { code?: string; message: string } | null }>;
  };
};

/**
 * Keeps a failed notice for System health. `detail` must hold no name, message or other personal
 * text. Never throws: before update 0182 this only reaches the server log.
 */
export async function recordNoticeFailure(
  db: unknown,
  kind: "notice_not_saved" | "cliq_not_sent",
  detail: string,
  count = 1,
): Promise<void> {
  try {
    const client = ((db as { from?: unknown } | undefined)?.from
      ? db
      : (await import("@/integrations/supabase/client.server"))
          .supabaseAdmin) as unknown as EventWriter;
    const { error } = await client
      .from("system_events")
      .insert({ kind, detail: detail.slice(0, 200), item_count: count });
    if (error)
      console.error(
        "Could not record a failed notice:",
        error.code ?? error.message,
      );
  } catch (err) {
    console.error("Could not record a failed notice:", err);
  }
}

function describeError(err: unknown): { name: string; message: string } {
  if (err instanceof Error) {
    return { name: err.name, message: err.message };
  }
  return { name: "UnknownError", message: String(typeof err) };
}

/**
 * Legacy text entry point. The text argument is intentionally NOT forwarded:
 * the Cliq message is chosen from the card title, so free text passed by a
 * caller (announcement bodies, names) can never reach
 * the shared channel.
 */
export async function sendZohoCliqNotification(
  _text: string,
  title?: string,
  db?: Db,
): Promise<boolean> {
  const event = (title && CLIQ_EVENT_BY_TITLE[title]) || "generic";
  return sendZohoCliqEvent(event, title, db);
}

/**
 * Saves the notification rows and forwards approval and payroll alerts to Cliq.
 * Returns false when the rows could not be saved, so a job can retry. Never throws.
 */
export async function notify(db: Db, rows: NotifyRow[]): Promise<boolean> {
  let saved = true;
  const payload = rows
    .filter((r) => !!r.userId)
    .map((r) => ({
      user_id: r.userId as string,
      type: r.type,
      related_entity_type: r.entityType ?? null,
      related_entity_id: r.entityId ?? null,
      message: r.message,
    }));

  if (payload.length > 0) {
    const { error } = await db.from("notifications").insert(payload);
    if (error) {
      saved = false;
      console.error(
        "[Notifications] Failed to insert notification rows:",
        error,
      );
      const types = [...new Set(payload.map((p) => p.type))].join(", ");
      await recordNoticeFailure(
        db,
        "notice_not_saved",
        `${types} (code ${error.code ?? "none"})`,
        payload.length,
      );
    }
  }

  // The channel is shared, so one post for each event, however many people must act on it.
  const cliqAlerts = [
    ...new Map(
      rows
        .filter(
          (r) => r.type === "approval_waiting" || r.type === "payroll_ready",
        )
        .map((r) => [
          JSON.stringify([r.type, r.entityType, r.entityId, r.message]),
          r,
        ]),
    ).values(),
  ];
  // Dispatch concurrently so N hanging webhooks cost about one timeout, not N.
  // Still awaited (not fire-and-forget) so Workers runtime does not abort
  // the fetches. allSettled keeps a failed alert from rejecting notify().
  // sendZohoCliqEvent logs its own failures.
  await Promise.allSettled(
    cliqAlerts.map((alert) => {
      const event: CliqEvent =
        alert.type === "payroll_ready" ? "payroll_ready" : "approval_waiting";
      const title =
        alert.type === "payroll_ready"
          ? "Payroll Ready"
          : alert.entityType === "leave_request"
            ? "Leave Approval Needed"
            : "Approval Needed";
      return sendZohoCliqEvent(event, title, db);
    }),
  );
  return saved;
}

/** Only accounts that have actually signed in can act — pending ones can't. */
export async function userIdsForEmployees(
  db: Db,
  employeeIds: string[],
): Promise<string[]> {
  if (employeeIds.length === 0) return [];
  const { data, error } = await db
    .from("employees")
    .select("user_id, status, active")
    .in("id", employeeIds);
  if (error) throw dbError(error, "Could not load the approvers.");
  return (
    (data ?? []) as {
      user_id: string | null;
      status: string;
      active: boolean;
    }[]
  )
    .filter((r) => !!r.user_id && r.status === "active" && r.active)
    .map((r) => r.user_id as string);
}

export async function employeeUserId(
  db: Db,
  employeeId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("employees")
    .select("user_id")
    .eq("id", employeeId)
    .maybeSingle();
  if (error) {
    console.error("Could not load the employee's sign-in:", error);
    return null;
  }
  return (data?.user_id as string | null) ?? null;
}

/** Like employeeUserId, but a failed read throws: a missing id must not look like "no requester". */
async function requesterUserId(
  db: Db,
  employeeId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("employees")
    .select("user_id")
    .eq("id", employeeId)
    .maybeSingle();
  if (error) throw dbError(error, "Could not load the requester.");
  return (data?.user_id as string | null) ?? null;
}

export async function usersWithRole(db: Db, role: Role): Promise<string[]> {
  const { data, error } = await db
    .from("user_roles")
    .select("user_id")
    .eq("role", role);
  if (error) throw dbError(error, "Could not load the approvers.");
  return ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
}

/** The people who can act on one stage for one employee — same scoping as canActOnStage. */
export async function stageApproverUserIds(
  db: Db,
  stage: ChainStage,
  targetEmployeeId: string,
): Promise<string[]> {
  const targetUserId = await requesterUserId(db, targetEmployeeId);
  const approverRole = approverRoleForStage(stage);

  let approverIds: string[] = [];
  if (approverRole === "hr_admin") {
    approverIds = await usersWithRole(db, "hr_admin");
  } else {
    const { data: target, error: targetError } = await db
      .from("employees")
      .select("team_id")
      .eq("id", targetEmployeeId)
      .maybeSingle();
    if (targetError) throw dbError(targetError, "Could not load the employee.");
    if (!target?.team_id) return [];

    if (approverRole === "team_lead") {
      const [teamRes, linksRes] = await Promise.all([
        db
          .from("teams")
          .select("lead_employee_id")
          .eq("id", target.team_id)
          .maybeSingle(),
        db
          .from("manager_teams")
          .select("manager_employee_id")
          .eq("team_id", target.team_id),
      ]);
      if (teamRes.error || linksRes.error) {
        throw dbError(
          (teamRes.error ?? linksRes.error) as { message: string },
          "Could not load the approvers.",
        );
      }
      const team = teamRes.data;
      const links = linksRes.data;
      const managerIds = (
        (links ?? []) as { manager_employee_id: string }[]
      ).map((link) => link.manager_employee_id);
      approverIds = await userIdsForEmployees(db, [
        ...(team?.lead_employee_id ? [team.lead_employee_id] : []),
        ...managerIds,
      ]);
    } else {
      const { data: links, error: linksError } = await db
        .from("manager_teams")
        .select("manager_employee_id")
        .eq("team_id", target.team_id);
      if (linksError)
        throw dbError(linksError, "Could not load the approvers.");
      approverIds = await userIdsForEmployees(
        db,
        ((links ?? []) as { manager_employee_id: string }[]).map(
          (l) => l.manager_employee_id,
        ),
      );
    }
  }

  // Always exclude the requester's own user ID so they cannot approve their own request.
  return approverIds.filter((id) => id !== targetUserId);
}

/**
 * Who hears about a stuck HR step (a timed-out HR stage, an HR stage nobody can act on, or a request
 * with no route): every HR and Admin user except the requester. When the
 * requester is the only HR user, the Admin users still receive it, so the notice never goes only to
 * the person who raised the request.
 */
export async function hrEscalationUserIds(
  db: Db,
  requesterEmployeeId: string,
): Promise<string[]> {
  const requester = await requesterUserId(db, requesterEmployeeId);
  const hr = await usersWithRole(db, "hr_admin");
  const admins = await usersWithRole(db, "admin");
  return [...new Set([...hr, ...admins])].filter(
    (id) => !!id && id !== requester,
  );
}

/**
 * After a leave request resolves, tell HR about any draft payroll run whose
 * blocking "applied" leaves are now all cleared.
 * Debounced to at most one runBlockers scan per run per 60 seconds.
 */
export async function notifyRunsReady(
  db: Db,
  request: { employee_id: string; date: string },
) {
  // Runs after the leave change is saved: a failure here is logged, never thrown to the caller.
  try {
    const { data: employee, error: employeeError } = await db
      .from("employees")
      .select("team_id")
      .eq("id", request.employee_id)
      .maybeSingle();
    if (employeeError) {
      throw dbError(employeeError, "Could not load the employee.");
    }

    const { data: runs, error: runsError } = await db
      .from("payroll_runs")
      .select("*")
      .eq("status", "draft")
      .lte("period_start", request.date)
      .gte("period_end", request.date);
    if (runsError) throw dbError(runsError, "Could not load payroll runs.");

    const { runBlockers } = await import("@/lib/blockers.server");
    const { monthLabel } = await import("@/lib/month");
    const hr = await usersWithRole(db, "hr_admin");

    const now = Date.now();

    for (const run of (runs ?? []) as any[]) {
      if (run.team_id && run.team_id !== employee?.team_id) continue;

      const lastScan = lastBlockerScanByRun.get(run.id) ?? 0;
      if (now - lastScan < 60_000) {
        continue;
      }

      const blockers = await runBlockers(db, run);
      lastBlockerScanByRun.set(run.id, now);
      if (blockers.length > 0) continue;
      const { data: existing, error: existingError } = await db
        .from("notifications")
        .select("id")
        .eq("type", "payroll_ready")
        .eq("related_entity_id", run.id)
        .limit(1);
      if (existingError) {
        throw dbError(existingError, "Could not load notifications.");
      }
      if (existing && existing.length > 0) continue;
      await notify(
        db,
        hr.map((userId) => ({
          userId,
          type: "payroll_ready",
          entityType: "payroll_run",
          entityId: run.id as string,
          message: `Payroll for ${monthLabel(String(run.period_start).slice(0, 7))} has no pending leaves left — ready to calculate.`,
        })),
      );
    }
  } catch (err) {
    console.error("Could not check whether a payroll run is ready:", err);
  }
}
