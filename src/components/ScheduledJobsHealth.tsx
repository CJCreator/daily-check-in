import { formatDateTimeIst } from "@/lib/format";
import { useQuery } from "@tanstack/react-query";

import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import {
  SCHEDULED_JOBS,
  assessJobHealth,
  type JobHealth,
} from "@/lib/cron-health";
import { scheduledJobRunsQuery } from "@/lib/data";

function chipFor(h: JobHealth): { intent: StatusIntent; label: string } {
  switch (h.state) {
    case "healthy":
      return { intent: "success", label: "Running" };
    case "failing":
      return { intent: "danger", label: "Failing" };
    case "overdue":
      return { intent: "warning", label: "Overdue" };
    case "never_run":
      // A monthly or annual job has simply not reached its first date; a daily one should have run.
      return h.infrequent
        ? { intent: "neutral", label: "Awaiting first run" }
        : { intent: "warning", label: "Never run" };
  }
}

function when(iso: string | null): string {
  return iso ? formatDateTimeIst(iso) : "—";
}

/**
 * One row per scheduled job with a verdict, so a job that never started, or stopped, is visible
 * instead of silent (audit R1, ADR 0006).
 */
export function ScheduledJobsHealth() {
  const {
    data: runs = [],
    isLoading,
    isError,
  } = useQuery(scheduledJobRunsQuery);
  const health = assessJobHealth(SCHEDULED_JOBS, runs, new Date());
  const needsAttention = health.filter(
    (h) =>
      h.state === "failing" ||
      h.state === "overdue" ||
      (h.state === "never_run" && !h.infrequent),
  );

  return (
    <section
      aria-labelledby="scheduled-jobs-heading"
      className="rounded-md border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
        <div>
          <h2 id="scheduled-jobs-heading" className="text-xs font-semibold">
            Scheduled jobs
          </h2>
          <p className="text-[11px] text-muted-foreground">
            A job that stops running leaves no error, so each one is checked
            against how often it should fire.
          </p>
        </div>
        {!isLoading && !isError && (
          <StatusChip
            variant={needsAttention.length === 0 ? "success" : "warning"}
            label={
              needsAttention.length === 0
                ? "All jobs on schedule"
                : `${needsAttention.length} need attention`
            }
          />
        )}
      </div>

      {isError ? (
        <p className="p-3 text-xs text-destructive">
          Could not load job history.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Job
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Last run
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Last success
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Detail
                </th>
              </tr>
            </thead>
            <tbody>
              {health.map((h) => {
                const chip = chipFor(h);
                return (
                  <tr key={h.job.name} className="border-t align-top">
                    <th scope="row" className="px-3 py-2 font-medium">
                      {h.job.label}
                    </th>
                    <td className="px-3 py-2">
                      <StatusChip variant={chip.intent} label={chip.label} />
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {when(h.lastRunAt)}
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {when(h.lastSuccessAt)}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {h.message}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
