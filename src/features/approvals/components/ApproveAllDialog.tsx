import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import type { Setter, WaitingItem } from "../helpers";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface ApproveAllDialogProps {
  approveAllDialogOpen: boolean;
  setApproveAllDialogOpen: Setter<boolean>;
  visibleWaiting: WaitingItem[];
  totalConflictsCount: number;
  totalNotesCount: number;
  batchAct: ApprovalsActions["batchAct"];
}

/** Guarded Approve All confirmation dialog. */
export function ApproveAllDialog({
  approveAllDialogOpen,
  setApproveAllDialogOpen,
  visibleWaiting,
  totalConflictsCount,
  totalNotesCount,
  batchAct,
}: ApproveAllDialogProps) {
  return (
    <Dialog open={approveAllDialogOpen} onOpenChange={setApproveAllDialogOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Approve {visibleWaiting.length} Requests?</DialogTitle>
          <DialogDescription>
            Review the summary below before approving all pending requests in
            your queue.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="rounded-md border bg-muted/40 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-foreground">Total Requests:</span>
              <strong className="font-semibold tabular-nums text-foreground">
                {visibleWaiting.length}
              </strong>
            </div>

            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <AlertTriangle className="size-3 text-destructive" />
                Coverage Conflicts:
              </span>
              <span
                className={cn(
                  "tabular-nums font-semibold",
                  totalConflictsCount > 0
                    ? "text-destructive-text"
                    : "text-muted-foreground",
                )}
              >
                {totalConflictsCount}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">
                Requests with Attached Notes:
              </span>
              <span
                className={cn(
                  "tabular-nums font-semibold",
                  totalNotesCount > 0
                    ? "text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {totalNotesCount}
              </span>
            </div>
          </div>

          {totalConflictsCount > 0 && (
            <div className="rounded border border-destructive/30 bg-destructive/5 p-2.5 text-[11px] text-destructive-text">
              <strong>Attention:</strong> {totalConflictsCount} request
              {totalConflictsCount === 1 ? "" : "s"} have team coverage
              conflicts. Approving all will proceed with these overlapping
              leaves.
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setApproveAllDialogOpen(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={batchAct.isPending}
            className="bg-emerald-700 hover:bg-emerald-800 text-white"
            onClick={() => {
              batchAct.mutate({
                requestIds: visibleWaiting.map((w) => w.request.id),
                action: "approve",
                comment: "Bulk approved",
              });
              setApproveAllDialogOpen(false);
            }}
          >
            Confirm &amp; Approve All
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
