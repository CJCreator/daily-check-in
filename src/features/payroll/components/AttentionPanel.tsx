import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ListPlus,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDays } from "@/lib/attendance";
import { monthLabel } from "@/lib/month";
import {
  formatMoney,
  PAYSLIP_DAY_COLUMNS,
  type CustomDeductionItem,
  type PayrollRun,
  type Payslip,
} from "@/lib/payroll";
import type { PayslipTotals, TeamNameFn } from "../helpers";

interface Props {
  selected: PayrollRun;
}

export function AttentionPanel({ selected }: Props) {
  const all = selected.items_requiring_attention ?? [];
  const items = all.filter((i) => i.kind === "unclassified_code");
  const taxItems = all.filter((i) => i.kind === "missing_tax_declaration");
  const receiptItems = all.filter(
    (i) => i.kind === "reimbursement_receipt_archived",
  );
  return (
    <>
      {receiptItems.length > 0 && (
        <section className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-400" />
            <div>
              <h4 className="font-semibold text-amber-950 dark:text-amber-200">
                {receiptItems.length} approved claim(s) have an archived receipt
              </h4>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {receiptItems.map((item) => (
                  <li key={item.claimId ?? item.message}>{item.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      {taxItems.length > 0 && (
        <section className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-400" />
            <div>
              <h4 className="font-semibold text-amber-950 dark:text-amber-200">
                {taxItems.length} employee(s) have no tax declaration
              </h4>
              <p className="mt-1 text-muted-foreground">
                TDS for these employees was worked out under the new regime with
                no investments. Ask them to submit a declaration on the Tax
                Declaration screen, then recalculate the run.
              </p>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {taxItems.map((item) => (
                  <li key={item.employeeId ?? item.employeeName}>
                    {item.employeeName ?? item.employeeId}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      {items.length > 0 && (
        <section className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-foreground shadow-none">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-400" />
            <div>
              <h4 className="font-semibold text-amber-950 dark:text-amber-200">
                {items.length} attendance code(s) defaulted to Loss of Pay
              </h4>
              <p className="mt-1 text-muted-foreground">
                The following codes have no configured Payroll Treatment and
                were treated as Unpaid Loss of Pay during payroll calculation:
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {items.map((item, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-950 dark:text-amber-100"
                  >
                    {item.shortCode ?? item.codeId}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-muted-foreground">
                Configure their treatment in{" "}
                <Link
                  to="/codes"
                  className="font-medium text-primary underline hover:text-primary/80"
                >
                  Attendance Codes
                </Link>{" "}
                and recalculate wages if needed.
              </p>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
