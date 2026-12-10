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

export function LeaveCollisionDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive-text">
            <AlertTriangle className="size-4" aria-hidden="true" /> Cancel your
            approved leave for today?
          </DialogTitle>
          <DialogDescription>
            You have approved leave for today. If you check in, that leave is
            cancelled and you are marked present. Do you want to go ahead?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Keep my leave
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            Cancel leave and check in
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
