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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link } from "@tanstack/react-router";

import type { ClearanceStatus, FnfClearance } from "@/lib/fnf";

import type { OffboardingState } from "./types";

export function ClearanceDialog({ o }: { o: OffboardingState }) {
  const {
    clearanceModalOpen,
    setClearanceModalOpen,
    selectedEmployeeName,
    activeCalculation,
    clearanceLoading,
    updateClearanceMutation,
  } = o;
  return (
    <>
      <Dialog open={clearanceModalOpen} onOpenChange={setClearanceModalOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Departmental Clearance Checklist</DialogTitle>
            <DialogDescription>
              Clear checkpoints for {selectedEmployeeName}. Recorded recovery
              fees roll into F&F deductions.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto space-y-3 pr-1">
            {activeCalculation?.clearances &&
            activeCalculation.clearances.length > 0 ? (
              activeCalculation.clearances.map((c: FnfClearance) => (
                <div
                  key={c.id}
                  className="rounded-md border p-3 text-xs space-y-2 bg-muted/20"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-foreground">
                        {c.checkpoint_name}
                      </span>
                      <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground uppercase">
                        {c.department}
                      </span>
                    </div>
                    <Select
                      disabled={!!c.asset_assignment_id}
                      value={c.status}
                      onValueChange={(val: ClearanceStatus) =>
                        updateClearanceMutation.mutate({
                          clearance_id: c.id,
                          settlement_id: c.settlement_id,
                          status: val,
                          recovery_amount: c.recovery_amount,
                        })
                      }
                    >
                      <SelectTrigger className="h-7 w-28 text-xs">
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
                        : `Recovered amount deducted: ₹${c.recovery_amount}. `}
                      <Link to="/assets" className="underline">
                        Open the asset register
                      </Link>
                    </p>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">
                        Recovery Amount (₹):
                      </span>
                      <Input
                        type="number"
                        defaultValue={c.recovery_amount}
                        className="h-7 w-32 text-xs"
                        onBlur={(e) =>
                          updateClearanceMutation.mutate({
                            clearance_id: c.id,
                            settlement_id: c.settlement_id,
                            status: c.status,
                            recovery_amount: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              ))
            ) : clearanceLoading ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                Loading clearance checkpoints...
              </div>
            ) : (
              <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                No clearance checkpoints registered for this employee.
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
