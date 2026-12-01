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
import { Switch } from "@/components/ui/switch";
import { FileCheck, FileText, ShieldCheck } from "lucide-react";

import { formatIstDay, formatMoney } from "./format";
import type { OffboardingState } from "./types";

export function SettlementDialog({ o }: { o: OffboardingState }) {
  const {
    settlementModalOpen,
    setSettlementModalOpen,
    selectedEmployeeName,
    calcLoading,
    activeCalculation,
    gratuityWaived,
    setGratuityWaived,
    noticeWaived,
    setNoticeWaived,
    overrideTds,
    setOverrideTds,
    selectedSettlementId,
    downloadPdf,
    saveDraftMutation,
    finalizeMutation,
    setConfirmCheckbox,
    setImpactModalOpen,
  } = o;
  return (
    <>
      <Dialog open={settlementModalOpen} onOpenChange={setSettlementModalOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Full &amp; Final Settlement Statement</DialogTitle>
            <DialogDescription>
              Calculation breakdown for {selectedEmployeeName}.
            </DialogDescription>
          </DialogHeader>

          {calcLoading || !activeCalculation ? (
            <div className="p-12 text-center text-xs text-muted-foreground">
              Computing deterministic F&amp;F breakdown...
            </div>
          ) : (
            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1 text-xs">
              {Boolean(activeCalculation.prepared_by_user_id) && (
                <div
                  data-testid="settlement-prepared-banner"
                  className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-xs font-medium text-amber-800 dark:text-amber-300"
                >
                  Prepared by{" "}
                  {activeCalculation.preparer_name ||
                    activeCalculation.prepared_by_user_id ||
                    "HR Admin"}
                  . Pending second HR confirmation.
                </div>
              )}

              {activeCalculation.final_dues_deadline && (
                <div
                  data-testid="settlement-deadline"
                  className={
                    activeCalculation.final_dues_overdue
                      ? "rounded-md border border-rose-500/50 bg-rose-500/10 p-3 text-xs font-medium text-rose-800 dark:text-rose-300"
                      : "rounded-md border p-3 text-xs text-muted-foreground"
                  }
                >
                  Final Dues Deadline:{" "}
                  {formatIstDay(activeCalculation.final_dues_deadline)} (Exit
                  Date plus 2 working days).
                  {activeCalculation.final_dues_overdue &&
                    " Overdue: this settlement should already have been paid."}
                </div>
              )}

              {(activeCalculation.pending_attendance?.length ?? 0) > 0 && (
                <div
                  data-testid="settlement-pending-attendance"
                  className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1"
                >
                  <div className="font-semibold">
                    Attendance awaiting approval in the exit month
                  </div>
                  <p>
                    These days are not paid until they are approved. Approve or
                    reject them before finalising:{" "}
                    {activeCalculation.pending_attendance
                      .map((d: { date: string; code: string }) =>
                        d.code
                          ? `${formatIstDay(d.date)} (${d.code})`
                          : formatIstDay(d.date),
                      )
                      .join(", ")}
                    .
                  </p>
                </div>
              )}

              {/* Earnings Block */}
              <div className="rounded-md border p-4 bg-muted/20 space-y-2">
                <h4 className="font-semibold text-foreground text-sm border-b pb-1">
                  1. Earnings &amp; Accruals
                </h4>
                <div className="flex justify-between">
                  <span>
                    Prorated Monthly Salary (
                    {activeCalculation.prorated_payable_days} Days)
                    {activeCalculation.exit_month_already_paid && (
                      <span className="text-[11px] text-amber-800 dark:text-amber-400 ml-1">
                        (Settled in regular payroll)
                      </span>
                    )}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.prorated_salary_amount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Unavailed Leave Encashment (
                    {activeCalculation.total_leave_balance} Days)
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.leave_encashment_amount)}
                  </span>
                </div>
                {(activeCalculation.excluded_leave?.length ?? 0) > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    Not paid out (not an Encashable Leave Type):{" "}
                    {activeCalculation.excluded_leave
                      .map(
                        (l: { code: string; days: number }) =>
                          `${l.code} ${l.days} days`,
                      )
                      .join(", ")}
                    .
                  </p>
                )}
                {Number(activeCalculation.one_time_credits ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>One-time earnings from the exit month's run</span>
                    <span className="font-semibold tabular-nums">
                      {formatMoney(Number(activeCalculation.one_time_credits))}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center">
                  <div>
                    <span>
                      Statutory Gratuity ({activeCalculation.completed_years}{" "}
                      Completed Years)
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground">
                      <Switch
                        checked={gratuityWaived}
                        onCheckedChange={setGratuityWaived}
                        id="grat-waive"
                      />
                      <label htmlFor="grat-waive">
                        Waive 5-year tenure rule
                      </label>
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.gratuity_amount)}
                  </span>
                </div>
                <div className="border-t pt-1 flex justify-between font-bold text-foreground">
                  <span>Total Gross Earnings</span>
                  <span className="tabular-nums">
                    {formatMoney(activeCalculation.total_earnings)}
                  </span>
                </div>
              </div>

              {/* Deductions Block */}
              <div className="rounded-md border p-4 bg-muted/20 space-y-2">
                <h4 className="font-semibold text-foreground text-sm border-b pb-1">
                  2. Recoveries &amp; Deductions
                </h4>
                <div className="flex justify-between items-center">
                  <div>
                    <span>
                      Notice Buyout ({activeCalculation.shortfall_days} Days
                      Shortfall)
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-muted-foreground">
                      <Switch
                        checked={noticeWaived}
                        onCheckedChange={setNoticeWaived}
                        id="not-waive"
                      />
                      <label htmlFor="not-waive">Waive Notice Buyout</label>
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums text-rose-600">
                    -{formatMoney(activeCalculation.notice_recovery_amount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Departmental Asset Recovery</span>
                  <span className="font-semibold tabular-nums text-rose-600">
                    -{formatMoney(activeCalculation.asset_recovery_amount)}
                  </span>
                </div>
                {Number(activeCalculation.one_time_deductions ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>One-time deductions from the exit month's run</span>
                    <span className="font-semibold tabular-nums text-rose-600">
                      -
                      {formatMoney(
                        Number(activeCalculation.one_time_deductions),
                      )}
                    </span>
                  </div>
                )}
                {Number(activeCalculation.statutory_deductions ?? 0) > 0 && (
                  <div
                    className="flex justify-between"
                    data-testid="settlement-statutory"
                  >
                    <span>
                      Exit-month PF, ESI and Professional Tax (PF{" "}
                      {formatMoney(Number(activeCalculation.deduction_pf ?? 0))}
                      , ESI{" "}
                      {formatMoney(Number(activeCalculation.deduction_esi ?? 0))}
                      , PT{" "}
                      {formatMoney(Number(activeCalculation.deduction_pt ?? 0))})
                    </span>
                    <span className="font-semibold tabular-nums text-rose-600">
                      -
                      {formatMoney(
                        Number(activeCalculation.statutory_deductions),
                      )}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center">
                  <div>
                    <span>Tax Deducted at Source (TDS)</span>
                    <div className="text-[11px] text-muted-foreground">
                      Tax engine figure for the year including this settlement:{" "}
                      {formatMoney(Number(activeCalculation.computed_tds ?? 0))}
                    </div>
                  </div>
                  <Input
                    type="number"
                    value={overrideTds ?? 0}
                    onChange={(e) => setOverrideTds(Number(e.target.value))}
                    className="h-7 w-28 text-xs text-right"
                    aria-label="TDS for this settlement"
                  />
                </div>
                {(overrideTds ?? 0) <
                  Number(activeCalculation.computed_tds ?? 0) && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    The TDS entered is lower than the tax engine figure. The
                    difference stays unpaid tax for this employee.
                  </p>
                )}
                {Number(activeCalculation.tds_shortfall ?? 0) > 0 && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300">
                    {formatMoney(Number(activeCalculation.tds_shortfall))} of TDS
                    could not be withheld from this payout. It is added to the
                    amount the employee owes.
                  </p>
                )}
                <div className="border-t pt-1 flex justify-between font-bold text-foreground">
                  <span>Total Recoveries</span>
                  <span className="tabular-nums text-rose-600">
                    -{formatMoney(activeCalculation.total_recoveries)}
                  </span>
                </div>
              </div>

              {/* Final Settlement Total */}
              <div className="rounded-md border p-4 bg-card space-y-2">
                <div className="flex justify-between text-base font-bold">
                  <span>Gross Settlement:</span>
                  <span className="tabular-nums">
                    {formatMoney(activeCalculation.gross_settlement)}
                  </span>
                </div>
                {activeCalculation.recovery_demand_amount > 0 ? (
                  <div className="rounded border border-rose-500/50 bg-rose-500/10 p-3 text-rose-800 dark:text-rose-300 space-y-1">
                    <div className="font-bold text-sm">
                      Company Recovery Due:{" "}
                      {formatMoney(activeCalculation.recovery_demand_amount)}
                    </div>
                    <p className="text-[11px]">
                      Recoveries exceed earnings. Net pay floors at ₹0.00 and a
                      formal Recovery Demand Notice is issued.
                    </p>
                  </div>
                ) : (
                  <div className="flex justify-between text-lg font-bold text-emerald-800 dark:text-emerald-400">
                    <span>Net Disbursement Payable:</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.net_settlement)}
                    </span>
                  </div>
                )}
              </div>

              {/* Artifacts Download Strip */}
              {selectedSettlementId && (
                <div className="border-t pt-3 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() =>
                      downloadPdf("statement", selectedSettlementId)
                    }
                  >
                    <FileText className="size-3.5" /> F&amp;F Statement PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() =>
                      downloadPdf("relieving", selectedSettlementId)
                    }
                  >
                    <FileCheck className="size-3.5" /> Relieving Letter PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs gap-1"
                    onClick={() => downloadPdf("no_dues", selectedSettlementId)}
                  >
                    <ShieldCheck className="size-3.5" /> No Dues Certificate PDF
                  </Button>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setSettlementModalOpen(false)}
            >
              Close
            </Button>
            <Button
              variant="secondary"
              onClick={() => saveDraftMutation.mutate()}
              disabled={saveDraftMutation.isPending}
            >
              Save Draft
            </Button>
            <Button
              onClick={() => {
                setConfirmCheckbox(false);
                setImpactModalOpen(true);
              }}
              disabled={finalizeMutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              {activeCalculation.prepared_by_user_id
                ? "Confirm Final Settlement"
                : "Prepare Settlement for Review"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
