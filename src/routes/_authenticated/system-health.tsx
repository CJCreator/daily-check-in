import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Activity, Database, Play, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScheduledJobsHealth } from "@/components/ScheduledJobsHealth";
import {
  DbHealthTab,
  type DbStatusFilter,
} from "@/features/system-health/DbHealthTab";
import { PerformanceTab } from "@/features/system-health/PerformanceTab";
import { SweepsTab } from "@/features/system-health/SweepsTab";
import { runApprovalTimeouts } from "@/lib/approvals.functions";
import { cronRunsQuery, latestCronRunQuery, meQuery } from "@/lib/data";
import { toastError } from "@/lib/friendly-error";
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
      { title: "System health — CheckInDaily" },
      {
        name: "description",
        content:
          "Check that scheduled jobs, approval timeout checks and data setup are working.",
      },
    ],
  }),
  component: SystemHealthPage,
});

type HealthTab = "sweeps" | "db-health" | "performance";

function SystemHealthPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  // The same permission as the menu entry opens the whole page.
  const canSeeInternals = holdsAtLeast(me?.roles ?? [], "system.health", "org");

  const [activeTab, setActiveTab] = useState<HealthTab>("sweeps");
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

  // Data check query
  const getDbHealthServer = useServerFn(getDatabaseHealthReport);
  const dbHealthResult = useQuery({
    queryKey: ["admin", "database-health"],
    queryFn: async () => getDbHealthServer(),
    enabled: canSeeInternals,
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
    toast.success("Fix script copied");
    setTimeout(() => setCopiedId(null), 2500);
  };

  // Cron queries
  const cronRunsResult = useQuery(cronRunsQuery);
  const latestCronResult = useQuery(latestCronRunQuery);
  const cronRuns = cronRunsResult.data ?? [];

  // Approval timeout check trigger
  const runSweepServer = useServerFn(runApprovalTimeouts);
  const triggerSweep = useMutation({
    mutationFn: async () => runSweepServer({}),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["cron-runs"] });
      queryClient.invalidateQueries({ queryKey: ["cron-latest"] });
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      toast.success(
        `Approval timeout check finished. ${res.advanced ?? 0} approval step(s) moved on.`,
      );
    },
    onError: (err) => {
      toastError(err, "Could not run the approval timeout check.");
    },
  });

  if (!canSeeInternals) {
    return (
      <AppShell title="System health">
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          You don't have access to System health.
        </div>
      </AppShell>
    );
  }

  const dbNeedsAttention = !!dbHealth && !dbHealth.isHealthy;

  return (
    <AppShell title="System health">
      <div className="mx-auto max-w-[1600px] space-y-6 md:p-2">
        <p className="text-xs text-muted-foreground">
          See whether scheduled jobs and approval timeout checks are running,
          and whether your data setup is complete. Leave balance adjustments
          live under Policies.
        </p>

        <ScheduledJobsHealth />

        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as HealthTab)}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="sweeps" className="text-xs">
                Approval timeout checks ({cronRuns.length})
              </TabsTrigger>
              <TabsTrigger value="db-health" className="gap-1.5 text-xs">
                <Database className="size-3.5" aria-hidden="true" />
                Data checks
                {dbNeedsAttention && (
                  <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-xs font-semibold text-destructive-text">
                    Needs attention
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="performance" className="gap-1.5 text-xs">
                <Activity className="size-3.5" aria-hidden="true" />
                Page speed
              </TabsTrigger>
            </TabsList>

            {activeTab === "sweeps" && (
              <Button
                size="sm"
                variant="outline"
                loading={triggerSweep.isPending}
                onClick={() => triggerSweep.mutate()}
                className="gap-1.5 text-xs"
              >
                <Play className="size-3.5 text-primary" aria-hidden="true" />
                {triggerSweep.isPending ? "Checking..." : "Run check now"}
              </Button>
            )}

            {activeTab === "db-health" && (
              <Button
                size="sm"
                variant="outline"
                disabled={dbHealthFetching}
                onClick={() => {
                  refetchDbHealth();
                  toast.info("Running data checks...");
                }}
                className="gap-1.5 text-xs"
              >
                <RefreshCw
                  className={`size-3.5 text-primary ${dbHealthFetching ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {dbHealthFetching ? "Checking..." : "Run checks again"}
              </Button>
            )}
          </div>

          <TabsContent value="sweeps" className="mt-4">
            <SweepsTab
              cronRunsResult={cronRunsResult}
              latestCronResult={latestCronResult}
            />
          </TabsContent>

          <TabsContent value="db-health" className="mt-4">
            <DbHealthTab
              dbHealthResult={dbHealthResult}
              dbCategoryFilter={dbCategoryFilter}
              setDbCategoryFilter={setDbCategoryFilter}
              dbStatusFilter={dbStatusFilter}
              setDbStatusFilter={setDbStatusFilter}
              copiedId={copiedId}
              copyToClipboard={copyToClipboard}
            />
          </TabsContent>

          <TabsContent value="performance" className="mt-4">
            <PerformanceTab
              perfDateRange={perfDateRange}
              setPerfDateRange={setPerfDateRange}
              setTelemetryStore={setTelemetryStore}
              routeSummaries={routeSummaries}
            />
          </TabsContent>
        </Tabs>
      </div>
    </AppShell>
  );
}
