import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CheckCircle2, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { ApprovalInbox } from "@/components/home/ApprovalInbox";
import { ChainIssues } from "@/components/home/ChainIssues";
import { Empty, Panel, Stat, StatRow } from "@/components/home/HomeBits";
import { HomeHero } from "@/components/home/HomeHero";
import { TodayStatus } from "@/components/home/TodayStatus";
import { runApprovalTimeouts } from "@/lib/approvals.functions";
import {
  employeesQuery,
  latestCronRunQuery,
  payrollRunsQuery,
  scopedRequestsQuery,
} from "@/lib/data";
import { monthLabel } from "@/lib/month";
import { RUN_STATUS_LABEL } from "@/lib/payroll";

export function HrHome() {
  const queryClient = useQueryClient();
  const runSweepServer = useServerFn(runApprovalTimeouts);
  const [sweeping, setSweeping] = useState(false);

  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: runs = [] } = useQuery(payrollRunsQuery);
  const { data: latestCron } = useQuery(latestCronRunQuery);

  const pending = requests.filter((r) => r.status === "pending");
  const oldest = [...pending].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
  const pendingOnboarding = employees.filter((e) => e.status === "pending");
  const inProgress = runs.filter((r) => r.status !== "published");

  const handleManualSweep = async () => {
    setSweeping(true);
    try {
      const res = await runSweepServer({});
      queryClient.invalidateQueries({ queryKey: ["cron-latest"] });
      queryClient.invalidateQueries({ queryKey: ["cron-runs"] });
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      toast.success(
        res?.advanced
          ? `Approval check completed. Advanced ${res.advanced} request(s).`
          : "Approval check completed. All requests up to date.",
      );
    } catch (err: any) {
      toast.error(`Approval check failed: ${err.message}`);
    } finally {
      setSweeping(false);
    }
  };

  const cronIssue = useMemo(() => {
    if (!latestCron) {
      return {
        severity: "warning" as const,
        message: "The nightly approval sweep has not recorded any executions yet. Trigger a manual check or inspect scheduler status.",
      };
    }
    const timestamp = latestCron.started_at || latestCron.finished_at || latestCron.completed_at || "";
    if (latestCron.status === "failure") {
      return {
        severity: "error" as const,
        message: `Daily approval check failed on ${timestamp ? new Date(timestamp).toLocaleString() : "last run"}: ${latestCron.error_message || "Unknown error"}`,
      };
    }
    const hoursSince = timestamp ? (Date.now() - new Date(timestamp).getTime()) / (1000 * 60 * 60) : 0;
    if (hoursSince > 26) {
      return {
        severity: "warning" as const,
        message: `Daily approval check has not run in over ${Math.floor(hoursSince)} hours (last run: ${timestamp ? new Date(timestamp).toLocaleString() : "unknown"}).`,
      };
    }
    return null;
  }, [latestCron]);

  return (
    <div className="space-y-4">
      <HomeHero />

      {cronIssue ? (
        <div
          className={`flex flex-col gap-3 rounded-md border p-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
            cronIssue.severity === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive dark:border-destructive/40"
              : "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-300"
          }`}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="size-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Approval Check Notice: </span>
              <span>{cronIssue.message}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 pl-6 sm:pl-0 shrink-0">
            <Button
              size="sm"
              variant="outline"
              disabled={sweeping}
              onClick={handleManualSweep}
              className="h-7 text-[11px] gap-1 px-2.5 bg-background text-foreground"
            >
              <Play className="size-3 text-primary" />
              {sweeping ? "Checking..." : "Run Approval Check Now"}
            </Button>
            <Link
              to="/system-health"
              className="text-[11px] font-medium underline hover:text-foreground"
            >
              Logs & Balances
            </Link>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between rounded-md border border-border bg-card px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-emerald-500" />
            <span>
              Nightly approval check healthy — last run{" "}
              {latestCron && (latestCron.started_at || latestCron.finished_at || latestCron.completed_at)
                ? new Date(latestCron.started_at || latestCron.finished_at || latestCron.completed_at || "").toLocaleString()
                : "recently"}
            </span>
          </div>
          <Link
            to="/system-health"
            className="text-[11px] text-muted-foreground hover:text-foreground font-medium"
          >
            System Health & Balances &rarr;
          </Link>
        </div>
      )}

      <StatRow>
        <Stat
          label="Approvals backlog"
          value={String(pending.length)}
          hint={oldest ? `oldest ${oldest.date}` : "all clear"}
        />
        <Stat label="Pending first login" value={String(pendingOnboarding.length)} />
        <Stat label="Runs in progress" value={String(inProgress.length)} />
        <Stat label="People" value={String(employees.filter((e) => e.active).length)} />
      </StatRow>

      <ApprovalInbox />

      <Panel
        title="Payroll runs"
        action={
          <Link to="/payroll-runs" className="text-xs text-muted-foreground hover:text-foreground">
            View all runs
          </Link>
        }
      >
        <ul className="divide-y text-sm">
          {inProgress.map((run) => (
            <li key={run.id} className="flex items-center justify-between gap-2 py-2 first:pt-0">
              <span className="font-medium">{monthLabel(run.period_start.slice(0, 7))}</span>
              <StatusChip status={run.status} />
              <Link to="/payroll-runs" className="text-xs font-medium text-primary hover:underline">
                Review run
              </Link>
            </li>
          ))}
        </ul>
        {inProgress.length === 0 && (
          <Empty
            action={
              <Button size="sm" variant="outline" asChild>
                <Link to="/payroll-runs">Create payroll run</Link>
              </Button>
            }
          >
            No payroll run in progress. Create a run once attendance is reviewed.
          </Empty>
        )}
      </Panel>

      <Panel
        title="Pending onboarding"
        action={
          <Link to="/onboard" className="text-xs text-muted-foreground hover:text-foreground">
            Onboard new employees
          </Link>
        }
      >
        <ul className="divide-y text-sm">
          {pendingOnboarding.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-2 py-2 first:pt-0">
              <div>
                <div className="font-medium">{person.name}</div>
                <div className="text-xs text-muted-foreground">{person.email}</div>
              </div>
              <StatusChip status="pending_first_login" />
            </li>
          ))}
        </ul>
        {pendingOnboarding.length === 0 && (
          <Empty>All invited employees have completed initial setup.</Empty>
        )}
      </Panel>

      <TodayStatus title="Org today" />
      <ChainIssues />
    </div>
  );
}
