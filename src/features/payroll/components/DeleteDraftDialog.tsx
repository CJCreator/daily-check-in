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
  teamName: TeamNameFn;
  deletePending: boolean;
  onConfirm: (runId: string) => void;
}

export function DeleteDraftDialog({
  open,
  onOpenChange,
  selected,
  teamName,
  deletePending,
  onConfirm,
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive-text">
            Delete Draft Payroll Run
          </DialogTitle>
          <DialogDescription>
            Are you sure you want to delete this draft run? All calculated
            payslips and custom deduction overrides in this draft will be
            removed.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text">
          Period: {selected?.period_start} to {selected?.period_end} (
          {teamName(selected?.team_id ?? null)})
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
            disabled={deletePending || !selected}
            onClick={() => selected && onConfirm(selected.id)}
          >
            Delete Draft Run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
