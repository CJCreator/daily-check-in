import { StatusChip } from "@/components/StatusChip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ValidatedRow } from "@/lib/balances-import";

const STATUS = {
  change: { variant: "success", label: "Will change" },
  no_change: { variant: "neutral", label: "No change" },
  error: { variant: "danger", label: "Error" },
} as const;

const days = (n: number | undefined) => (n === undefined ? "" : String(n));

export function PreviewTable({ rows }: { rows: ValidatedRow[] }) {
  return (
    <div className="max-h-[28rem] overflow-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Line</TableHead>
            <TableHead>Employee</TableHead>
            <TableHead>Leave</TableHead>
            <TableHead>Year</TableHead>
            <TableHead className="text-right">Current balance</TableHead>
            <TableHead className="text-right">Resulting balance</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Note</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.line}>
              <TableCell className="tabular-nums">{r.line}</TableCell>
              <TableCell>
                {r.employeeName || r.employeeCode || r.email || "Unknown"}
                {r.employeeCode && r.employeeName ? (
                  <span className="ml-1 text-xs text-muted-foreground">
                    {r.employeeCode}
                  </span>
                ) : null}
              </TableCell>
              <TableCell>{r.leaveCode}</TableCell>
              <TableCell className="tabular-nums">{r.year ?? ""}</TableCell>
              <TableCell className="text-right tabular-nums">
                {r.current
                  ? r.current.exists
                    ? days(r.current.closing)
                    : "No row"
                  : ""}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {days(r.resulting?.closing)}
              </TableCell>
              <TableCell>
                <StatusChip
                  variant={STATUS[r.status].variant}
                  label={STATUS[r.status].label}
                />
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {r.message}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
