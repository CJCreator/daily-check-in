import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import {
  cancelPaymentBatchFn,
  listPaymentBatchesFn,
  type PaymentBatchView,
} from "@/lib/exportPayrollXlsx.functions";
import {
  formatInr,
  formatIstDateTime,
  paymentBatchesQueryKey,
} from "../helpers";

const REASON_MIN = 5;
const REASON_MAX = 500;

interface Props {
  runId: string;
}

/**
 * Shows the Payment Batches (bank sheet downloads) for a payroll run, and lets HR
 * cancel the active one with a reason so the run can be downloaded again.
 */
export function PaymentBatchPanel({ runId }: Props) {
  const queryClient = useQueryClient();
  const listBatches = useServerFn(listPaymentBatchesFn);
  const cancelBatch = useServerFn(cancelPaymentBatchFn);
  const [cancelling, setCancelling] = useState<PaymentBatchView | null>(null);
  const [reason, setReason] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: paymentBatchesQueryKey(runId),
    queryFn: () => listBatches({ data: { runId } }),
  });

  const cancel = useMutation({
    mutationFn: (input: { batchId: string; reason: string }) =>
      cancelBatch({ data: input }),
    onSuccess: () => {
      toast.success(
        "Payment batch cancelled. You can download the bank sheet again.",
      );
      setCancelling(null);
      setReason("");
      void queryClient.invalidateQueries({
        queryKey: paymentBatchesQueryKey(runId),
      });
    },
    onError: (err: unknown) => {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : "Could not cancel the payment batch. Try again.",
      );
    },
  });

  if (isLoading) return null;
  if (error) {
    return (
      <p className="mb-4 text-xs text-muted-foreground">
        Could not load the payment batches for this run.
      </p>
    );
  }
  if (!data) return null;
  if (!data.available) {
    return (
      <p className="mb-4 rounded border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
        Bank sheet downloads are switched off until the database update for
        payment batches (migration 0121) is applied.
      </p>
    );
  }
  if (data.batches.length === 0) return null;

  const active = data.batches.find((b) => b.status === "active");
  const trimmed = reason.trim();
  const reasonOk = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX;

  return (
    <section
      aria-label="Payment batches"
      className="mb-4 rounded border border-border p-3 text-sm"
    >
      <h3 className="mb-2 font-medium text-foreground">Payment batches</h3>
      {active ? (
        <p className="mb-2 text-xs text-muted-foreground">
          This run's bank sheet has been downloaded. To download it again,
          cancel the active batch and give a reason.
        </p>
      ) : (
        <p className="mb-2 text-xs text-muted-foreground">
          No active batch. Downloading the bank sheet will start a new one.
        </p>
      )}
      <ul className="space-y-2">
        {data.batches.map((b) => (
          <li
            key={b.id}
            className="flex flex-wrap items-start justify-between gap-2 rounded bg-muted/40 p-2"
          >
            <div className="text-xs">
              <p className="font-medium text-foreground">
                {b.status === "active" ? "Active" : "Cancelled"}:{" "}
                {b.employeeCount}{" "}
                {b.employeeCount === 1 ? "employee" : "employees"},{" "}
                {formatInr(b.totalAmount)}
              </p>
              <p className="text-muted-foreground">
                Downloaded by {b.createdByName ?? "an HR user"} on{" "}
                {formatIstDateTime(b.createdAt)}
              </p>
              {b.status === "cancelled" && (
                <p className="text-muted-foreground">
                  Cancelled by {b.cancelledByName ?? "an HR user"} on{" "}
                  {formatIstDateTime(b.cancelledAt)}. Reason: {b.cancelReason}
                </p>
              )}
            </div>
            {b.status === "active" && (
              <Button
                variant="outline"
                size="sm"
                className="text-destructive-text hover:bg-destructive/10"
                onClick={() => {
                  setReason("");
                  setCancelling(b);
                }}
              >
                Cancel batch
              </Button>
            )}
          </li>
        ))}
      </ul>

      <Dialog
        open={!!cancelling}
        onOpenChange={(open) => {
          if (!open) setCancelling(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel payment batch</DialogTitle>
            <DialogDescription>
              Only cancel this batch if the bank sheet was not used to pay
              anyone, or the bank rejected it. Once cancelled, the bank sheet
              can be downloaded again, so check with the bank first to avoid
              paying anyone twice.
            </DialogDescription>
          </DialogHeader>
          {cancelling && (
            <p className="rounded bg-muted/40 p-2 text-xs">
              {cancelling.employeeCount}{" "}
              {cancelling.employeeCount === 1 ? "employee" : "employees"},{" "}
              {formatInr(cancelling.totalAmount)}, downloaded on{" "}
              {formatIstDateTime(cancelling.createdAt)}
            </p>
          )}
          <div className="space-y-1">
            <Label htmlFor="payment-batch-cancel-reason">Reason</Label>
            <Textarea
              id="payment-batch-cancel-reason"
              value={reason}
              maxLength={REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: the bank rejected the file"
            />
            <p className="text-xs text-muted-foreground">
              At least {REASON_MIN} characters.
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCancelling(null)}
            >
              Keep batch
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={!reasonOk || cancel.isPending || !cancelling}
              onClick={() =>
                cancelling &&
                cancel.mutate({ batchId: cancelling.id, reason: trimmed })
              }
            >
              Cancel batch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
