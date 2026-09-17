/** Shared notification types and the client-side queries for the bell. */

import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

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
  payroll_ready: "/payroll-runs",
  account_first_login: "/employees",
  work_checkin_reminder: "/mark",
  work_checkout_reminder: "/mark",
};

export const notificationsQuery = queryOptions({
  queryKey: ["notifications"],
  refetchInterval: 60_000,
  queryFn: async (): Promise<Notification[]> => {
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw error;
    return (data ?? []) as Notification[];
  },
});

export async function markNotificationsRead(ids: string[]) {
  if (ids.length === 0) return;
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in("id", ids)
    .is("read_at", null);
  if (error) throw error;
}
