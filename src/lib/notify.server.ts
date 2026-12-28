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

// F51: Cache to debounce runBlockers scans (at most once per run per 60 seconds)
export const lastBlockerScanByRun = new Map<string, number>();

export function _resetBlockerScanCache(): void {
  lastBlockerScanByRun.clear();
}

/**
 * Events that may be forwarded to the shared Zoho Cliq channel. Cliq text is
 * always one of the fixed strings below: it never includes employee names,
 * dates, reasons, notes or any other free text (S10).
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
      await recordCliqFailureAudit(db, {
        status: res.status,
        event,
        title: title ?? null,
      });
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
    await recordCliqFailureAudit(db, {
      error: `${name}: ${sanitizedError}`,
      event,
      title: title ?? null,
    });
    return false;
  }
}

async function recordCliqFailureAudit(
  db: any,
  metadata: Record<string, any>,
): Promise<void> {
  try {
    let client = db;
    if (!client?.from) {
      try {
        const { supabaseAdmin } =
          await import("@/integrations/supabase/client.server");
        client = supabaseAdmin;
      } catch {
        client = null;
      }
    }
    if (!client?.from) return;
    await client.from("audit_logs").insert({
      action: "zoho_cliq_webhook_failed",
      actor_role: "system",
      metadata,
    });
  } catch (auditErr) {
    console.error(
      "Failed to record Zoho Cliq webhook failure to audit_logs:",
      auditErr,
    );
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
      // F51: record to audit_logs so the failure is surfaced in System Health
      try {
        await db.from("audit_logs").insert({
          action: "notification_insert_failed",
          actor_role: "system",
          metadata: {
            error: error.message,
            count: payload.length,
          },
        });
      } catch (auditErr) {
        console.error(
          "[Notifications] Failed to write notification failure audit:",
          auditErr,
        );
      }
    }
  }

  // Forward critical approval & payroll alerts to Zoho Cliq
  const cliqAlerts = rows.filter(
    (r) => r.type === "approval_waiting" || r.type === "payroll_ready",
  );
  // Dispatch concurrently so N hanging webhooks cost about one timeout, not N.
  // F51: still awaited (not fire-and-forget) so Workers runtime does not abort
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

  // Always exclude the requester's own user ID so they cannot approve their own request (F92, F43)
  return approverIds.filter((id) => id !== targetUserId);
}

/**
 * Who hears about a stuck HR step (a timed-out HR stage, an HR stage nobody can act on, or a request
 * with no route): every HR and Admin user except the requester (spec §5.1, ISS-15). When the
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
 * F51: Debounced to at most one runBlockers scan per run per 60 seconds.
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

      // F51: debounce scan per run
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
