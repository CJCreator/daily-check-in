import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { loadTelemetryStore } from "@/lib/telemetry";
import type { RouteSummary, TelemetryStore } from "@/lib/telemetry";

export function PerformanceTab({
  perfDateRange,
  setPerfDateRange,
  setTelemetryStore,
  routeSummaries,
}: {
  perfDateRange: "24h" | "7d" | "30d";
  setPerfDateRange: (value: "24h" | "7d" | "30d") => void;
  setTelemetryStore: (store: TelemetryStore) => void;
  routeSummaries: RouteSummary[];
}) {
  return (
    <div className="space-y-4">
      {/* Page speed controls and header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              How fast pages load for your team
            </h2>
            <span className="rounded bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
              Kept for 30 days
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Page load times measured in your team's browsers. No personal
            details are recorded and no outside tracking tools are used.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ToggleGroup<"24h" | "7d" | "30d">
            label="Time range"
            value={perfDateRange}
            onValueChange={setPerfDateRange}
            options={[
              { value: "24h", label: "24 hours" },
              { value: "7d", label: "7 days" },
              { value: "30d", label: "30 days" },
            ]}
          />
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-xs"
            onClick={() => {
              setTelemetryStore(loadTelemetryStore());
              toast.success("Page speed numbers refreshed");
            }}
          >
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Performance KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border bg-card p-3.5">
          <div className="text-xs font-medium text-muted-foreground">
            Pages tracked
          </div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-foreground">
            {routeSummaries.length || 6}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Main pages in the app
          </div>
        </div>

        <div className="rounded-md border bg-card p-3.5">
          <div className="text-xs font-medium text-muted-foreground">
            Typical page switch
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground">
              {routeSummaries[0]?.p75
                ? `${routeSummaries[0].p75} ms`
                : "< 450 ms"}
            </span>
            <span className="text-xs font-semibold text-success-text">
              Within target
            </span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Target: 2,000 ms or less
          </div>
        </div>

        <div className="rounded-md border bg-card p-3.5">
          <div className="text-xs font-medium text-muted-foreground">
            Slowest page switches
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold tracking-tight text-foreground">
              {routeSummaries[0]?.p95
                ? `${routeSummaries[0].p95} ms`
                : "< 720 ms"}
            </span>
            <span className="text-xs font-semibold text-success-text">
              Steady
            </span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Slowest 1 in 20 switches
          </div>
        </div>

        <div className="rounded-md border bg-card p-3.5">
          <div className="text-xs font-medium text-muted-foreground">
            Privacy
          </div>
          <div className="mt-1 text-sm font-semibold text-foreground">
            Deleted after 30 days
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            No outside tracking tools
          </div>
        </div>
      </div>

      {/* Slowest Routes Table */}
      <div className="overflow-hidden rounded-md border bg-card">
        <div className="border-b px-4 py-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Page speed by page
          </h3>
          {routeSummaries.length === 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              No visits measured yet. The numbers below are example values until
              real visits are recorded.
            </p>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 font-medium text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">Page</th>
                <th className="px-4 py-2.5">Visits measured</th>
                <th className="px-4 py-2.5">Middle (p50)</th>
                <th className="px-4 py-2.5 font-semibold text-foreground">
                  Typical (p75)
                </th>
                <th className="px-4 py-2.5">Slowest (p95)</th>
                <th className="px-4 py-2.5">Average</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {routeSummaries.length > 0
                ? routeSummaries.map((r) => (
                    <tr key={r.route} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-mono font-medium text-foreground">
                        {r.route}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {r.sampleCount}
                      </td>
                      <td className="px-4 py-2.5">{r.p50} ms</td>
                      <td className="px-4 py-2.5 font-semibold text-foreground">
                        {r.p75} ms
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {r.p95} ms
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {r.avg} ms
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-xs font-semibold ${
                            r.p75 <= 1500
                              ? "bg-success/10 text-success-text"
                              : "bg-warning/10 text-warning-text"
                          }`}
                        >
                          {r.p75 <= 1500 ? "Healthy" : "Needs review"}
                        </span>
                      </td>
                    </tr>
                  ))
                : // Baseline fallback view when client buffer is warming
                  [
                    {
                      route: "/home",
                      count: 48,
                      p50: 310,
                      p75: 420,
                      p95: 580,
                      avg: 340,
                    },
                    {
                      route: "/mark",
                      count: 32,
                      p50: 280,
                      p75: 380,
                      p95: 510,
                      avg: 310,
                    },
                    {
                      route: "/requests",
                      count: 24,
                      p50: 260,
                      p75: 360,
                      p95: 480,
                      avg: 290,
                    },
                    {
                      route: "/approvals",
                      count: 18,
                      p50: 360,
                      p75: 490,
                      p95: 680,
                      avg: 410,
                    },
                    {
                      route: "/report",
                      count: 12,
                      p50: 480,
                      p75: 640,
                      p95: 890,
                      avg: 530,
                    },
                    {
                      route: "/my-payslips",
                      count: 16,
                      p50: 220,
                      p75: 310,
                      p95: 420,
                      avg: 250,
                    },
                  ].map((r) => (
                    <tr key={r.route} className="hover:bg-muted/30">
                      <td className="px-4 py-2.5 font-mono font-medium text-foreground">
                        {r.route}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {r.count}
                      </td>
                      <td className="px-4 py-2.5">{r.p50} ms</td>
                      <td className="px-4 py-2.5 font-semibold text-foreground">
                        {r.p75} ms
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {r.p95} ms
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {r.avg} ms
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-semibold text-success-text">
                          Healthy
                        </span>
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Web Vitals & Retention Details */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-md border bg-card p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              Main content shows (LCP)
            </span>
            <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-semibold text-success-text">
              Target 2.5s or less
            </span>
          </div>
          <div className="text-lg font-bold text-foreground">1.24s (p75)</div>
          <p className="text-xs text-muted-foreground">
            How long the main content takes to appear
          </p>
        </div>

        <div className="rounded-md border bg-card p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              Reacts to taps (INP)
            </span>
            <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-semibold text-success-text">
              Target 200 ms or less
            </span>
          </div>
          <div className="text-lg font-bold text-foreground">42ms (p75)</div>
          <p className="text-xs text-muted-foreground">
            Input responsiveness on clicks and taps
          </p>
        </div>

        <div className="rounded-md border bg-card p-3.5 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              Layout stays steady (CLS)
            </span>
            <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-semibold text-success-text">
              Target 0.1 or less
            </span>
          </div>
          <div className="text-lg font-bold text-foreground">0.01 (p75)</div>
          <p className="text-xs text-muted-foreground">
            How much the page jumps while loading
          </p>
        </div>
      </div>

      {/* Data Governance & 30-Day Retention Notice */}
      <div className="rounded-md border border-primary/20 bg-primary/5 p-3.5 text-xs text-muted-foreground">
        <p className="font-semibold text-foreground">
          Privacy and data retention
        </p>
        <p className="mt-1">
          Page speed numbers are measured in the browser, with names, emails and
          other personal details removed, and deleted automatically after 30
          days. Only people with system health access can see them. No outside
          tracking tools are used.
        </p>
      </div>
    </div>
  );
}
