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
  confirmText: string;
  setConfirmText: (v: string) => void;
  actionPending: boolean;
  onConfirm: () => void;
}

export function PublishDialog({
  open,
  onOpenChange,
  selected,
  payslips,
  totals,
  confirmText: publishConfirmText,
  setConfirmText: setPublishConfirmText,
  actionPending,
  onConfirm,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive-text">
            Confirm Payroll Publication
          </DialogTitle>
          <DialogDescription>
            Publishing this run permanently locks it into PostgreSQL as
            immutable financial history.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="rounded border bg-muted/40 p-3 space-y-1">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Period:</span>
              <span className="font-semibold">
                {selected?.period_start} – {selected?.period_end}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Employees Included:</span>
              <span className="font-semibold">{payslips.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                Total Net Disbursement:
              </span>
              <span className="font-semibold">{formatMoney(totals.net)}</span>
            </div>
          </div>

          <div className="rounded border border-destructive/30 bg-destructive/10 p-2.5 text-destructive-text">
            <strong>Irrevocable Legal Lock:</strong> Once published, payslips
            become visible to employees and database triggers permanently abort
            any update or deletion. Future corrections must be processed as
            adjustments in subsequent months.
          </div>

          <div className="space-y-1">
            <Label htmlFor="confirm-publish" className="text-xs">
              Type <strong className="text-foreground">PUBLISH</strong> to
              confirm:
            </Label>
            <Input
              id="confirm-publish"
              value={publishConfirmText}
              onChange={(e) => setPublishConfirmText(e.target.value)}
              placeholder="PUBLISH"
              className="h-8 text-xs font-mono"
            />
          </div>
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
            variant="destructive"
            size="sm"
            disabled={actionPending || publishConfirmText !== "PUBLISH"}
            onClick={() => onConfirm()}
          >
            Confirm &amp; Publish Run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
