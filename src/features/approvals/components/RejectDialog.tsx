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
  REJECTION_PRESET_REASONS,
  buildRejectionReason,
  type RejectDialogTarget,
  type Setter,
} from "../helpers";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface RejectDialogProps {
  rejectDialogTarget: RejectDialogTarget | null;
  setRejectDialogTarget: Setter<RejectDialogTarget | null>;
  selectedPresetReason: string;
  setSelectedPresetReason: Setter<string>;
  singleRejectReason: string;
  setSingleRejectReason: Setter<string>;
  visibleWaitingCount: number;
  setFocusedIndex: Setter<number>;
  act: ApprovalsActions["act"];
  actOverride: ApprovalsActions["actOverride"];
  cancelAct: ApprovalsActions["cancelAct"];
}

/** Reasoned rejection dialog shared by regular, skip-level and cancellation rejections. */
export function RejectDialog({
  rejectDialogTarget,
  setRejectDialogTarget,
  selectedPresetReason,
  setSelectedPresetReason,
  singleRejectReason,
  setSingleRejectReason,
  visibleWaitingCount,
  setFocusedIndex,
  act,
  actOverride,
  cancelAct,
}: RejectDialogProps) {
  return (
    <Dialog
      open={Boolean(rejectDialogTarget)}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          setRejectDialogTarget(null);
          setSingleRejectReason("");
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive-text">
            {rejectDialogTarget?.isCancellation
              ? "Reject Cancellation Request"
              : "Reject Leave Request"}
          </DialogTitle>
          <DialogDescription>
            Select a reason for rejecting the request for{" "}
            <span className="font-semibold text-foreground">
              {rejectDialogTarget?.employeeName}
            </span>{" "}
            on{" "}
            <span className="font-semibold text-foreground">
              {rejectDialogTarget?.date}
            </span>
            . A preset reason is required.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">
              Preset Reason (required)
            </Label>
            <div className="space-y-1 rounded border p-2 bg-muted/20">
              {REJECTION_PRESET_REASONS.map((reason) => (
                <label
                  key={reason}
                  className="flex items-center gap-2 cursor-pointer py-1 px-1.5 rounded hover:bg-accent text-xs"
                >
                  <input
                    type="radio"
                    name="preset-rejection-reason"
                    value={reason}
                    checked={selectedPresetReason === reason}
                    onChange={() => setSelectedPresetReason(reason)}
                    className="accent-primary"
                  />
                  <span className="text-foreground">{reason}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="single-reject-reason" className="text-xs">
              {selectedPresetReason === "Other"
                ? "Specific Reason (required)"
                : "Additional Note (optional)"}
            </Label>
            <Input
              id="single-reject-reason"
              value={singleRejectReason}
              maxLength={250}
              onChange={(e) => setSingleRejectReason(e.target.value)}
              placeholder={
                selectedPresetReason === "Other"
                  ? "Enter specific reason..."
                  : "Add any optional details or context..."
              }
              className="h-8 text-xs"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setRejectDialogTarget(null);
              setSingleRejectReason("");
            }}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={
              (selectedPresetReason === "Other" &&
                !singleRejectReason.trim()) ||
              act.isPending ||
              actOverride.isPending ||
              cancelAct.isPending
            }
            onClick={() => {
              if (!rejectDialogTarget) return;
              const finalReason = buildRejectionReason(
                selectedPresetReason,
                singleRejectReason,
              );

              if (rejectDialogTarget.isCancellation) {
                cancelAct.mutate({
                  requestId: rejectDialogTarget.requestId,
                  action: "reject",
                  comment: finalReason,
                });
              } else if (rejectDialogTarget.isOverride) {
                actOverride.mutate({
                  requestId: rejectDialogTarget.requestId,
                  action: "reject",
                  comment: finalReason,
                });
              } else {
                act.mutate({
                  requestId: rejectDialogTarget.requestId,
                  action: "reject",
                  comment: finalReason,
                });
              }

              // Auto-advance focus to next item
              setFocusedIndex((prev) =>
                Math.min(prev, Math.max(0, visibleWaitingCount - 2)),
              );

              setRejectDialogTarget(null);
              setSingleRejectReason("");
            }}
          >
            Confirm Rejection
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
