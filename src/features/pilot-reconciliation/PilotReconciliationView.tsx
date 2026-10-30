import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { payrollRunsQuery } from "@/lib/data";
import { monthLabel } from "@/lib/month";
import type { PayrollRun } from "@/lib/payroll";
import {
  DEFAULT_NET_PAY_TOLERANCE,
  compareReconciliation,
} from "@/lib/pilot-reconciliation";
import {
  parseProcessFile,
  type ProcessFileParse,
} from "@/lib/pilot-reconciliation-file";
import {
  getPilotReconciliationFn,
  type PilotReconciliationBundle,
} from "@/lib/pilot-reconciliation.functions";
import { ReconciliationResults } from "./ReconciliationResults";

function runLabel(r: PayrollRun): string {
  return `${monthLabel(r.period_start.slice(0, 7))} (${r.period_start} to ${r.period_end}, ${r.status})`;
}

export function PilotReconciliationView() {
  const runsQuery = useQuery(payrollRunsQuery);
  const [runId, setRunId] = useState("");
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ProcessFileParse | null>(null);
  const [tolerance, setTolerance] = useState(String(DEFAULT_NET_PAY_TOLERANCE));

  const fetchBundle = useServerFn(getPilotReconciliationFn);
  const bundleQuery = useQuery({
    queryKey: ["pilot-reconciliation", runId],
    queryFn: () => fetchBundle({ data: { runId } }),
    enabled: runId !== "",
  });

  async function onFile(file: File | undefined) {
    if (!file) return;
    setFileName(file.name);
    setParsed(parseProcessFile(await file.text()));
  }

  const tol = Number(tolerance);
  const toleranceValid =
    tolerance.trim() !== "" && Number.isFinite(tol) && tol >= 0;

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted-foreground">
        Compare the payable days from the current process with the payslips of
        one payroll run. Nothing is saved: upload the file again to see the
        comparison again.
      </p>

      <QueryState<PayrollRun[]>
        query={runsQuery}
        loadingMessage="Loading payroll runs"
        empty={{
          heading: "No payroll runs yet",
          subtext: "Calculate a payroll run first, then compare it here.",
        }}
      >
        {(runs) => (
          <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="pilot-run">Payroll run</Label>
              <Select value={runId} onValueChange={setRunId}>
                <SelectTrigger id="pilot-run">
                  <SelectValue placeholder="Choose a payroll run" />
                </SelectTrigger>
                <SelectContent>
                  {runs.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {runLabel(r)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="pilot-file">Current process file (CSV)</Label>
              <Input
                id="pilot-file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
              <p className="text-xs text-muted-foreground">
                Columns: employee_code or email, payable_days, and optionally
                lop_days, net_pay, notes.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="pilot-tolerance">Net pay tolerance (Rs)</Label>
              <Input
                id="pilot-tolerance"
                type="number"
                min="0"
                step="0.5"
                value={tolerance}
                onChange={(e) => setTolerance(e.target.value)}
              />
              {!toleranceValid && (
                <p role="alert" className="text-xs text-destructive-text">
                  Enter zero or a positive amount.
                </p>
              )}
            </div>
          </div>
        )}
      </QueryState>

      {parsed && parsed.errors.length > 0 && (
        <div
          role="alert"
          className="max-w-3xl rounded-md border border-border p-3 text-sm"
        >
          <p className="font-medium">
            {parsed.rows.length === 0
              ? `${fileName} could not be used`
              : `${fileName}: ${parsed.errors.length} problem${parsed.errors.length === 1 ? "" : "s"}, those rows were skipped`}
          </p>
          <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
            {parsed.errors.slice(0, 10).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
            {parsed.errors.length > 10 && (
              <li>And {parsed.errors.length - 10} more.</li>
            )}
          </ul>
        </div>
      )}

      {runId === "" ? (
        <p className="text-sm text-muted-foreground">
          Choose a payroll run and upload the file to see the comparison.
        </p>
      ) : (
        <QueryState<PilotReconciliationBundle>
          query={bundleQuery}
          loadingMessage="Loading payslips"
        >
          {(bundle) =>
            parsed && parsed.rows.length > 0 && toleranceValid ? (
              <Results bundle={bundle} parsed={parsed} tolerance={tol} />
            ) : (
              <p className="text-sm text-muted-foreground">
                {bundle.payslips.length} payslip
                {bundle.payslips.length === 1 ? "" : "s"} in this run. Upload
                the current process file to compare.
              </p>
            )
          }
        </QueryState>
      )}
    </div>
  );
}

function Results({
  bundle,
  parsed,
  tolerance,
}: {
  bundle: PilotReconciliationBundle;
  parsed: ProcessFileParse;
  tolerance: number;
}) {
  const result = useMemo(
    () =>
      compareReconciliation({
        run: bundle.run,
        payslips: bundle.payslips,
        employees: bundle.employees,
        fileRows: parsed.rows,
        netTolerance: tolerance,
        ctx: bundle.ctx,
      }),
    [bundle, parsed, tolerance],
  );
  return (
    <ReconciliationResults
      result={result}
      filename={`pilot-reconciliation-${bundle.run.period_start.slice(0, 7)}.csv`}
    />
  );
}
