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

import type { Setter, WaitingItem } from "../helpers";
import type { ApprovalsActions } from "../hooks/useApprovalsActions";

interface BatchApproveDialogProps {
  batchModalOpen: boolean;
  setBatchModalOpen: Setter<boolean>;
  selectedIds: Set<string>;
  selectedList: WaitingItem[];
  nameById: Map<string, string>;
  batchApproveComment: string;
  setBatchApproveComment: Setter<string>;
  batchAct: ApprovalsActions["batchAct"];
}

/** Bulk approval dialog for the selected requests. */
export function BatchApproveDialog({
  batchModalOpen,
  setBatchModalOpen,
  selectedIds,
  selectedList,
  nameById,
  batchApproveComment,
  setBatchApproveComment,
  batchAct,
}: BatchApproveDialogProps) {
  return (
    <Dialog open={batchModalOpen} onOpenChange={setBatchModalOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Approve {selectedIds.size} Requests</DialogTitle>
          <DialogDescription>
            Review the batch summary before approving all selected requests.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="max-h-48 overflow-y-auto divide-y border rounded">
            {selectedList.map(({ request }) => (
              <div
                key={request.id}
                className="flex items-center justify-between p-2"
              >
                <span className="font-medium">
                  {nameById.get(request.employee_id)}
                </span>
                <span className="text-muted-foreground">{request.date}</span>
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <Label
              htmlFor="approvals-batch-approve-comment"
              className="text-xs"
            >
              Optional Approval Comment
            </Label>
            <Input
              id="approvals-batch-approve-comment"
              value={batchApproveComment}
              maxLength={250}
              onChange={(e) => setBatchApproveComment(e.target.value)}
              placeholder="E.g., Approved by management"
              className="h-8 text-xs"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setBatchModalOpen(false)}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={batchAct.isPending}
            onClick={() =>
              batchAct.mutate({
                requestIds: Array.from(selectedIds),
                action: "approve",
                comment: batchApproveComment.trim() || null,
              })
            }
          >
            Confirm Batch Approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
