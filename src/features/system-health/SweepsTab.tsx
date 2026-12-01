import { formatDateTimeIst } from "@/lib/format";
import { Activity, AlertTriangle, CheckCircle, Clock } from "lucide-react";

import { QueryState } from "@/components/QueryState";
import { StatusChip } from "@/components/StatusChip";
import type { CronRun } from "@/lib/data";
import type { QueryLike } from "@/components/QueryState";

export function SweepsTab({
  cronRunsResult,
  latestCronResult,
}: {
  cronRunsResult: QueryLike<CronRun[]>;
  latestCronResult: QueryLike<CronRun | null>;
}) {
  return (
    <div className="space-y-4">
      {/* Status Summary Banner */}
      <QueryState query={latestCronResult}>
        {(latestCron) => (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border bg-card p-3">
              <div className="text-[11px] font-medium text-muted-foreground">
                Sweep Schedule
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                <Clock className="size-4 text-sky-500" />
                06:50 AM IST Daily
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                Daily approval timeout check (06:50 IST)
              </div>
            </div>

            <div className="rounded-md border bg-card p-3">
              <div className="text-[11px] font-medium text-muted-foreground">
                Last Sweep Status
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                {latestCron?.status === "success" ? (
                  <>
                    <CheckCircle className="size-4 text-emerald-500" />
                    <span className="text-emerald-800 dark:text-emerald-400">
                      Success
                    </span>
                  </>
                ) : latestCron?.status === "failure" ? (
                  <>
                    <AlertTriangle className="size-4 text-destructive-text" />
                    <span className="text-destructive-text">Failed</span>
                  </>
                ) : (
                  <>
                    <Activity className="size-4 text-amber-500" />
                    <span>Never Executed</span>
                  </>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {latestCron
                  ? formatDateTimeIst(latestCron.started_at)
                  : "No logged executions"}
              </div>
            </div>

            <div className="rounded-md border bg-card p-3">
              <div className="text-[11px] font-medium text-muted-foreground">
                Last Items Processed
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {latestCron?.items_processed ?? 0} request(s)
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {latestCron?.error_message
                  ? `Error: ${latestCron.error_message}`
                  : "Clean execution"}
              </div>
            </div>
          </div>
        )}
      </QueryState>

      {/* Sweep Runs Table */}
      <div className="overflow-hidden rounded-md border bg-card">
        <div className="border-b px-4 py-2.5 text-xs font-semibold">
          Execution Log (Recent 50 Runs)
        </div>
        <QueryState
          query={cronRunsResult}
          isEmpty={(cronRuns) => cronRuns.length === 0}
          empty={{
            heading: "No sweep runs recorded in database yet",
            subtext: 'Click "Run timeout check now" to execute the first run.',
          }}
        >
          {(cronRuns) => (
            <div
              tabIndex={0}
              role="region"
              aria-label="Execution Log (Recent 50 Runs)"
              className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary"
            >
              <table className="w-full text-xs">
                <thead className="border-b bg-muted/30 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">
                      Started At
                    </th>
                    <th className="px-3 py-2 text-left font-medium">
                      Job Name
                    </th>
                    <th className="px-3 py-2 text-left font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">
                      Processed
                    </th>
                    <th className="px-3 py-2 text-left font-medium">
                      Details / Error Message
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {cronRuns.map((run) => (
                    <tr key={run.id} className="hover:bg-muted/10">
                      <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap">
                        {formatDateTimeIst(run.started_at)}
                      </td>
                      <td className="px-3 py-2 font-mono text-muted-foreground">
                        {run.job_name}
                      </td>
                      <td className="px-3 py-2">
                        <StatusChip
                          status={
                            run.status === "success" ? "approved" : "rejected"
                          }
                          label={
                            run.status === "success" ? "Success" : "Failure"
                          }
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {run.items_processed}
                      </td>
                      <td className="px-3 py-2 max-w-md truncate text-muted-foreground">
                        {run.error_message || "Completed with no errors"}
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
