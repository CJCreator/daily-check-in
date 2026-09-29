import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Edit2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { getCurrentYearInIst } from "@/lib/timezone";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScheduledJobsHealth } from "@/components/ScheduledJobsHealth";
import { runApprovalTimeouts } from "@/lib/approvals.functions";
import {
  cronRunsQuery,
  employeesQuery,
  isHrAdmin,
  leaveBalancesQuery,
  latestCronRunQuery,
  meQuery,
  type LeaveBalance,
} from "@/lib/data";
import { updateLeaveBalance } from "@/lib/leave-balance.functions";
import {
  getDatabaseHealthReport,
  type DatabaseHealthReport,
  type HealthCheckItem,
} from "@/lib/database-health.functions";

export const Route = createFileRoute("/_authenticated/system-health")({
  head: () => ({
    meta: [
      { title: "System Health & Balances — Attendance Tracker" },
      {
        name: "description",
        content:
          "Monitor scheduled approval sweeps, database integrity, and inspect or adjust employee leave balances.",
      },
    ],
  }),
  component: SystemHealthPage,
});

function SystemHealthPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const isHr = isHrAdmin(me?.roles ?? []);

  const [activeTab, setActiveTab] = useState<
    "sweeps" | "balances" | "db-health"
  >("sweeps");
  const [selectedYear, setSelectedYear] = useState<number>(
    getCurrentYearInIst(),
  );
  const [dbCategoryFilter, setDbCategoryFilter] = useState<string>("all");
  const [dbStatusFilter, setDbStatusFilter] = useState<
    "all" | "attention" | "passed"
  >("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Database health diagnostics query
  const getDbHealthServer = useServerFn(getDatabaseHealthReport);
  const {
    data: dbHealth,
    isLoading: dbHealthLoading,
    isFetching: dbHealthFetching,
    refetch: refetchDbHealth,
  } = useQuery({
    queryKey: ["admin", "database-health"],
    queryFn: async () => getDbHealthServer(),
    enabled: isHr,
    staleTime: 60_000,
  });

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success("SQL copied to clipboard!");
    setTimeout(() => setCopiedId(null), 2500);
  };

  // Cron queries
  const { data: cronRuns = [], isLoading: runsLoading } =
    useQuery(cronRunsQuery);
  const { data: latestCron } = useQuery(latestCronRunQuery);

  // Leave balances queries
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: balances = [], isLoading: balancesLoading } =
    useQuery(leaveBalancesQuery);

  const empMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );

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

  // Edit leave balance
  const [editBalance, setEditBalance] = useState<{
    id: string;
    employeeName: string;
    year: number;
    carriedForwardDays: number;
    accruedDays: number;
    usedDays: number;
  } | null>(null);

  const updateBalanceServer = useServerFn(updateLeaveBalance);
  const saveBalance = useMutation({
    mutationFn: async (data: {
      id: string;
      carriedForwardDays: number;
      accruedDays: number;
      usedDays: number;
    }) => updateBalanceServer({ data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
      setEditBalance(null);
      toast.success("Leave balance updated successfully.");
    },
    onError: (err: any) => {
      toast.error(`Failed to update balance: ${err.message}`);
    },
  });

  const filteredBalances = useMemo(() => {
    return balances.filter((b) => b.year === selectedYear);
  }, [balances, selectedYear]);

  const yearsAvailable = useMemo(() => {
    const current = new Date().getFullYear();
    const set = new Set([current, current - 1, ...balances.map((b) => b.year)]);
    return Array.from(set).sort((a, b) => b - a);
  }, [balances]);

  if (!isHr) {
    return (
      <AppShell>
        <div className="mx-auto max-w-lg py-12 text-center text-xs text-muted-foreground">
          You need HR / Admin privileges to access System Health & Leave
          Balances.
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
              System Health & Balances
            </h1>
            <p className="text-xs text-muted-foreground">
              Monitor background approval sweeps, inspect execution logs, and
              manage leave balance ledgers.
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
              <button
                type="button"
                onClick={() => setActiveTab("balances")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  activeTab === "balances"
                    ? "bg-background shadow-xs text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Leave Balances ({balances.length})
              </button>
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
                {triggerSweep.isPending ? "Sweeping..." : "Run Sweep Now"}
              </Button>
            )}

            {activeTab === "db-health" && (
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
          <div className="space-y-4">
            {/* Status Summary Banner */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-md border bg-card p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Sweep Schedule
                </div>
                <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                  <Clock className="size-4 text-sky-500" />
                  06:45 AM IST Daily
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  Automated timeout sweep &amp; escalation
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
                    ? new Date(latestCron.started_at).toLocaleString()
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

            {/* Sweep Runs Table */}
            <div className="overflow-hidden rounded-md border bg-card">
              <div className="border-b px-4 py-2.5 text-xs font-semibold">
                Execution Log (Recent 50 Runs)
              </div>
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
                      <th className="px-3 py-2 text-left font-medium">
                        Status
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Processed
                      </th>
                      <th className="px-3 py-2 text-left font-medium">
                        Details / Error Message
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {runsLoading ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          Loading sweep execution records...
                        </td>
                      </tr>
                    ) : cronRuns.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-8 text-center text-muted-foreground"
                        >
                          No sweep runs recorded in database yet. Click
                          &quot;Run Sweep Now&quot; to execute the first run.
                        </td>
                      </tr>
                    ) : (
                      cronRuns.map((run) => (
                        <tr key={run.id} className="hover:bg-muted/10">
                          <td className="px-3 py-2 font-mono tabular-nums whitespace-nowrap">
                            {new Date(run.started_at).toLocaleString()}
                          </td>
                          <td className="px-3 py-2 font-mono text-muted-foreground">
                            {run.job_name}
                          </td>
                          <td className="px-3 py-2">
                            <StatusChip
                              status={
                                run.status === "success"
                                  ? "approved"
                                  : "rejected"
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
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "balances" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Label
                  htmlFor="year-select"
                  className="text-xs text-muted-foreground"
                >
                  Calendar Year:
                </Label>
                <select
                  id="year-select"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                >
                  {yearsAvailable.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-xs text-muted-foreground">
                Showing balances for {filteredBalances.length} employee(s) in{" "}
                {selectedYear}
              </div>
            </div>

            <div className="overflow-hidden rounded-md border bg-card">
              <div
                tabIndex={0}
                role="region"
                aria-label={`Leave balances for ${filteredBalances.length} employee(s) in ${selectedYear}`}
                className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary"
              >
                <table className="w-full text-xs">
                  <thead className="border-b bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">
                        Employee
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Carried Forward
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Accrued
                      </th>
                      <th className="px-3 py-2 text-right font-medium">Used</th>
                      <th className="px-3 py-2 text-right font-medium">
                        Closing Balance
                      </th>
                      <th className="px-3 py-2 text-left font-medium">
                        Last Updated
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {balancesLoading ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-8 text-center text-muted-foreground"
                        >
                          Loading leave balances...
                        </td>
                      </tr>
                    ) : filteredBalances.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-8 text-center text-muted-foreground"
                        >
                          No leave balance records found for year {selectedYear}
                          . Records are created on leave application or
                          rollover.
                        </td>
                      </tr>
                    ) : (
                      filteredBalances.map((b) => {
                        const closing =
                          Number(b.carried_forward_days) +
                          Number(b.accrued_days) -
                          Number(b.used_days);
                        const empName =
                          empMap.get(b.employee_id) ?? b.employee_id;
                        return (
                          <tr key={b.id} className="hover:bg-muted/10">
                            <td className="px-3 py-2 font-medium">{empName}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {b.carried_forward_days}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {b.accrued_days}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                              {b.used_days}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-800 dark:text-emerald-400">
                              {closing.toFixed(1)}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {b.updated_at
                                ? new Date(b.updated_at).toLocaleDateString()
                                : "—"}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setEditBalance({
                                    id: b.id,
                                    employeeName: empName,
                                    year: b.year,
                                    carriedForwardDays: Number(
                                      b.carried_forward_days,
                                    ),
                                    accruedDays: Number(b.accrued_days),
                                    usedDays: Number(b.used_days),
                                  })
                                }
                                className="h-7 gap-1 px-2 text-xs"
                              >
                                <Edit2 className="size-3" />
                                Edit
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === "db-health" && (
          <div className="space-y-4">
            {/* Status Summary Banner */}
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-md border bg-card p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Database &amp; Schema Status
                </div>
                <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                  {dbHealthLoading ? (
                    <span className="text-muted-foreground">Checking...</span>
                  ) : dbHealth?.isHealthy ? (
                    <>
                      <ShieldCheck className="size-4 text-emerald-500" />
                      <span className="text-emerald-800 dark:text-emerald-400">
                        Compliant
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="size-4 text-destructive-text" />
                      <span className="text-destructive-text">
                        Attention Required
                      </span>
                    </>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {dbHealth?.isHealthy
                    ? "All required tables, columns, and constraints verified."
                    : `${dbHealth?.summary.failed ?? 0} failed, ${dbHealth?.summary.warnings ?? 0} warning(s)`}
                </div>
              </div>

              <div className="rounded-md border bg-card p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Total Diagnostic Checks
                </div>
                <div className="mt-1 text-sm font-semibold tabular-nums">
                  {dbHealth?.summary.total ?? 0} Checks Evaluated
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  Across 5 security &amp; schema dimensions
                </div>
              </div>

              <div className="rounded-md border bg-card p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Passed Checks
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold tabular-nums text-emerald-800 dark:text-emerald-400">
                  <CheckCircle2 className="size-4 text-emerald-500" />
                  {dbHealth?.summary.passed ?? 0} Passed
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  Active in public schema
                </div>
              </div>

              <div className="rounded-md border bg-card p-3">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Failed / Unapplied
                </div>
                <div
                  className={`mt-1 flex items-center gap-1.5 text-sm font-semibold tabular-nums ${
                    (dbHealth?.summary.failed ?? 0) > 0
                      ? "text-destructive-text"
                      : "text-muted-foreground"
                  }`}
                >
                  {(dbHealth?.summary.failed ?? 0) > 0 ? (
                    <XCircle className="size-4 text-destructive-text" />
                  ) : (
                    <CheckCircle2 className="size-4 text-emerald-500" />
                  )}
                  {dbHealth?.summary.failed ?? 0} Failed,{" "}
                  {dbHealth?.summary.warnings ?? 0} Warn
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {dbHealth?.timestamp
                    ? `Scanned at ${new Date(dbHealth.timestamp).toLocaleTimeString()}`
                    : "No scan run yet"}
                </div>
              </div>
            </div>

            {/* Combined Remediation Script Card (if any remediationSql exists) */}
            {(() => {
              const remediationItems = (dbHealth?.checks ?? []).filter(
                (c) =>
                  c.remediationSql &&
                  (c.status === "fail" || c.status === "warn"),
              );
              if (remediationItems.length === 0) return null;

              const combinedSql = remediationItems
                .map(
                  (c) =>
                    `-- [${c.categoryLabel}] ${c.title}\n${c.remediationSql}`,
                )
                .join("\n\n");

              return (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-300">
                        <Terminal className="size-4 text-amber-800 dark:text-amber-400" />
                        Manual Database Remediation Script (
                        {remediationItems.length} action
                        {remediationItems.length === 1 ? "" : "s"})
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Execute this idempotent SQL block in your Lovable /
                        Supabase SQL editor to apply missing columns,
                        constraints, and triggers.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        copyToClipboard(combinedSql, "all_remediation")
                      }
                      className="h-8 gap-1.5 text-xs border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/10"
                    >
                      {copiedId === "all_remediation" ? (
                        <>
                          <Check className="size-3.5 text-emerald-500" />
                          Copied All SQL!
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" />
                          Copy All Remediation SQL
                        </>
                      )}
                    </Button>
                  </div>
                  <pre className="max-h-56 overflow-auto rounded bg-card/80 p-3 font-mono text-[11px] text-foreground border leading-relaxed">
                    {combinedSql}
                  </pre>
                </div>
              );
            })()}

            {/* Filter Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <Label
                    htmlFor="db-cat-filter"
                    className="text-xs text-muted-foreground"
                  >
                    Category:
                  </Label>
                  <select
                    id="db-cat-filter"
                    value={dbCategoryFilter}
                    onChange={(e) => setDbCategoryFilter(e.target.value)}
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="all">All Categories</option>
                    <option value="tables">Core Tables &amp; Schema</option>
                    <option value="columns">Payroll Engine Columns</option>
                    <option value="constraints">
                      Constraints &amp; Integrity
                    </option>
                    <option value="triggers">Functions &amp; Triggers</option>
                    <option value="rls">Row-Level Security (RLS)</option>
                  </select>
                </div>

                <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDbStatusFilter("all")}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      dbStatusFilter === "all"
                        ? "bg-background shadow-xs text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    All ({dbHealth?.checks.length ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDbStatusFilter("attention")}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      dbStatusFilter === "attention"
                        ? "bg-background shadow-xs text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Attention Required (
                    {(dbHealth?.summary.failed ?? 0) +
                      (dbHealth?.summary.warnings ?? 0)}
                    )
                  </button>
                  <button
                    type="button"
                    onClick={() => setDbStatusFilter("passed")}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      dbStatusFilter === "passed"
                        ? "bg-background shadow-xs text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Passed ({dbHealth?.summary.passed ?? 0})
                  </button>
                </div>
              </div>

              <div className="text-xs text-muted-foreground">
                Showing{" "}
                {
                  (dbHealth?.checks ?? [])
                    .filter((c) =>
                      dbCategoryFilter === "all"
                        ? true
                        : c.category === dbCategoryFilter,
                    )
                    .filter((c) => {
                      if (dbStatusFilter === "attention")
                        return c.status === "fail" || c.status === "warn";
                      if (dbStatusFilter === "passed")
                        return c.status === "pass";
                      return true;
                    }).length
                }{" "}
                item(s)
              </div>
            </div>

            {/* Checks Table / Cards */}
            <div className="overflow-hidden rounded-md border bg-card">
              <div className="border-b px-4 py-2.5 text-xs font-semibold">
                Database Schema &amp; Constraint Verification Items
              </div>
              <div className="divide-y">
                {dbHealthLoading ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    Running database health inspection against PostgreSQL
                    schema...
                  </div>
                ) : (dbHealth?.checks ?? []).length === 0 ? (
                  <div className="p-8 text-center text-xs text-muted-foreground">
                    No diagnostic check results returned. Click &quot;Re-run
                    Diagnostic&quot; above.
                  </div>
                ) : (
                  (dbHealth?.checks ?? [])
                    .filter((c) =>
                      dbCategoryFilter === "all"
                        ? true
                        : c.category === dbCategoryFilter,
                    )
                    .filter((c) => {
                      if (dbStatusFilter === "attention")
                        return c.status === "fail" || c.status === "warn";
                      if (dbStatusFilter === "passed")
                        return c.status === "pass";
                      return true;
                    })
                    .map((item) => (
                      <div
                        key={item.id}
                        className={`p-3 text-xs transition-colors ${
                          item.status === "fail"
                            ? "bg-rose-500/5 hover:bg-rose-500/10"
                            : item.status === "warn"
                              ? "bg-amber-500/5 hover:bg-amber-500/10"
                              : "hover:bg-muted/10"
                        }`}
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="flex items-start gap-2.5">
                            <div className="mt-0.5 shrink-0">
                              {item.status === "pass" && (
                                <CheckCircle2 className="size-4 text-emerald-500" />
                              )}
                              {item.status === "fail" && (
                                <XCircle className="size-4 text-destructive-text" />
                              )}
                              {item.status === "warn" && (
                                <AlertTriangle className="size-4 text-amber-500" />
                              )}
                            </div>
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold font-mono text-foreground">
                                  {item.title}
                                </span>
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                                  {item.categoryLabel}
                                </span>
                                {item.status === "pass" && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-400">
                                    ACTIVE
                                  </span>
                                )}
                                {item.status === "fail" && (
                                  <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-[11px] font-semibold text-destructive-text">
                                    MISSING / UNAPPLIED
                                  </span>
                                )}
                                {item.status === "warn" && (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-400">
                                    ATTENTION
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {item.description}
                              </p>
                              {item.details && (
                                <p
                                  className={`text-[11px] ${
                                    item.status === "fail"
                                      ? "text-destructive-text"
                                      : item.status === "warn"
                                        ? "text-amber-800 dark:text-amber-400"
                                        : "text-muted-foreground"
                                  }`}
                                >
                                  {item.details}
                                </p>
                              )}
                            </div>
                          </div>

                          {item.remediationSql && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                copyToClipboard(item.remediationSql!, item.id)
                              }
                              className="h-7 shrink-0 gap-1 px-2 text-[11px]"
                            >
                              {copiedId === item.id ? (
                                <>
                                  <Check className="size-3 text-emerald-500" />
                                  Copied!
                                </>
                              ) : (
                                <>
                                  <Copy className="size-3" />
                                  Copy Fix SQL
                                </>
                              )}
                            </Button>
                          )}
                        </div>

                        {item.remediationSql && (
                          <div className="mt-2.5 rounded bg-muted/40 p-2 font-mono text-[11px] text-foreground border border-border/50 overflow-x-auto">
                            <code>{item.remediationSql}</code>
                          </div>
                        )}
                      </div>
                    ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Edit Balance Dialog */}
      <Dialog
        open={!!editBalance}
        onOpenChange={(open) => !open && setEditBalance(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Leave Balance</DialogTitle>
            <DialogDescription>
              Adjust {editBalance?.employeeName}&apos;s leave balance ledger for{" "}
              {editBalance?.year}.
            </DialogDescription>
          </DialogHeader>
          {editBalance && (
            <div className="space-y-3 py-2 text-xs">
              <div className="space-y-1">
                <Label htmlFor="cf-days">
                  Carried Forward (from prev year)
                </Label>
                <Input
                  id="cf-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={editBalance.carriedForwardDays}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      carriedForwardDays: Number(e.target.value),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="acc-days">
                  Accrued Days (earned this year)
                </Label>
                <Input
                  id="acc-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={editBalance.accruedDays}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      accruedDays: Number(e.target.value),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="used-days">Used Days (consumed leaves)</Label>
                <Input
                  id="used-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={editBalance.usedDays}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      usedDays: Number(e.target.value),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="rounded border bg-muted/30 p-2.5 text-right font-medium">
                Closing Balance:{" "}
                <span className="font-bold text-emerald-800 dark:text-emerald-400">
                  {(
                    editBalance.carriedForwardDays +
                    editBalance.accruedDays -
                    editBalance.usedDays
                  ).toFixed(1)}{" "}
                  days
                </span>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEditBalance(null)}
              disabled={saveBalance.isPending}
            >
              Cancel
            </Button>
            <Button
              onClick={() => editBalance && saveBalance.mutate(editBalance)}
              disabled={saveBalance.isPending}
            >
              {saveBalance.isPending ? "Saving..." : "Save Adjustments"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
