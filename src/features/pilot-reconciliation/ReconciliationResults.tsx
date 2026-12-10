import { Download } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { StatusChip, type StatusIntent } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { Stat, StatRow } from "@/components/ui/stat-row";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatMoney } from "@/lib/payroll";
import {
  reconciliationToCsv,
  STATUS_LABELS,
  type Reconciliation,
  type ReconRow,
  type ReconStatus,
} from "@/lib/pilot-reconciliation";

const STATUS_ORDER: ReconStatus[] = [
  "differs",
  "missing_in_file",
  "missing_in_app",
  "duplicate_in_file",
  "match",
];

const STATUS_INTENT: Record<ReconStatus, StatusIntent> = {
  match: "success",
  differs: "danger",
  missing_in_file: "warning",
  missing_in_app: "warning",
  duplicate_in_file: "info",
};

function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function NoValue() {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">No value</span>
    </>
  );
}

function days(n: number | null): ReactNode {
  return n === null ? <NoValue /> : String(n);
}

function money(n: number | null): ReactNode {
  return n === null ? <NoValue /> : formatMoney(n);
}

function signed(
  n: number | null,
  fmt: (v: number) => string = String,
): ReactNode {
  if (n === null) return <NoValue />;
  if (n === 0) return "0";
  return `${n > 0 ? "+" : "−"}${fmt(Math.abs(n))}`;
}

function Cause({ row }: { row: ReconRow }) {
  const lines = row.status === "differs" ? [...row.hints] : [row.detail];
  if (row.fileNotes) lines.push(`File note: ${row.fileNotes}`);
  const text = lines.filter(Boolean);
  if (text.length === 0)
    return (
      <span className="text-muted-foreground">
        <NoValue />
      </span>
    );
  return (
    <ul className="space-y-1 text-xs">
      {text.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ul>
  );
}

export function ReconciliationResults({
  result,
  filename,
}: {
  result: Reconciliation;
  filename: string;
}) {
  const [filter, setFilter] = useState<ReconStatus | "all">("all");
  const visible = useMemo(
    () =>
      filter === "all"
        ? result.rows
        : result.rows.filter((r) => r.status === filter),
    [result.rows, filter],
  );
  const { summary } = result;

  return (
    <div className="space-y-4">
      <StatRow className="sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Employees compared" value={summary.total} />
        <Stat label="Match" value={summary.match} />
        <Stat label="Differs" value={summary.differs} />
        <Stat label="Missing in file" value={summary.missing_in_file} />
        <Stat label="Missing in app" value={summary.missing_in_app} />
        <Stat
          label="Total days difference"
          value={summary.totalAbsDiffDays}
          hint={`Rows that differ. Duplicates: ${summary.duplicate_in_file}`}
        />
      </StatRow>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Filter by status"
        >
          <Button
            size="sm"
            variant={filter === "all" ? "default" : "outline"}
            onClick={() => setFilter("all")}
          >
            All ({summary.total})
          </Button>
          {STATUS_ORDER.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={filter === s ? "default" : "outline"}
              onClick={() => setFilter(s)}
            >
              {STATUS_LABELS[s]} ({summary[s]})
            </Button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            downloadCsv(reconciliationToCsv(visible), filename);
            toast.success("CSV downloaded");
          }}
        >
          <Download className="mr-2 h-4 w-4" />
          Export CSV
        </Button>
      </div>

      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No employees with this status.
        </p>
      ) : (
        <DataTableFrame>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">
                  Payable days (file / app)
                </TableHead>
                <TableHead className="text-right">
                  LOP days (file / app)
                </TableHead>
                <TableHead className="text-right">
                  Net pay (file / app)
                </TableHead>
                <TableHead>Probable cause</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.key}>
                  <TableCell>
                    <StatusChip
                      variant={STATUS_INTENT[r.status]}
                      label={STATUS_LABELS[r.status]}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">
                      {r.name || r.email || r.employeeCode}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {[r.employeeCode, r.email].filter(Boolean).join(" · ")}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {days(r.filePayable)} / {days(r.appPayable)}
                    {r.payableDiff !== null && r.payableDiff !== 0 && (
                      <div className="text-xs text-muted-foreground">
                        {signed(r.payableDiff)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {days(r.fileLop)} / {days(r.appLop)}
                    {r.lopDiff !== null && r.lopDiff !== 0 && (
                      <div className="text-xs text-muted-foreground">
                        {signed(r.lopDiff)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(r.fileNet)} / {money(r.appNet)}
                    {r.netDiff !== null && r.netDiff !== 0 && (
                      <div className="text-xs text-muted-foreground">
                        {signed(r.netDiff, formatMoney)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="max-w-md">
                    <Cause row={r} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DataTableFrame>
      )}
    </div>
  );
}
