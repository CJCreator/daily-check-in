import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Lock, ShieldCheck } from "lucide-react";

import { formatIstDay, formatMoney } from "./format";
import type { OffboardingState } from "./types";

/**
 * EMP-04: the last check before the two settlement steps. The first step (prepare) only records
 * who prepared it; nothing is locked and any change sends it back to draft. The second step
 * (confirm, by a different HR or Admin user) locks it for good and ends the person's access.
 * The copy and the button follow the step, and the alumni window is the one set in F&F settings.
 */
export function ImpactDialog({ o }: { o: OffboardingState }) {
  const {
    impactModalOpen,
    setImpactModalOpen,
    activeCalculation,
    selectedEmployeeName,
    confirmCheckbox,
    setConfirmCheckbox,
    finalizeMutation,
    alumniPortalDays,
  } = o;
  // Mirrors finalizeAndSettleFnfCore: no preparer yet means this click prepares, otherwise it locks.
  const isConfirm = Boolean(activeCalculation?.prepared_by_user_id);
  const name: string =
    activeCalculation?.employee_name || selectedEmployeeName || "This person";
  const alumniWindow =
    alumniPortalDays != null
      ? `for ${alumniPortalDays} ${alumniPortalDays === 1 ? "day" : "days"}`
      : "for the period set in F&F settings";
  const accessText = `sign-in and company access end, and ${name} becomes a former employee with read-only access to their payslips and letters ${alumniWindow}.`;

  return (
    <>
      <Dialog open={impactModalOpen} onOpenChange={setImpactModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              {isConfirm ? (
                <Lock
                  className="size-5 text-destructive-text"
                  aria-hidden="true"
                />
              ) : (
                <ShieldCheck
                  className="size-5 text-info-text"
                  aria-hidden="true"
                />
              )}
              {isConfirm
                ? `Confirm and lock ${name}'s settlement`
                : `Prepare ${name}'s settlement for review`}
            </DialogTitle>
            <DialogDescription>
              {isConfirm
                ? "Check the figures below before you lock this settlement."
                : "Check the figures below. Nothing is locked yet: a different HR or Admin user must confirm it, and any change before then sends it back to draft."}
            </DialogDescription>
          </DialogHeader>

          {activeCalculation && (
            <div className="space-y-4 py-1 text-xs">
              {/* Employee and date summary */}
              <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/30 p-3">
                <div>
                  <span className="text-muted-foreground block text-xs">
                    Employee
                  </span>
                  <span className="font-semibold text-foreground text-sm">
                    {activeCalculation.employee_name}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-xs">
                    Last working day
                  </span>
                  <span className="font-semibold text-foreground">
                    {activeCalculation.last_working_day
                      ? formatIstDay(activeCalculation.last_working_day)
                      : "—"}
                  </span>
                </div>
              </div>

              {/* Impact breakdown */}
              <div className="space-y-2">
                <div className="rounded-md border p-2.5 space-y-1">
                  <div className="font-semibold text-foreground flex items-center justify-between">
                    <span>Leave encashment</span>
                    <span className="text-success-text font-medium tabular-nums">
                      {formatMoney(activeCalculation.leave_encashment_amount)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {activeCalculation.total_leave_balance} unused leave days
                    that can be paid out.
                  </p>
                </div>

                <div className="rounded-md border p-2.5 space-y-1">
                  <div className="font-semibold text-foreground flex items-center justify-between">
                    <span>Clearances and recoveries</span>
                    <span
                      className={
                        activeCalculation.total_recoveries > 0
                          ? "text-destructive-text font-medium tabular-nums"
                          : "text-muted-foreground tabular-nums"
                      }
                    >
                      -{formatMoney(activeCalculation.total_recoveries)}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Includes{" "}
                    {formatMoney(activeCalculation.notice_recovery_amount)}{" "}
                    Notice Buyout and{" "}
                    {formatMoney(activeCalculation.asset_recovery_amount)} from
                    clearance recoveries.
                  </p>
                </div>

                <div className="rounded-md border border-warning/30 bg-warning/10 p-2.5 space-y-1">
                  <div className="font-semibold text-warning-text">
                    Access and account
                  </div>
                  <p className="text-xs text-warning-text">
                    {isConfirm
                      ? `As soon as you confirm, ${accessText}`
                      : `Nothing changes yet. When a second person confirms, ${accessText}`}
                  </p>
                </div>
              </div>

              {/* Net payout or recovery */}
              <div className="rounded-md border p-3 bg-muted/40">
                {activeCalculation.recovery_demand_amount > 0 ? (
                  <div className="flex justify-between items-center text-sm font-bold text-destructive-text">
                    <span>Amount the employee owes the company</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.recovery_demand_amount)}
                    </span>
                  </div>
                ) : (
                  <div className="flex justify-between items-center text-sm font-bold text-success-text">
                    <span>Net payout</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.net_settlement)}
                    </span>
                  </div>
                )}
              </div>

              {/* Confirmation gate, worded for the step */}
              {isConfirm ? (
                <div
                  data-testid="impact-confirm-warning"
                  className="rounded-md border border-destructive/30 bg-destructive/10 p-3 space-y-2"
                >
                  <p className="text-xs font-medium text-destructive-text leading-relaxed">
                    <strong>This can't be undone.</strong> Confirming locks this
                    settlement for good. The F&amp;F statement, relieving letter
                    and no dues certificate become final.
                  </p>
                  <label className="flex items-start gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 rounded border-border"
                      checked={confirmCheckbox}
                      onChange={(e) => setConfirmCheckbox(e.target.checked)}
                    />
                    <span className="text-xs font-semibold text-foreground">
                      I have checked the clearances and figures, and I
                      understand this can't be undone.
                    </span>
                  </label>
                </div>
              ) : (
                <div
                  data-testid="impact-prepare-note"
                  className="rounded-md border border-info/30 bg-info/10 p-3 space-y-2"
                >
                  <p className="text-xs text-info-text leading-relaxed">
                    Preparing records you as the preparer. The settlement stays
                    a draft and can still be changed until a different HR or
                    Admin user confirms it.
                  </p>
                  <label className="flex items-start gap-2 pt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 rounded border-border"
                      checked={confirmCheckbox}
                      onChange={(e) => setConfirmCheckbox(e.target.checked)}
                    />
                    <span className="text-xs font-semibold text-foreground">
                      I have checked the clearances and figures.
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImpactModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant={isConfirm ? "destructive" : "default"}
              onClick={() => finalizeMutation.mutate()}
              disabled={!confirmCheckbox || !activeCalculation}
              loading={finalizeMutation.isPending}
            >
              {isConfirm ? "Confirm and lock" : "Prepare for review"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
