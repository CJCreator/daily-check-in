import { useState } from "react";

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
  PURGE_CONFIRMATION_WORD,
  totalCount,
  type RetentionPolicy,
  type RetentionRun,
} from "@/lib/retention";

export function PurgeDialog({
  open,
  onOpenChange,
  dryRun,
  policies,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dryRun: RetentionRun | null;
  policies: RetentionPolicy[];
  pending: boolean;
  onConfirm: () => void;
}) {
  const [text, setText] = useState("");
  const labels = new Map(policies.map((p) => [p.record_type, p.label]));
  const counts = dryRun?.counts ?? {};

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setText("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive-text">
            Confirm retention purge
          </DialogTitle>
          <DialogDescription>
            This removes the records below from everyday use. Types set to
            archive are copied to a separate archive first; types set to purge
            are deleted for good and can't be recovered. Each run is written to
            the audit log.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-1 rounded border bg-muted/40 p-3 text-xs">
          {Object.entries(counts).map(([type, n]) => (
            <li key={type} className="flex justify-between">
              <span>{labels.get(type) ?? type}</span>
              <span className="font-semibold">{n}</span>
            </li>
          ))}
          <li className="flex justify-between border-t pt-1 font-semibold">
            <span>Total</span>
            <span>{totalCount(counts)}</span>
          </li>
        </ul>
        <div className="space-y-1">
          <Label htmlFor="confirm-purge" className="text-xs">
            Type{" "}
            <strong className="text-foreground">
              {PURGE_CONFIRMATION_WORD}
            </strong>{" "}
            to confirm:
          </Label>
          <Input
            id="confirm-purge"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={PURGE_CONFIRMATION_WORD}
            className="font-mono text-xs"
          />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={pending || text !== PURGE_CONFIRMATION_WORD}
            onClick={() => {
              onConfirm();
              setText("");
            }}
          >
            Run purge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
