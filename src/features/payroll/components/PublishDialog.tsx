import { ConfirmDialog } from "@/components/ConfirmDialog";

import { formatMoney } from "@/lib/payroll";
import { formatPeriodRange } from "../helpers";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pay period, as plain YYYY-MM-DD dates. */
  periodStart: string | null | undefined;
  periodEnd: string | null | undefined;
  employeeCount: number;
  netTotal: number;
  /** Use a mutateAsync call so a failure stays visible inside the dialog. */
  onConfirm: () => Promise<unknown>;
}

/** The one publish confirmation, used by the HR screen and the confirm-only screen. */
export function PublishDialog({
  open,
  onOpenChange,
  periodStart,
  periodEnd,
  employeeCount,
  netTotal,
  onConfirm,
}: Props) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Publish payslips?"
      description="Publishing shows every payslip to its employee and locks the run for good. Changes after this have to go in as adjustments in a later month."
      tone="destructive"
      irreversible
      typedWord="PUBLISH"
      confirmLabel="Publish payslips"
      onConfirm={async () => {
        await onConfirm();
      }}
    >
      <div className="space-y-1 rounded border bg-muted/40 p-3 text-xs">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Period</span>
          <span className="font-semibold">
            {formatPeriodRange(periodStart, periodEnd)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Employees included</span>
          <span className="font-semibold">{employeeCount}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Net pay</span>
          <span className="font-semibold">{formatMoney(netTotal)}</span>
        </div>
      </div>
    </ConfirmDialog>
  );
}
