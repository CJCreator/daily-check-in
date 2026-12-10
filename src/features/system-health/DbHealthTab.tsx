import { formatTimeIst, plural } from "@/lib/format";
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
import { ToggleGroup } from "@/components/ui/toggle-group";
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
              <div className="text-xs font-medium text-muted-foreground">
                Data setup status
              </div>
              <div className="mt-1 flex items-center gap-2 text-sm font-semibold">
                {dbHealth?.isHealthy ? (
                  <>
                    <ShieldCheck className="size-4 text-success-text" />
                    <span className="text-success-text">All in place</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="size-4 text-destructive-text" />
                    <span className="text-destructive-text">
                      Needs attention
                    </span>
                  </>
                )}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {dbHealth?.isHealthy
                  ? "Everything CheckInDaily needs is set up."
                  : `${dbHealth?.summary.failed ?? 0} failed, ${plural(dbHealth?.summary.warnings ?? 0, "warning")}`}
              </div>
            </div>

            <div className="rounded-md border bg-card p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Checks run
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {plural(dbHealth?.summary.total ?? 0, "check")} run
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Across 5 areas of your data setup
              </div>
            </div>

            <div className="rounded-md border bg-card p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Passed
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold tabular-nums text-success-text">
                <CheckCircle2 className="size-4 text-success-text" />
                {dbHealth?.summary.passed ?? 0} passed
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Working as expected
              </div>
            </div>

            <div className="rounded-md border bg-card p-3">
              <div className="text-xs font-medium text-muted-foreground">
                Problems found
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
                  <CheckCircle2 className="size-4 text-success-text" />
                )}
                {dbHealth?.summary.failed ?? 0} failed,{" "}
                {plural(dbHealth?.summary.warnings ?? 0, "warning")}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {dbHealth?.timestamp
                  ? `Checked at ${formatTimeIst(dbHealth.timestamp)}`
                  : "No check run yet"}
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
              <div className="rounded-md border border-warning/30 bg-warning/5 p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-warning-text">
                      <Terminal className="size-4" aria-hidden="true" />
                      {plural(remediationItems.length, "setup fix")} needed
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Some parts of your data setup are missing. Share the fix
                      script below with your developer.
                    </p>
                  </div>
                </div>
                <details className="group">
                  <summary className="cursor-pointer text-xs font-medium text-foreground">
                    Advanced: fix script for your developer
                  </summary>
                  <div className="mt-2 space-y-2">
                    <p className="text-xs text-muted-foreground">
                      Safe to run more than once. Run it in the Supabase SQL
                      editor to add the missing columns, rules and triggers.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        copyToClipboard(combinedSql, "all_remediation")
                      }
                      className="gap-1.5 text-xs border-warning/40 text-warning-text hover:bg-warning/10"
                    >
                      {copiedId === "all_remediation" ? (
                        <>
                          <Check
                            className="size-3.5 text-success-text"
                            aria-hidden="true"
                          />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" aria-hidden="true" />
                          Copy fix script
                        </>
                      )}
                    </Button>
                    <pre className="max-h-56 overflow-auto rounded bg-card/80 p-3 font-mono text-xs text-foreground border leading-relaxed">
                      {combinedSql}
                    </pre>
                  </div>
                </details>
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
                  Area:
                </Label>
                <select
                  id="db-cat-filter"
                  value={dbCategoryFilter}
                  onChange={(e) => setDbCategoryFilter(e.target.value)}
                  className="h-8 rounded-md border bg-background px-2 text-xs"
                >
                  <option value="all">All areas</option>
                  <option value="tables">Core data</option>
                  <option value="columns">Payroll data</option>
                  <option value="constraints">Data rules</option>
                  <option value="triggers">Automatic actions</option>
                  <option value="rls">Who can see what</option>
                </select>
              </div>

              <ToggleGroup<DbStatusFilter>
                label="Show checks"
                value={dbStatusFilter}
                onValueChange={setDbStatusFilter}
                options={[
                  {
                    value: "all",
                    label: `All (${dbHealth?.checks.length ?? 0})`,
                  },
                  {
                    value: "attention",
                    label: `Needs attention (${
                      (dbHealth?.summary.failed ?? 0) +
                      (dbHealth?.summary.warnings ?? 0)
                    })`,
                  },
                  {
                    value: "passed",
                    label: `Passed (${dbHealth?.summary.passed ?? 0})`,
                  },
                ]}
              />
            </div>

            <div className="text-xs text-muted-foreground">
              Showing{" "}
              {plural(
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
                  }).length,
                "check",
              )}
            </div>
          </div>

          {/* Checks Table / Cards */}
          <div className="overflow-hidden rounded-md border bg-card">
            <div className="border-b px-4 py-2.5 text-xs font-semibold">
              All checks
            </div>
            <div className="divide-y">
              {(dbHealth?.checks ?? []).length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No check results yet. Select "Run checks again" above.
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
                          ? "bg-destructive/5 hover:bg-destructive/10"
                          : item.status === "warn"
                            ? "bg-warning/5 hover:bg-warning/10"
                            : "hover:bg-muted/10"
                      }`}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex items-start gap-2.5">
                          <div className="mt-0.5 shrink-0">
                            {item.status === "pass" && (
                              <CheckCircle2 className="size-4 text-success-text" />
                            )}
                            {item.status === "fail" && (
                              <XCircle className="size-4 text-destructive-text" />
                            )}
                            {item.status === "warn" && (
                              <AlertTriangle className="size-4 text-warning-text" />
                            )}
                          </div>
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-foreground">
                                {item.title}
                              </span>
                              <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                                {item.categoryLabel}
                              </span>
                              {item.status === "pass" && (
                                <span className="rounded bg-success/15 px-1.5 py-0.5 text-xs font-semibold text-success-text">
                                  In place
                                </span>
                              )}
                              {item.status === "fail" && (
                                <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-xs font-semibold text-destructive-text">
                                  Missing
                                </span>
                              )}
                              {item.status === "warn" && (
                                <span className="rounded bg-warning/15 px-1.5 py-0.5 text-xs font-semibold text-warning-text">
                                  Needs attention
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {item.description}
                            </p>
                            {item.details && (
                              <p
                                className={`text-xs ${
                                  item.status === "fail"
                                    ? "text-destructive-text"
                                    : item.status === "warn"
                                      ? "text-warning-text"
                                      : "text-muted-foreground"
                                }`}
                              >
                                {item.details}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {item.remediationSql && (
                        <details className="mt-2.5">
                          <summary className="cursor-pointer text-xs font-medium text-foreground">
                            Advanced: fix script for your developer
                          </summary>
                          <div className="mt-2 space-y-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                copyToClipboard(item.remediationSql!, item.id)
                              }
                              className="gap-1 px-2 text-xs"
                            >
                              {copiedId === item.id ? (
                                <>
                                  <Check
                                    className="size-3 text-success-text"
                                    aria-hidden="true"
                                  />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="size-3" aria-hidden="true" />
                                  Copy fix script
                                </>
                              )}
                            </Button>
                            <div className="rounded bg-muted/40 p-2 font-mono text-xs text-foreground border border-border/50 overflow-x-auto">
                              <code>{item.remediationSql}</code>
                            </div>
                          </div>
                        </details>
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
