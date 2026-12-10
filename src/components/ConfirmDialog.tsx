import * as React from "react";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { toUserMessage } from "@/lib/user-message";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Name the object, for example "Delete the Night shift?". */
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string | undefined;
  cancelLabel?: string;
  tone?: "default" | "destructive";
  /** Adds a clear "This can't be undone." line. */
  irreversible?: boolean | undefined;
  /** The person must type this exact word before confirm turns on. */
  typedWord?: string;
  /** May be async. The dialog stays open if it throws. */
  onConfirm: () => void | Promise<void>;
  /** Summaries such as before and after tables. */
  children?: React.ReactNode;
}

/** Shared confirmation for risky or permanent actions. Focus starts on the safe button. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "default",
  irreversible = false,
  typedWord,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const [pending, setPending] = React.useState(false);
  const [typed, setTyped] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const inputId = React.useId();
  const errorId = `${inputId}-error`;

  React.useEffect(() => {
    if (!open) {
      setTyped("");
      setError(null);
    }
  }, [open]);

  const typedOk = !typedWord || typed.trim() === typedWord;

  async function handleConfirm() {
    if (pending || !typedOk) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (e) {
      setError(toUserMessage(e, "Something went wrong. Try again."));
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              {description ? <p>{description}</p> : null}
              {irreversible ? (
                <p className="font-medium text-foreground">
                  This can't be undone.
                </p>
              ) : null}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {typedWord ? (
          <div className="space-y-1.5">
            <label htmlFor={inputId} className="text-sm font-medium">
              Type <span className="font-semibold">{typedWord}</span> to confirm
            </label>
            <Input
              id={inputId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              disabled={pending}
            />
          </div>
        ) : null}
        <FieldError id={errorId}>{error}</FieldError>
        <AlertDialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === "destructive" ? "destructive" : "default"}
            disabled={!typedOk}
            loading={pending}
            onClick={() => void handleConfirm()}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default ConfirmDialog;
