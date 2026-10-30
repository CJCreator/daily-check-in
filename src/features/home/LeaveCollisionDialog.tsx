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
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="size-4" /> Cancel Approved Leave for
            Today?
          </DialogTitle>
          <DialogDescription>
            You currently have an approved leave request scheduled for today.
            Starting your workday will cancel this approved leave and mark you
            as present. Are you sure you want to proceed?
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Keep Leave (Cancel)
          </Button>
          <Button variant="destructive" size="sm" onClick={onConfirm}>
            Cancel Leave &amp; Start Day
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
