import { formatDateTimeIst, plural } from "@/lib/format";
import { Activity, AlertTriangle, CheckCircle, Clock } from "lucide-react";

import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import { SCHEDULED_JOBS } from "@/lib/cron-health";
import type { CronRun } from "@/lib/data";
import type { QueryLike } from "@/components/QueryState";

const RUN_CHIP: Record<string, { status: string; label: string }> = {
  success: { status: "approved", label: "Success" },
  running: { status: "pending", label: "Not finished" },
};

const JOB_LABELS = new Map(SCHEDULED_JOBS.map((j) => [j.name, j.label]));

function jobLabel(name: string): string {
  return JOB_LABELS.get(name) ?? name.replace(/_/g, " ");
}

export function SweepsTab({
  cronRunsResult,
  latestCronResult,
}: {
  cronRunsResult: QueryLike<CronRun[]>;
  latestCronResult: QueryLike<CronRun | null>;
}) {
  return (
    <div className="space-y-4">
      <QueryState query={latestCronResult}>
        {(latestCron) => (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="surface p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Check schedule
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                <Clock className="size-4 text-info-text" />
                06:50 AM IST Daily
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Runs once a day and moves on approvals that timed out
              </div>
            </div>

            <div className="surface p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Last check result
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                {latestCron?.status === "success" ? (
                  <>
                    <CheckCircle className="size-4 text-success-text" />
                    <span className="text-success-text">Success</span>
                  </>
                ) : latestCron?.status === "failure" ? (
                  <>
                    <AlertTriangle className="size-4 text-destructive-text" />
                    <span className="text-destructive-text">Failed</span>
                  </>
                ) : latestCron?.status === "running" ? (
                  <>
                    <Activity className="size-4 text-warning-text" />
                    <span>Not finished</span>
                  </>
                ) : (
                  <>
                    <Activity className="size-4 text-warning-text" />
                    <span>Never run</span>
                  </>
                )}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {latestCron
                  ? formatDateTimeIst(latestCron.started_at)
                  : "No runs recorded yet"}
              </div>
            </div>

            <div className="surface p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Requests handled last time
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {plural(latestCron?.items_processed ?? 0, "request")}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {latestCron?.error_message
                  ? `Problem: ${latestCron.error_message}`
                  : latestCron?.status === "running"
                    ? "No end recorded"
                    : "Finished with no problems"}
              </div>
            </div>
          </div>
        )}
      </QueryState>

      {/* Run history table */}
      <div className="overflow-hidden surface">
        <div className="border-b px-4 py-2.5 text-xs font-semibold">
          Recent runs (latest 50)
        </div>
        <QueryState
          query={cronRunsResult}
          isEmpty={(cronRuns) => cronRuns.length === 0}
          empty={{
            heading: "No approval timeout checks have run yet",
            subtext: 'Select "Run check now" to run the first one.',
          }}
        >
          {(cronRuns) => (
            <div
              tabIndex={0}
              role="region"
              aria-label="Recent runs (latest 50)"
              className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary"
            >
              <table className="w-full text-xs">
                <thead className="border-b bg-muted/30 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Started</th>
                    <th className="px-3 py-2 text-left font-medium">Job</th>
                    <th className="px-3 py-2 text-left font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Handled
                    </th>
                    <th className="px-3 py-2 text-left font-medium">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {cronRuns.map((run) => (
                    <tr key={run.id} className="hover:bg-muted/10">
                      <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap">
                        {formatDateTimeIst(run.started_at)}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {jobLabel(run.job_name)}
                      </td>
                      <td className="px-3 py-2">
                        <StatusChip
                          status={RUN_CHIP[run.status]?.status ?? "rejected"}
                          label={RUN_CHIP[run.status]?.label ?? "Failed"}
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {run.items_processed}
                      </td>
                      <td className="px-3 py-2 max-w-md truncate text-muted-foreground">
                        {run.error_message ||
                          (run.status === "running"
                            ? "No end recorded"
                            : "Finished with no problems")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </div>
    </div>
  );
}
