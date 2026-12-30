import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { loadJobRuns, SCHEDULED_JOBS, type JobRun } from "@/lib/cron-health";
import { dbError } from "@/lib/user-message";

export * from "@/lib/employees.queries";
export * from "@/lib/attendance.queries";
export * from "@/lib/requests.queries";
export * from "@/lib/payroll.queries";
export type { Role } from "@/lib/roles";
export { ROLE_LABEL, resolveRoleLabel } from "@/lib/roles";
import { queryKeys, REFERENCE_DATA_TTL_MS } from "@/lib/queryKeys";
export { queryKeys, REFERENCE_DATA_TTL_MS };

export type CronRun = {
  id: string;
  job_name: string;
  status: "success" | "failure" | string;
  items_processed: number | null;
  error_message: string | null;
  started_at: string;
  completed_at?: string | null;
  finished_at?: string | null;
};

export const latestCronRunQuery = queryOptions({
  queryKey: queryKeys.latestCronRun("approval_timeouts"),
  queryFn: async (): Promise<CronRun | null> => {
    const { data, error } = await supabase
      .from("cron_job_runs")
      .select("*")
      .eq("job_name", "approval_timeouts")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error)
      throw dbError(error, "Could not load the latest approval check.");
    return (data as unknown as CronRun) ?? null;
  },
});

export const scheduledJobRunsQuery = queryOptions({
  queryKey: queryKeys.scheduledJobRuns(),
  queryFn: async (): Promise<JobRun[]> => {
    const { data, error } = await loadJobRuns(supabase, SCHEDULED_JOBS);
    if (error) throw dbError(error, "Could not load scheduled job runs.");
    return data;
  },
});

export const cronRunsQuery = queryOptions({
  queryKey: queryKeys.cronRuns(),
  queryFn: async (): Promise<CronRun[]> => {
    const { data, error } = await supabase
      .from("cron_job_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(50);
    if (error) throw dbError(error, "Could not load cron job runs.");
    return (data ?? []) as unknown as CronRun[];
  },
});
