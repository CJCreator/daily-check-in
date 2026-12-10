import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  PURGE_CONFIRMATION_WORD,
  isDryRunFresh,
  totalCount,
  type RetentionPolicy,
  type RetentionRun,
} from "@/lib/retention";
import { PolicyRow } from "./PolicyRow";
import { PurgeDialog } from "./PurgeDialog";
import {
  useRetentionMutations,
  useRetentionOverviewQueryOptions,
} from "./useRetention";

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function RunsTable({
  runs,
  policies,
}: {
  runs: RetentionRun[];
  policies: RetentionPolicy[];
}) {
  const labels = new Map(policies.map((p) => [p.record_type, p.label]));
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When (IST)</TableHead>
          <TableHead>Kind</TableHead>
          <TableHead>Records</TableHead>
          <TableHead>By type</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((run) => (
          <TableRow key={run.id}>
            <TableCell className="text-xs">{when(run.started_at)}</TableCell>
            <TableCell className="text-xs">
              {run.mode === "dry_run" ? "Dry run" : "Purge"}
            </TableCell>
            <TableCell className="text-xs">{totalCount(run.counts)}</TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {Object.entries(run.counts)
                .filter(([, n]) => n > 0)
                .map(([type, n]) => `${labels.get(type) ?? type}: ${n}`)
                .join(", ") || "Nothing past its period"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function RetentionScreen() {
  const query = useQuery(useRetentionOverviewQueryOptions());
  const { savePolicy, runDry, runPurge } = useRetentionMutations();
  const [purgeOpen, setPurgeOpen] = useState(false);

  return (
    <QueryState query={query} loadingMessage="Loading retention settings">
      {({ policies, runs }) => {
        const latestDry = runs.find((r) => r.mode === "dry_run") ?? null;
        const fresh = isDryRunFresh(latestDry, policies, new Date());
        return (
          <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
            <section
              aria-labelledby="retention-help"
              className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs"
            >
              <h2 id="retention-help" className="text-sm font-medium">
                How retention works
              </h2>
              <p>
                A weekly report counts the records past their retention period
                and tells the admins. Nothing is removed until an admin runs a
                dry run on this screen and then confirms the purge.
              </p>
              <p>
                Minimum retention periods are built in and can't be lowered
                here. They are working figures to confirm with your company
                accountant:
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  Payroll runs, payslips, final settlements and tax declarations
                  (including Form 16 data): 8 years.
                </li>
                <li>Attendance, work sessions and leave records: 3 years.</li>
                <li>
                  Employee records are only touched once the person is archived.
                </li>
                <li>
                  Anything tied to a payroll run that is not yet published is
                  kept.
                </li>
                <li>The audit log is never archived or purged.</li>
              </ul>
              <p>
                "Archive" moves records out of everyday screens and keeps a
                copy. "Purge" deletes them for good.
              </p>
              <p>
                Former employees' personal data (PAN, bank details, addresses,
                documents and letters) is not purged here. HR anonymises it on
                the Data Requests page once the retention period after exit has
                ended.
              </p>
            </section>

            <section aria-labelledby="retention-policies" className="space-y-2">
              <h2 id="retention-policies" className="text-sm font-medium">
                Retention periods
              </h2>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Record type</TableHead>
                    <TableHead>Statutory minimum</TableHead>
                    <TableHead>Keep for (days)</TableHead>
                    <TableHead>After that</TableHead>
                    <TableHead>Included</TableHead>
                    <TableHead>
                      <span className="sr-only">Save</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {policies.map((policy) => (
                    <PolicyRow
                      key={`${policy.record_type}-${policy.updated_at}`}
                      policy={policy}
                      saving={savePolicy.isPending}
                      pendingCount={
                        latestDry
                          ? (latestDry.counts[policy.record_type] ?? 0)
                          : undefined
                      }
                      onSave={(input) => savePolicy.mutateAsync(input)}
                    />
                  ))}
                </TableBody>
              </Table>
            </section>

            <section aria-labelledby="retention-run" className="space-y-2">
              <h2 id="retention-run" className="text-sm font-medium">
                Dry run and purge
              </h2>
              <ol
                id="retention-steps"
                className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground"
              >
                <li>
                  Run a dry run. It counts records past their period and removes
                  nothing.
                </li>
                <li>Check the counts below.</li>
                <li>
                  Run purge and type {PURGE_CONFIRMATION_WORD} to confirm.
                  Records set to archive are copied first, then removed; records
                  set to purge are deleted for good.
                </li>
              </ol>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runDry.isPending}
                  onClick={() => runDry.mutate()}
                >
                  Run dry run
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={!fresh || runPurge.isPending}
                  aria-describedby="retention-steps"
                  onClick={() => setPurgeOpen(true)}
                >
                  Run purge
                </Button>
                <span className="text-xs text-muted-foreground">
                  {fresh
                    ? `Latest dry run: ${totalCount(latestDry?.counts ?? {})} records, ${when(latestDry!.started_at)}.`
                    : "Run a dry run first. A purge needs a dry run from the last 24 hours, taken after the latest settings change."}
                </span>
              </div>
              <RunsTable runs={runs} policies={policies} />
            </section>

            <PurgeDialog
              open={purgeOpen}
              onOpenChange={setPurgeOpen}
              dryRun={latestDry}
              policies={policies}
              pending={runPurge.isPending}
              onConfirm={() =>
                runPurge.mutate("PURGE", {
                  onSettled: () => setPurgeOpen(false),
                })
              }
            />
          </div>
        );
      }}
    </QueryState>
  );
}
