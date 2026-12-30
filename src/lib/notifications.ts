/** Shared notification types and the client-side queries for the bell. */

import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { dbError } from "@/lib/user-message";

export type Notification = {
  id: string;
  user_id: string;
  type: string;
  related_entity_type: string | null;
  related_entity_id: string | null;
  message: string;
  read_at: string | null;
  created_at: string;
};

export const NOTIFICATION_LINK: Record<string, string> = {
  request_stage: "/requests",
  request_approved: "/requests",
  request_rejected: "/requests",
  approval_waiting: "/approvals",
  approval_escalated: "/approvals",
  payslip_published: "/my-payslips",
  reimbursement_submitted: "/approvals",
  reimbursement_approved: "/reimbursements",
  reimbursement_rejected: "/reimbursements",
  reimbursement_paid: "/reimbursements",
  reimbursement_payment_reversed: "/reimbursements",
  mfa_reset: "/mfa",
  payroll_ready: "/payroll-runs",
  account_first_login: "/employees",
  work_checkin_reminder: "/mark",
  work_checkout_reminder: "/mark",
  unconfirmed_day: "/approvals",
  unconfirmed_day_own: "/mark",
  unconfirmed_day_confirmed: "/mark",
  cancellation_requested: "/approvals",
  cancellation_approved: "/requests",
  cancellation_rejected: "/requests",
  attendance_overridden: "/mark",
  team_lead_appointed: "/approvals",
  leave_override_executed: "/approvals",
  document_expiring: "/my-documents",
  document_expiring_hr: "/documents",
  offboarding_clearance: "/employees/offboarding",
  probation_review: "/onboarding-checklist",
  onboarding_task_overdue: "/onboarding-checklist",
  onboarding_task_overdue_own: "/profile",
  retention_report: "/data-retention",
  announcement: "/notifications",
  leave_carry_forward_changed: "/policies",
  fnf_overdue: "/employees/offboarding",
};

interface NotificationDestination {
  to: string;
  search?: Record<string, string>;
  href: string;
}

/**
 * Maps every notification type to its exact entity destination.
 * Safely falls back if entity id is stale, deleted, or missing,
 * and ensures employee identifiers are not mixed into leave request/run fields.
 */
export function getNotificationDestination(
  item: Notification,
): NotificationDestination {
  const entityId = item.related_entity_id?.trim();
  const entityType = item.related_entity_type?.trim();
  const hasId = Boolean(entityId && entityId.length > 0);

  switch (item.type) {
    case "request_stage":
    case "request_approved":
    case "request_rejected":
    case "cancellation_approved":
    case "cancellation_rejected": {
      if (hasId && entityType === "leave_request") {
        return {
          to: "/requests",
          search: { id: entityId! },
          href: `/requests?id=${encodeURIComponent(entityId!)}`,
        };
      }
      return { to: "/requests", href: "/requests" };
    }

    case "approval_waiting":
    case "approval_escalated":
    case "cancellation_requested":
    case "leave_override_executed": {
      // A failed scheduled job reports through the escalation type.
      if (entityType === "system") {
        return { to: "/system-health", href: "/system-health" };
      }
      if (
        hasId &&
        (entityType === "leave_request" || entityType === "approval")
      ) {
        return {
          to: "/approvals",
          search: { id: entityId! },
          href: `/approvals?id=${encodeURIComponent(entityId!)}`,
        };
      }
      return { to: "/approvals", href: "/approvals" };
    }

    case "payslip_published": {
      if (hasId && (entityType === "payslip" || entityType === "payroll_run")) {
        return {
          to: "/my-payslips",
          search: { id: entityId! },
          href: `/my-payslips?id=${encodeURIComponent(entityId!)}`,
        };
      }
      return { to: "/my-payslips", href: "/my-payslips" };
    }

    case "payroll_ready": {
      if (hasId && entityType === "payroll_run") {
        return {
          to: "/payroll-runs",
          search: { id: entityId! },
          href: `/payroll-runs?id=${encodeURIComponent(entityId!)}`,
        };
      }
      return { to: "/payroll-runs", href: "/payroll-runs" };
    }

    case "account_first_login": {
      if (hasId && entityType === "employee") {
        return {
          to: "/employees",
          search: { id: entityId! },
          href: `/employees?id=${encodeURIComponent(entityId!)}`,
        };
      }
      return { to: "/employees", href: "/employees" };
    }

    case "offboarding_clearance": {
      if (hasId && entityType === "employee") {
        return {
          to: "/employees/offboarding",
          search: { employeeId: entityId! },
          href: `/employees/offboarding?employeeId=${encodeURIComponent(entityId!)}`,
        };
      }
      return {
        to: "/employees/offboarding",
        href: "/employees/offboarding",
      };
    }

    case "probation_review": {
      return {
        to: "/onboarding-checklist",
        search: { tab: "probation" },
        href: "/onboarding-checklist?tab=probation",
      };
    }

    case "work_checkin_reminder":
    case "work_checkout_reminder": {
      return { to: "/mark", href: "/mark" };
    }

    default: {
      const base = NOTIFICATION_LINK[item.type] ?? "/home";
      return { to: base, href: base };
    }
  }
}

export const notificationsQuery = queryOptions({
  queryKey: ["notifications"],
  refetchInterval: 60_000,
  queryFn: async (): Promise<Notification[]> => {
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw dbError(error, "Could not load notifications.");
    return (data ?? []) as Notification[];
  },
});

/** Full history for the /notifications page (the bell keeps the latest 30). */
const NOTIFICATION_HISTORY_LIMIT = 500;

export const notificationsHistoryQuery = queryOptions({
  queryKey: ["notifications", "history"],
  queryFn: async (): Promise<Notification[]> => {
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(NOTIFICATION_HISTORY_LIMIT);
    if (error) throw dbError(error, "Could not load notifications.");
    return (data ?? []) as Notification[];
  },
});

export function filterNotifications(
  items: Notification[],
  unreadOnly: boolean,
): Notification[] {
  return unreadOnly ? items.filter((n) => !n.read_at) : items;
}

export async function markNotificationsRead(ids: string[]) {
  if (ids.length === 0) return;
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in("id", ids)
    .is("read_at", null);
  if (error) throw dbError(error, "Could not update notifications.");
}
