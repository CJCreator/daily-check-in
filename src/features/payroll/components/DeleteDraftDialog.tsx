import { ConfirmDialog } from "@/components/ConfirmDialog";

import { type PayrollRun } from "@/lib/payroll";
import { formatPeriodRange, type TeamNameFn } from "../helpers";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selected: PayrollRun | null;
  teamName: TeamNameFn;
  /** Use a mutateAsync call so a failure stays visible inside the dialog. */
  onConfirm: (runId: string) => Promise<unknown>;
}

export function DeleteDraftDialog({
  open,
  onOpenChange,
  selected,
  teamName,
  onConfirm,
}: Props) {
  const label = selected
    ? `${formatPeriodRange(selected.period_start, selected.period_end)} (${teamName(selected.team_id)})`
    : "this run";
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete the draft run for ${label}?`}
      description="Every calculated payslip and deduction change in this draft will be removed."
      tone="destructive"
      irreversible
      confirmLabel="Delete draft run"
      onConfirm={async () => {
        if (selected) await onConfirm(selected.id);
      }}
    />
  );
}
