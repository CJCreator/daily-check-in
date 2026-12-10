import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link } from "@tanstack/react-router";

import type { ClearanceStatus, FnfClearance } from "@/lib/fnf";

import {
  formatMoney,
  recoveryAmountChanged,
  recoveryAmountError,
} from "./format";
import type { OffboardingState } from "./types";

function ClearanceRow({ c, o }: { c: FnfClearance; o: OffboardingState }) {
  const { updateClearanceMutation } = o;
  const stored = Number(c.recovery_amount ?? 0);
  const [draft, setDraft] = useState(String(stored));
  // When the stored amount changes (after a save or a reload), show it.
  const [prevStored, setPrevStored] = useState(stored);
  if (stored !== prevStored) {
    setPrevStored(stored);
    setDraft(String(stored));
  }

  const id = useId();
  const amountId = `${id}-amount`;
  const errorId = `${id}-amount-error`;
  const error = recoveryAmountError(draft);
  const changed = recoveryAmountChanged(draft, stored);
  const saving =
    updateClearanceMutation.isPending &&
    updateClearanceMutation.variables?.clearance_id === c.id;

  const save = () => {
    if (!changed || saving) return;
    updateClearanceMutation.mutate({
      clearance_id: c.id,
      settlement_id: c.settlement_id,
      status: c.status,
      recovery_amount: Number(draft.trim()),
    });
  };

  return (
    <div className="rounded-md border p-3 text-xs space-y-2 bg-muted/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-semibold text-foreground">
            {c.checkpoint_name}
          </span>
          <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
            {c.department}
          </span>
        </div>
        <Select
          disabled={!!c.asset_assignment_id || saving}
          value={c.status}
          onValueChange={(val: ClearanceStatus) => {
            if (val === c.status) return;
            updateClearanceMutation.mutate({
              clearance_id: c.id,
              settlement_id: c.settlement_id,
              status: val,
              recovery_amount: stored,
            });
          }}
        >
          <SelectTrigger
            className="w-32 text-xs"
            aria-label={`Status for ${c.checkpoint_name}`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="cleared">Cleared</SelectItem>
            <SelectItem value="waived">Waived</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {c.asset_assignment_id ? (
        <p className="text-muted-foreground">
          {c.status === "pending"
            ? "Not cleared until the asset is returned or recorded as recovered with an amount. "
            : `Recovered amount deducted: ${formatMoney(c.recovery_amount)}. `}
          <Link to="/assets" className="underline">
            Open the asset register
          </Link>
        </p>
      ) : (
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={amountId} className="text-muted-foreground">
              Recovery amount (₹)
            </label>
            <Input
              id={amountId}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className="w-32 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!changed}
              loading={saving}
            >
              Save amount
            </Button>
          </div>
          <FieldError id={errorId}>{error}</FieldError>
        </form>
      )}
    </div>
  );
}

export function ClearanceDialog({ o }: { o: OffboardingState }) {
  const {
    clearanceModalOpen,
    setClearanceModalOpen,
    selectedEmployeeName,
    selectedSettlementId,
    activeCalculation,
    clearanceLoading,
  } = o;
  // Only this employee's checkpoints, never a previous one's while this one loads.
  const calc =
    activeCalculation?.settlement_id === selectedSettlementId
      ? activeCalculation
      : null;
  const clearances: FnfClearance[] = calc?.clearances ?? [];
  return (
    <>
      <Dialog open={clearanceModalOpen} onOpenChange={setClearanceModalOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Departmental clearance checklist</DialogTitle>
            <DialogDescription>
              Checkpoints for {selectedEmployeeName}. Recovery amounts are
              deducted from the full and final settlement.
            </DialogDescription>
          </DialogHeader>
          {calc?.prepared_by_user_id && (
            <p
              data-testid="clearance-prepared-note"
              className="rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning-text"
            >
              This settlement is already prepared. Changing a status or amount
              here means it must be prepared again before anyone can confirm it.
            </p>
          )}
          <div className="max-h-[60vh] overflow-y-auto space-y-3 pr-1">
            {clearances.length > 0 ? (
              clearances.map((c) => <ClearanceRow key={c.id} c={c} o={o} />)
            ) : clearanceLoading ? (
              <div
                role="status"
                className="p-6 text-center text-xs text-muted-foreground"
              >
                Loading clearance checkpoints…
              </div>
            ) : !calc ? (
              <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                The checkpoints could not be loaded. Close this and open the
                checklist again.
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                No clearance checkpoints for this employee.
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setClearanceModalOpen(false)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
