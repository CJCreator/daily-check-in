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
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selected: PayrollRun | null;
  payslips: Payslip[];
  totals: PayslipTotals;
  teamName: TeamNameFn;
  actionPending: boolean;
  onConfirm: () => void;
}

export function FinalizeDialog({
  open,
  onOpenChange,
  selected,
  payslips,
  totals,
  teamName,
  actionPending,
  onConfirm,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirm Payroll Finalization</DialogTitle>
          <DialogDescription>
            Review net disbursable totals before finalizing this payroll run.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="rounded border bg-muted/40 p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Period:</span>
              <span className="font-semibold">
                {selected?.period_start} – {selected?.period_end}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Scope:</span>
              <span className="font-semibold">
                {teamName(selected?.team_id ?? null)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Employees Included:</span>
              <span className="font-semibold">{payslips.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Gross Remuneration:</span>
              <span className="font-semibold">{formatMoney(totals.gross)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total Deductions:</span>
              <span className="font-semibold">
                {formatMoney(totals.gross - totals.net)}
              </span>
            </div>
            <div className="flex justify-between border-t pt-1.5 font-bold text-foreground">
              <span>Net Disbursable:</span>
              <span className="text-emerald-800 dark:text-emerald-400">
                {formatMoney(totals.net)}
              </span>
            </div>
          </div>

          <p className="text-muted-foreground">
            Finalizing locks calculations and validates attendance. You can then
            review and publish payslips to employees.
          </p>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={actionPending}
            onClick={() => onConfirm()}
          >
            Confirm Finalize
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
