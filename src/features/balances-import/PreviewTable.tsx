import { StatusChip } from "@/components/StatusChip";
import {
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

// Sticky header cells. The shared Table wraps itself in its own scroller,
// which would stop the header sticking, so this uses a plain <table> inside
// the single scrolling box below.
const HEAD = "sticky top-0 z-10 bg-background shadow-[0_1px_0_var(--border)]";

export function PreviewTable({ rows }: { rows: ValidatedRow[] }) {
  return (
    <div className="max-h-[28rem] overflow-auto rounded-md border">
      <table className="w-full caption-bottom text-sm">
        <TableHeader>
          <TableRow>
            <TableHead className={HEAD}>Line</TableHead>
            <TableHead className={HEAD}>Employee</TableHead>
            <TableHead className={HEAD}>Leave</TableHead>
            <TableHead className={HEAD}>Year</TableHead>
            <TableHead className={`${HEAD} text-right`}>
              Current balance
            </TableHead>
            <TableHead className={`${HEAD} text-right`}>
              Resulting balance
            </TableHead>
            <TableHead className={HEAD}>Status</TableHead>
            <TableHead className={HEAD}>Note</TableHead>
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
      </table>
    </div>
  );
}
