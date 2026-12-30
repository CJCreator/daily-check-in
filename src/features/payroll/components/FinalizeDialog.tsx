import { useEffect, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { formatMoney, type PayrollRun, type Payslip } from "@/lib/payroll";
import {
  formatPeriodRange,
  type PayslipTotals,
  totalDeductions,
  type TeamNameFn,
} from "../helpers";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selected: PayrollRun | null;
  payslips: Payslip[];
  totals: PayslipTotals;
  teamName: TeamNameFn;
  /** Use a mutateAsync call so a failure stays visible inside the dialog. */
  onConfirm: () => Promise<unknown>;
}

export function FinalizeDialog({
  open,
  onOpenChange,
  selected,
  payslips,
  totals,
  teamName,
  onConfirm,
}: Props) {
  // What net pay adds to or takes from gross less deductions.
  const claimsAndLines =
    Math.round((totals.net - totals.gross + totalDeductions(totals)) * 100) /
    100;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Finalize this payroll run?"
      description="Finalizing freezes the amounts on every payslip: days worked, leave and Loss of Pay (LOP) days, salary, deductions and one-time lines. It also checks that no attendance day is still unconfirmed. You can reopen the run until it is published. Publishing is permanent."
      confirmLabel="Finalize run"
      onConfirm={async () => {
        await onConfirm();
      }}
    >
      <div className="space-y-1.5 rounded border bg-muted/40 p-3 text-xs">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Period</span>
          <span className="font-semibold">
            {formatPeriodRange(selected?.period_start, selected?.period_end)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Scope</span>
          <span className="font-semibold">
            {teamName(selected?.team_id ?? null)}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Employees included</span>
          <span className="font-semibold">{payslips.length}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Gross pay</span>
          <span className="font-semibold">{formatMoney(totals.gross)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Total deductions</span>
          <span className="font-semibold">
            {formatMoney(totalDeductions(totals))}
          </span>
        </div>
        {claimsAndLines !== 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">
              Claims and one-time lines
            </span>
            <span className="font-semibold">{formatMoney(claimsAndLines)}</span>
          </div>
        )}
        <div className="flex justify-between border-t pt-1.5 font-bold text-foreground">
          <span>Net pay</span>
          <span>{formatMoney(totals.net)}</span>
        </div>
      </div>
    </ConfirmDialog>
  );
}

export const REOPEN_REASON_MIN = 10;

interface ReopenProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Use a mutateAsync call so a failure stays visible inside the dialog. */
  onConfirm: (reason: string) => Promise<unknown>;
}

/** Sends a finalized run back to draft. Needs a written reason, which goes into the audit log. */
export function ReopenDraftDialog({
  open,
  onOpenChange,
  onConfirm,
}: ReopenProps) {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (!open) setReason("");
  }, [open]);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Reopen this run as a draft?"
      description="The run goes back to draft so you can fix it. Recalculate wages, then finalize again. You can't reopen a run after it is published."
      confirmLabel="Reopen draft"
      onConfirm={async () => {
        const trimmed = reason.trim();
        if (trimmed.length < REOPEN_REASON_MIN) {
          throw new Error(
            `Explain why this run is being reopened (at least ${REOPEN_REASON_MIN} characters).`,
          );
        }
        await onConfirm(trimmed);
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="reopen-reason">Why are you reopening it?</Label>
        <Textarea
          id="reopen-reason"
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
          placeholder="For example: one employee's loss of pay days were wrong."
        />
        <p className="text-xs text-muted-foreground">
          At least {REOPEN_REASON_MIN} characters. This is saved in the audit
          log.
        </p>
      </div>
    </ConfirmDialog>
  );
}
