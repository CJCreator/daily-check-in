import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Database, Play, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { ScheduledJobsHealth } from "@/components/ScheduledJobsHealth";
import {
  DbHealthTab,
  type DbStatusFilter,
} from "@/features/system-health/DbHealthTab";
import { PerformanceTab } from "@/features/system-health/PerformanceTab";
import { SweepsTab } from "@/features/system-health/SweepsTab";
import { runApprovalTimeouts } from "@/lib/approvals.functions";
import {
  cronRunsQuery,
  isHrAdmin,
  latestCronRunQuery,
  meQuery,
} from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";
import { getDatabaseHealthReport } from "@/lib/database-health.functions";
import {
  aggregateRouteMetrics,
  loadTelemetryStore,
  type RouteSummary,
  type TelemetryStore,
} from "@/lib/telemetry";

export const Route = createFileRoute("/_authenticated/system-health")({
  head: () => ({
    meta: [
      { title: "System Health — Attendance Tracker" },
      {
        name: "description",
        content:
          "Monitor scheduled approval sweeps, database integrity, and background jobs.",
      },
    ],
  }),
  component: SystemHealthPage,
});

function SystemHealthPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = isHrAdmin(me?.roles ?? []);
  // Database and performance internals need the system-health permission, not just HR access.
  const canSeeInternals = holdsAtLeast(me?.roles ?? [], "system.health", "org");

  const [activeTab, setActiveTab] = useState<
    "sweeps" | "db-health" | "performance"
  >("sweeps");
  const [perfDateRange, setPerfDateRange] = useState<"24h" | "7d" | "30d">(
    "7d",
  );
  const [telemetryStore, setTelemetryStore] = useState<TelemetryStore>(() =>
    loadTelemetryStore(),
  );

  const routeSummaries: RouteSummary[] = useMemo(() => {
    const now = Date.now();
    const duration =
      perfDateRange === "24h"
        ? 24 * 60 * 60 * 1000
        : perfDateRange === "7d"
          ? 7 * 24 * 60 * 60 * 1000
          : 30 * 24 * 60 * 60 * 1000;
    return aggregateRouteMetrics(telemetryStore.transitions, {
      fromTimestamp: now - duration,
    });
  }, [telemetryStore, perfDateRange]);
  const [dbCategoryFilter, setDbCategoryFilter] = useState<string>("all");
  const [dbStatusFilter, setDbStatusFilter] = useState<DbStatusFilter>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Database health diagnostics query
  const getDbHealthServer = useServerFn(getDatabaseHealthReport);
  const dbHealthResult = useQuery({
    queryKey: ["admin", "database-health"],
    queryFn: async () => getDbHealthServer(),
    enabled: isHr && canSeeInternals,
    staleTime: 60_000,
  });
  const {
    data: dbHealth,
    isFetching: dbHealthFetching,
    refetch: refetchDbHealth,
  } = dbHealthResult;

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success("SQL copied to clipboard!");
    setTimeout(() => setCopiedId(null), 2500);
  };

  // Cron queries
  const cronRunsResult = useQuery(cronRunsQuery);
  const latestCronResult = useQuery(latestCronRunQuery);
  const cronRuns = cronRunsResult.data ?? [];

  // Sweep trigger
  const runSweepServer = useServerFn(runApprovalTimeouts);
  const triggerSweep = useMutation({
    mutationFn: async () => runSweepServer({}),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ["cron-runs"] });
      queryClient.invalidateQueries({ queryKey: ["cron-latest"] });
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      toast.success(
        `Approval sweep completed. ${res.advanced ?? 0} stage(s) advanced.`,
      );
    },
    onError: (err: any) => {
      toast.error(`Sweep execution failed: ${err.message}`);
    },
  });

  if (!isHr) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          You need HR / Admin privileges to access System Health.
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-[1600px] space-y-6 p-4 md:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-base font-semibold tracking-tight">
              System Health
            </h1>
            <p className="text-xs text-muted-foreground">
              Monitor background approval sweeps, inspect execution logs, and
              job health. Leave balance adjustments live under Policies.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab("sweeps")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  activeTab === "sweeps"
                    ? "bg-background shadow-xs text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Approval Sweeps ({cronRuns.length})
              </button>
              {canSeeInternals && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab("db-health")}
                    className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors ${
                      activeTab === "db-health"
                        ? "bg-background shadow-xs text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Database className="size-3.5" />
                    Database Diagnostics
                    {dbHealth && !dbHealth.isHealthy && (
                      <span className="size-2 rounded-full bg-destructive animate-pulse" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("performance")}
                    className={`flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition-colors ${
                      activeTab === "performance"
                        ? "bg-background shadow-xs text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Activity className="size-3.5" />
                    Performance (RUM)
                  </button>
                </>
              )}
            </div>

            {activeTab === "sweeps" && (
              <Button
                size="sm"
                variant="outline"
                disabled={triggerSweep.isPending}
                onClick={() => triggerSweep.mutate()}
                className="gap-1.5 text-xs h-8"
              >
                <Play className="size-3.5 text-primary" />
                {triggerSweep.isPending
                  ? "Sweeping..."
                  : "Run timeout check now"}
              </Button>
            )}

            {canSeeInternals && activeTab === "db-health" && (
              <Button
                size="sm"
                variant="outline"
                disabled={dbHealthFetching}
                onClick={() => {
                  refetchDbHealth();
                  toast.info("Running database diagnostic scan...");
                }}
                className="gap-1.5 text-xs h-8"
              >
                <RefreshCw
                  className={`size-3.5 text-primary ${dbHealthFetching ? "animate-spin" : ""}`}
                />
                {dbHealthFetching ? "Scanning..." : "Re-run Diagnostic"}
              </Button>
            )}
          </div>
        </div>

        <ScheduledJobsHealth />

        {activeTab === "sweeps" && (
          <SweepsTab
            cronRunsResult={cronRunsResult}
            latestCronResult={latestCronResult}
          />
        )}

        {canSeeInternals && activeTab === "db-health" && (
          <DbHealthTab
            dbHealthResult={dbHealthResult}
            dbCategoryFilter={dbCategoryFilter}
            setDbCategoryFilter={setDbCategoryFilter}
            dbStatusFilter={dbStatusFilter}
            setDbStatusFilter={setDbStatusFilter}
            copiedId={copiedId}
            copyToClipboard={copyToClipboard}
          />
        )}

        {/* Performance (RUM) Tab (Ticket 03) */}
        {canSeeInternals && activeTab === "performance" && (
          <PerformanceTab
            perfDateRange={perfDateRange}
            setPerfDateRange={setPerfDateRange}
            setTelemetryStore={setTelemetryStore}
            routeSummaries={routeSummaries}
          />
        )}
      </div>
    </AppShell>
  );
}
