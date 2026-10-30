import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Upload } from "lucide-react";
import { useMemo, useRef } from "react";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Stat, StatRow } from "@/components/ui/stat-row";
import { downloadCsv } from "@/features/balances-import/download";
import { PreviewTable } from "@/features/balances-import/PreviewTable";
import { ResultPanel } from "@/features/balances-import/ResultPanel";
import { useBalancesImport } from "@/features/balances-import/useBalancesImport";
import {
  buildPreviewCsv,
  buildTemplateCsv,
  DEFAULT_REASON,
  summarizeValidated,
} from "@/lib/balances-import";
import {
  commitBalancesChunk,
  finishBalancesImport,
  getBalancesImportTemplate,
  previewBalancesImport,
} from "@/lib/balances-import.functions";
import { meQuery } from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/balances-import")({
  head: () => ({
    meta: [
      { title: "Opening leave balances — CheckInDaily" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: BalancesImportPage,
});

function BalancesImportPage() {
  const meQ = useQuery(meQuery);
  const me = meQ.data;
  const canAdjust = me
    ? holdsAtLeast(me.roles, "leave.balance.adjust", "org")
    : false;

  const getTemplate = useServerFn(getBalancesImportTemplate);
  const preview = useServerFn(previewBalancesImport);
  const commit = useServerFn(commitBalancesChunk);
  const finish = useServerFn(finishBalancesImport);

  const templateQ = useQuery({
    queryKey: ["balances-import", "template"],
    queryFn: () => getTemplate(),
    enabled: canAdjust,
  });

  const fns = useMemo(
    () => ({ preview, commit, finish }),
    [preview, commit, finish],
  );
  const flow = useBalancesImport(fns);
  const fileInput = useRef<HTMLInputElement>(null);

  if (!me) {
    return (
      <AppShell title="Opening leave balances">
        <QueryState query={meQ}>{() => null}</QueryState>
      </AppShell>
    );
  }
  if (!canAdjust) {
    return (
      <AppShell title="Opening leave balances">
        <p className="text-sm text-muted-foreground">
          Only HR can load opening leave balances.
        </p>
      </AppShell>
    );
  }

  const counts = summarizeValidated(flow.preview);

  return (
    <AppShell wide title="Opening leave balances">
      <div className="space-y-6">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Load the accrued leave balance each person starts with in
          CheckInDaily. The file sets the accrued balance to the number you
          give, so loading the same file twice changes nothing the second time.
          Every change is written to the audit log with the reason, which
          defaults to &quot;{DEFAULT_REASON}&quot;.
        </p>

        <section className="space-y-2 rounded-md border bg-card p-4">
          <h2 className="text-sm font-semibold">1. Template</h2>
          <p className="text-sm text-muted-foreground">
            One row per active employee and leave type that keeps a balance.
            Type the opening_days (and carried_forward_days if needed). Rows
            with no days typed are ignored. Columns: employee_code or email,
            leave_code, year, opening_days, optional carried_forward_days,
            optional reason.
          </p>
          <QueryState
            query={templateQ}
            loadingMessage="Loading employees and leave types"
          >
            {(t) => (
              <Button
                variant="outline"
                onClick={() =>
                  downloadCsv(
                    buildTemplateCsv(
                      t.employees,
                      t.codes.map((c) => c.short_code),
                      t.year,
                    ),
                    `opening-balances-template-${t.year}.csv`,
                  )
                }
              >
                <Download className="mr-1.5 size-4" /> Download template (
                {t.employees.length} employees, {t.codes.length} leave types)
              </Button>
            )}
          </QueryState>
        </section>

        <section className="space-y-3 rounded-md border bg-card p-4">
          <h2 className="text-sm font-semibold">2. Upload and check</h2>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="Opening balances CSV file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void flow.choose(file);
            }}
          />
          {(flow.phase === "choose" || flow.phase === "checking") && (
            <Button
              disabled={flow.phase === "checking"}
              onClick={() => fileInput.current?.click()}
            >
              <Upload className="mr-1.5 size-4" />
              {flow.phase === "checking"
                ? "Checking the file"
                : "Choose CSV file"}
            </Button>
          )}
          {flow.error && flow.phase !== "done" && (
            <Alert variant="destructive">
              <AlertDescription>{flow.error}</AlertDescription>
            </Alert>
          )}

          {(flow.phase === "preview" || flow.phase === "committing") && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {flow.fileName}: {flow.parsed?.fileRowCount ?? 0} rows in the
                file
                {flow.parsed?.ignoredBlank
                  ? `, ${flow.parsed.ignoredBlank} blank rows ignored`
                  : ""}
                .
              </p>
              <StatRow>
                <Stat label="Rows checked" value={counts.total} />
                <Stat label="Will change" value={counts.toChange} />
                <Stat label="No change" value={counts.noChange} />
                <Stat label="Errors" value={counts.errors} />
              </StatRow>
              <PreviewTable rows={flow.preview} />
              {flow.phase === "committing" ? (
                <div className="space-y-1" role="status">
                  <Progress
                    value={
                      flow.progress.total === 0
                        ? 100
                        : (flow.progress.done / flow.progress.total) * 100
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    Writing balances: {flow.progress.done} of{" "}
                    {flow.progress.total}
                  </p>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void flow.commit()}>
                    {counts.toChange === 0
                      ? "Finish, nothing to write"
                      : `Write ${counts.toChange} balance${counts.toChange === 1 ? "" : "s"}`}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      downloadCsv(
                        buildPreviewCsv(flow.preview),
                        "opening-balances-preview.csv",
                      )
                    }
                  >
                    Download preview
                  </Button>
                  <Button variant="ghost" onClick={flow.reset}>
                    Cancel
                  </Button>
                </div>
              )}
              {counts.errors > 0 && flow.phase === "preview" && (
                <p className="text-sm text-muted-foreground">
                  Rows with errors are not written. Fix them in the file and
                  upload it again; rows already written then show as no change.
                </p>
              )}
            </div>
          )}
        </section>

        {flow.phase === "done" && (
          <section className="space-y-3 rounded-md border bg-card p-4">
            <h2 className="text-sm font-semibold">3. Result</h2>
            <ResultPanel results={flow.results} onAgain={flow.reset} />
            {flow.error && (
              <Alert variant="destructive">
                <AlertDescription>{flow.error}</AlertDescription>
              </Alert>
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}
