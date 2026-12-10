import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

import { toastError } from "@/lib/friendly-error";
import {
  ONE_TIME_KIND_LABELS,
  ONE_TIME_LINE_KINDS,
  ONE_TIME_REASON_MAX,
  ONE_TIME_REASON_MIN,
  type OneTimeLineKind,
  type PayrollRun,
  type Payslip,
} from "@/lib/payroll";
import { formatInr, formatIstDateTime, oneTimeLinesQueryKey } from "../helpers";
import {
  addOneTimeLineFn,
  listRunOneTimeLinesFn,
  removeOneTimeLineFn,
} from "../one-time-earnings.functions";

interface Props {
  selected: PayrollRun;
  payslips: Payslip[];
  /** Recalculates the draft run so net pay picks up an added or removed line. */
  onRecalculate: () => void;
}

type Direction = "credit" | "deduction";

/**
 * One-Time Earnings (bonus, arrears, incentive, adjustment) for a payroll run.
 * Draft run: HR adds and removes lines; the run is recalculated after each change.
 * Published run: HR raises a Payroll Adjustment, which is paid in the next draft run.
 * Finalized run: read only.
 */
export function OneTimeEarningsPanel({
  selected,
  payslips,
  onRecalculate,
}: Props) {
  const queryClient = useQueryClient();
  const listLines = useServerFn(listRunOneTimeLinesFn);
  const addLine = useServerFn(addOneTimeLineFn);
  const removeLine = useServerFn(removeOneTimeLineFn);
  const isDraft = selected.status === "draft";
  const isPublished = selected.status === "published";

  const [open, setOpen] = useState(false);
  const [employeeId, setEmployeeId] = useState("");
  const [kind, setKind] = useState<OneTimeLineKind>("bonus");
  const [direction, setDirection] = useState<Direction>("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  const queryKey = oneTimeLinesQueryKey(selected.id);
  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => listLines({ data: { runId: selected.id } }),
  });

  const nameOf = useMemo(() => {
    const map = new Map(payslips.map((p) => [p.employee_id, p.employee_name]));
    return (id: string) => map.get(id) ?? "Employee no longer in this run";
  }, [payslips]);

  const afterChange = () => {
    void queryClient.invalidateQueries({ queryKey });
    if (isDraft) onRecalculate();
  };

  const add = useMutation({
    mutationFn: () =>
      addLine({
        data: {
          runId: selected.id,
          employeeId,
          kind: isPublished ? "adjustment" : kind,
          direction,
          amount: Number(amount),
          reason: reason.trim(),
        },
      }),
    onSuccess: () => {
      toast.success(
        isPublished
          ? "Payroll Adjustment raised. It will be paid in the next payroll run calculated for this employee."
          : "Line added. Recalculating the run.",
      );
      setOpen(false);
      setAmount("");
      setReason("");
      afterChange();
    },
    onError: (err: unknown) =>
      toastError(err, "Could not add the line. Try again."),
  });

  const remove = useMutation({
    mutationFn: (lineId: string) => removeLine({ data: { lineId } }),
    onSuccess: () => {
      toast.success(
        isDraft ? "Line removed. Recalculating the run." : "Removed.",
      );
      afterChange();
    },
  });
  const [removing, setRemoving] = useState<{
    id: string;
    label: string;
    adjustment: boolean;
  } | null>(null);

  if (isLoading) return null;
  if (error) {
    return (
      <p className="mb-4 text-xs text-muted-foreground">
        Could not load the one-time earnings for this run.
      </p>
    );
  }
  if (!data) return null;
  if (!data.available) {
    return isDraft || isPublished ? (
      <p className="mb-4 rounded border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
        One-time earnings and payroll adjustments aren't switched on yet.
        Contact support.
      </p>
    ) : null;
  }

  const lines = data.lines;
  const pending = data.pendingFromThisRun;
  const canAdd = (isDraft || isPublished) && payslips.length > 0;
  if (!canAdd && lines.length === 0 && pending.length === 0) return null;

  const trimmed = reason.trim();
  const amountNumber = Number(amount);
  const formOk =
    !!employeeId &&
    Number.isFinite(amountNumber) &&
    amountNumber > 0 &&
    trimmed.length >= ONE_TIME_REASON_MIN &&
    trimmed.length <= ONE_TIME_REASON_MAX;

  return (
    <section
      aria-label="One-time earnings"
      className="mb-4 rounded border border-border p-3 text-sm"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-foreground">
          One-time earnings and recoveries
        </h3>
        {canAdd && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEmployeeId("");
              setKind("bonus");
              setDirection("credit");
              setAmount("");
              setReason("");
              setOpen(true);
            }}
          >
            <Plus className="mr-1.5 size-4" />
            {isPublished ? "Raise payroll adjustment" : "Add line"}
          </Button>
        )}
      </div>
      <p className="mb-2 text-xs text-muted-foreground">
        {isDraft
          ? "Bonus, arrears, incentive or adjustment lines paid in this run. Earnings are taxable (TDS) but not PF, ESI or PT wages. Recoveries come out of net pay."
          : isPublished
            ? "This run is published and cannot change. A payroll adjustment is paid or recovered in the next draft run calculated for the employee."
            : "This run is finalized. Its lines can no longer change."}
      </p>

      {lines.length > 0 ? (
        <ul className="space-y-2">
          {lines.map((line) => (
            <li
              key={line.id}
              className="flex flex-wrap items-start justify-between gap-2 rounded bg-muted/40 p-2"
            >
              <div className="text-xs">
                <p className="font-medium text-foreground">
                  {nameOf(line.employee_id)}: {line.kindLabel}{" "}
                  {line.direction === "credit" ? "paid" : "recovered"}{" "}
                  {formatInr(line.amount)}
                </p>
                <p className="text-muted-foreground">
                  {line.reason}
                  {line.source_run_id
                    ? " (payroll adjustment from an earlier run)"
                    : ""}
                </p>
                <p className="text-muted-foreground">
                  Added on {formatIstDateTime(line.created_at)}
                </p>
              </div>
              {isDraft && (
                <Button
                  variant="outline"
                  size="icon-sm"
                  className="text-destructive-text hover:bg-destructive/10"
                  disabled={remove.isPending}
                  onClick={() =>
                    setRemoving({
                      id: line.id,
                      label: `${line.kindLabel} for ${nameOf(line.employee_id)}`,
                      adjustment: false,
                    })
                  }
                  aria-label={`Remove ${line.kindLabel} for ${nameOf(line.employee_id)}`}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        isDraft && (
          <p className="text-xs text-muted-foreground">No lines in this run.</p>
        )
      )}

      {pending.length > 0 && (
        <div className="mt-3">
          <h4 className="mb-1 text-xs font-medium text-foreground">
            Payroll adjustments waiting for the next run
          </h4>
          <ul className="space-y-2">
            {pending.map((line) => (
              <li
                key={line.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded bg-muted/40 p-2"
              >
                <div className="text-xs">
                  <p className="font-medium text-foreground">
                    {nameOf(line.employee_id)}:{" "}
                    {line.direction === "credit" ? "to pay" : "to recover"}{" "}
                    {formatInr(line.amount)}
                  </p>
                  <p className="text-muted-foreground">{line.reason}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive-text hover:bg-destructive/10"
                  disabled={remove.isPending}
                  onClick={() =>
                    setRemoving({
                      id: line.id,
                      label: `payroll adjustment for ${nameOf(line.employee_id)}`,
                      adjustment: true,
                    })
                  }
                >
                  Cancel adjustment
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
        title={
          removing?.adjustment
            ? `Cancel the ${removing.label}?`
            : `Remove ${removing?.label ?? "this line"}?`
        }
        description={
          removing?.adjustment
            ? "It will no longer be paid or recovered in the next run."
            : isDraft
              ? "The run is recalculated after the line is removed."
              : undefined
        }
        tone="destructive"
        confirmLabel={
          removing?.adjustment ? "Cancel adjustment" : "Remove line"
        }
        cancelLabel="Keep it"
        onConfirm={async () => {
          if (removing) await remove.mutateAsync(removing.id);
        }}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isPublished ? "Raise payroll adjustment" : "Add one-time line"}
            </DialogTitle>
            <DialogDescription>
              {isPublished
                ? "Corrects this published run. It is paid or recovered in the next draft run calculated for the employee."
                : "Paid or recovered in this run. The run is recalculated after you save."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="one-time-employee">Employee</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger id="one-time-employee">
                  <SelectValue placeholder="Choose an employee" />
                </SelectTrigger>
                <SelectContent>
                  {payslips.map((p) => (
                    <SelectItem key={p.employee_id} value={p.employee_id}>
                      {p.employee_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!isPublished && (
              <div className="space-y-1">
                <Label htmlFor="one-time-kind">Type</Label>
                <Select
                  value={kind}
                  onValueChange={(v) => setKind(v as OneTimeLineKind)}
                >
                  <SelectTrigger id="one-time-kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ONE_TIME_LINE_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {ONE_TIME_KIND_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="one-time-direction">Pay or recover</Label>
              <Select
                value={direction}
                onValueChange={(v) => setDirection(v as Direction)}
              >
                <SelectTrigger id="one-time-direction">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="credit">
                    Pay to the employee (taxable)
                  </SelectItem>
                  <SelectItem value="deduction">
                    Recover from net pay
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="one-time-amount">Amount (₹)</Label>
              <Input
                id="one-time-amount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="one-time-reason">Reason</Label>
              <Textarea
                id="one-time-reason"
                value={reason}
                maxLength={ONE_TIME_REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
                placeholder="For example: Diwali bonus 2026"
              />
              <p className="text-xs text-muted-foreground">
                At least {ONE_TIME_REASON_MIN} characters. Shown on the payslip.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!formOk || add.isPending}
              onClick={() => add.mutate()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
