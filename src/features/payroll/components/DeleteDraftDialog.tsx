import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { type PayrollRun } from "@/lib/payroll";
import type { TeamNameFn } from "../helpers";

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
