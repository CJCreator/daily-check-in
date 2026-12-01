import { formatTimeIst } from "@/lib/format";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";

import { QueryState } from "@/components/QueryState";
import type { QueryLike } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { DatabaseHealthReport } from "@/lib/database-health.functions";

export type DbStatusFilter = "all" | "attention" | "passed";

export function DbHealthTab({
  dbHealthResult,
  dbCategoryFilter,
  setDbCategoryFilter,
  dbStatusFilter,
  setDbStatusFilter,
  copiedId,
  copyToClipboard,
}: {
  dbHealthResult: QueryLike<DatabaseHealthReport>;
  dbCategoryFilter: string;
  setDbCategoryFilter: (value: string) => void;
  dbStatusFilter: DbStatusFilter;
  setDbStatusFilter: (value: DbStatusFilter) => void;
  copiedId: string | null;
  copyToClipboard: (text: string, id: string) => void;
}) {
  return (
    <QueryState query={dbHealthResult}>
      {(dbHealth) => (
        <div className="space-y-4">
          {/* Status Summary Banner */}
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-md border bg-card p-3">
              <div className="text-[11px] font-medium text-muted-foreground">
                Database &amp; Schema Status
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                {dbHealth?.isHealthy ? (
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
                  ? `Scanned at ${formatTimeIst(dbHealth.timestamp)}`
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
                      Execute this idempotent SQL block in your
                      Supabase SQL editor to apply missing columns, constraints,
                      and triggers.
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
                    if (dbStatusFilter === "passed") return c.status === "pass";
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
              {(dbHealth?.checks ?? []).length === 0 ? (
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
                    if (dbStatusFilter === "passed") return c.status === "pass";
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
    </QueryState>
  );
}
