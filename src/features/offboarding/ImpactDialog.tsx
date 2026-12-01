import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ShieldCheck } from "lucide-react";

import { formatMoney } from "./format";
import type { OffboardingState } from "./types";

export function ImpactDialog({ o }: { o: OffboardingState }) {
  const {
    impactModalOpen,
    setImpactModalOpen,
    activeCalculation,
    confirmCheckbox,
    setConfirmCheckbox,
    finalizeMutation,
  } = o;
  return (
    <>
      <Dialog open={impactModalOpen} onOpenChange={setImpactModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="size-5 text-emerald-700 dark:text-emerald-400" />
              Finalize &amp; Lock Settlement
            </DialogTitle>
            <DialogDescription>
              Preview departure impact before permanently locking the separation
              ledger.
            </DialogDescription>
          </DialogHeader>

          {activeCalculation && (
            <div className="space-y-4 py-1 text-xs">
              {/* Employee & Date Summary */}
              <div className="grid grid-cols-2 gap-2 rounded-md border bg-muted/30 p-3">
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    Employee
                  </span>
                  <span className="font-semibold text-foreground text-sm">
                    {activeCalculation.employee_name}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[11px]">
                    Last Working Day
                  </span>
                  <span className="font-semibold text-foreground">
                    {activeCalculation.last_working_day}
                  </span>
                </div>
              </div>

              {/* Impact Breakdown Cards */}
              <div className="space-y-2">
                <div className="rounded-md border p-2.5 space-y-1">
                  <div className="font-semibold text-foreground flex items-center justify-between">
                    <span>Leave Balance &amp; Encashment</span>
                    <span className="text-emerald-700 font-medium">
                      {formatMoney(activeCalculation.leave_encashment_amount)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {activeCalculation.total_leave_balance} encashable days
                    calculated against statutory wage basis.
                  </p>
                </div>

                <div className="rounded-md border p-2.5 space-y-1">
                  <div className="font-semibold text-foreground flex items-center justify-between">
                    <span>Clearances &amp; Recoveries</span>
                    <span
                      className={
                        activeCalculation.total_recoveries > 0
                          ? "text-rose-600 font-medium"
                          : "text-muted-foreground"
                      }
                    >
                      -{formatMoney(activeCalculation.total_recoveries)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Includes{" "}
                    {formatMoney(activeCalculation.notice_recovery_amount)}{" "}
                    Notice Buyout and{" "}
                    {formatMoney(activeCalculation.asset_recovery_amount)}{" "}
                    clearance asset deductions.
                  </p>
                </div>

                <div className="rounded-md border p-2.5 space-y-1 bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800">
                  <div className="font-semibold text-amber-900 dark:text-amber-300">
                    Access &amp; Account Termination
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-400">
                    System login, active permissions, and company access will be
                    permanently revoked immediately upon lock. Employee
                    transitions to Alumni Vault (90-day read-only access to
                    payslips and relieving certificates).
                  </p>
                </div>
              </div>

              {/* Net Payout / Recovery Box */}
              <div className="rounded-md border p-3 bg-muted/40">
                {activeCalculation.recovery_demand_amount > 0 ? (
                  <div className="flex justify-between items-center text-sm font-bold text-rose-600">
                    <span>Company Recovery Notice Due:</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.recovery_demand_amount)}
                    </span>
                  </div>
                ) : (
                  <div className="flex justify-between items-center text-sm font-bold text-emerald-800 dark:text-emerald-400">
                    <span>Net Disbursement Payout:</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.net_settlement)}
                    </span>
                  </div>
                )}
              </div>

              {/* Hard Gate Confirmation */}
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 space-y-2">
                <p className="text-[11px] font-medium text-destructive leading-relaxed">
                  <strong>Warning — Permanent &amp; Irreversible:</strong>{" "}
                  Finalizing locks this settlement permanently. Authoritative
                  separation documents (F&amp;F Statement, Relieving Letter, No
                  Dues Certificate) will be stamped and downloadable.
                </p>
                <label className="flex items-start gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 rounded border-border"
                    checked={confirmCheckbox}
                    onChange={(e) => setConfirmCheckbox(e.target.checked)}
                  />
                  <span className="text-[11px] font-semibold text-foreground">
                    I confirm that departmental clearances are verified and
                    understand this action cannot be undone.
                  </span>
                </label>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImpactModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => finalizeMutation.mutate()}
              disabled={!confirmCheckbox || finalizeMutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              Confirm Finalize &amp; Lock
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
