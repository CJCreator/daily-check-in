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

import { exitCauseOf } from "@/lib/fnf";
import { formatIstDateTime, formatIstDay, formatMoney } from "./format";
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
    noticeWaiverReason,
    setNoticeWaiverReason,
    gratuityWaiverReason,
    setGratuityWaiverReason,
    exitCause,
    setExitCause,
    nomineeName,
    setNomineeName,
    nomineeRelationship,
    setNomineeRelationship,
    ownerReason,
    setOwnerReason,
    buyoutReason,
    setBuyoutReason,
    approveBuyoutMutation,
    selectedSettlement,
    nameForUser,
    myUserId,
  } = o;
  const selfConfirm =
    Boolean(activeCalculation?.prepared_by_user_id) &&
    activeCalculation?.prepared_by_user_id === myUserId;
  const hasBuyout =
    Number(activeCalculation?.notice_recovery_amount ?? 0) > 0 && !noticeWaived;
  const buyoutApproved =
    Boolean(selectedSettlement?.notice_buyout_approved_at) &&
    Number(selectedSettlement?.notice_buyout_approved_amount ?? -1) ===
      Number(selectedSettlement?.notice_recovery_amount ?? 0);
  return (
    <>
      <Dialog open={settlementModalOpen} onOpenChange={setSettlementModalOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Full and final settlement</DialogTitle>
            <DialogDescription>
              How the settlement for {selectedEmployeeName} is calculated.
            </DialogDescription>
          </DialogHeader>

          {calcLoading || !activeCalculation ? (
            <div
              role="status"
              className="p-12 text-center text-xs text-muted-foreground"
            >
              Calculating the settlement…
            </div>
          ) : (
            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1 text-xs">
              {Boolean(activeCalculation.prepared_by_user_id) && (
                <div
                  data-testid="settlement-prepared-banner"
                  className="rounded-md border border-warning/30 bg-warning/10 p-3 text-xs font-medium text-warning-text"
                >
                  Prepared by{" "}
                  {activeCalculation.preparer_name ||
                    activeCalculation.prepared_by_user_id ||
                    "an HR admin"}
                  . Waiting for a different HR or Admin user to confirm it.
                </div>
              )}

              {activeCalculation.stored_only && (
                <div className="rounded-md border p-3 text-xs text-muted-foreground">
                  Showing the figures HR saved. Only HR can change or
                  recalculate this settlement; you can confirm it.
                </div>
              )}

              {selfConfirm && (
                <div className="rounded-md border border-warning/30 p-3 space-y-1.5">
                  <label
                    htmlFor="owner-reason"
                    className="text-xs font-medium text-foreground"
                  >
                    You prepared this settlement. To confirm it yourself as the
                    payroll owner, say why no one else can confirm it.
                  </label>
                  <Input
                    id="owner-reason"
                    value={ownerReason}
                    onChange={(e) => setOwnerReason(e.target.value)}
                    placeholder="e.g. The only other HR user is on leave until after the deadline"
                    className="text-xs"
                  />
                </div>
              )}

              {activeCalculation.final_dues_deadline && (
                <div
                  data-testid="settlement-deadline"
                  className={
                    activeCalculation.final_dues_overdue
                      ? "rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs font-medium text-destructive-text"
                      : "rounded-md border p-3 text-xs text-muted-foreground"
                  }
                >
                  Final dues deadline:{" "}
                  {formatIstDay(activeCalculation.final_dues_deadline)} (exit
                  date plus 2 working days).
                  {activeCalculation.final_dues_overdue &&
                    " Overdue: this settlement should already have been paid."}
                </div>
              )}

              {(activeCalculation.pending_attendance?.length ?? 0) > 0 && (
                <div
                  data-testid="settlement-pending-attendance"
                  className="rounded-md border border-warning/30 bg-warning/10 p-3 text-xs text-warning-text space-y-1"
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
                  1. Earnings
                </h4>
                <div className="flex justify-between">
                  <span>
                    Salary for the exit month (
                    {activeCalculation.prorated_payable_days} days)
                    {activeCalculation.exit_month_already_paid && (
                      <span className="text-xs text-warning-text ml-1">
                        (already paid in regular payroll)
                      </span>
                    )}
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.prorated_salary_amount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>
                    Leave encashment ({activeCalculation.total_leave_balance}{" "}
                    days)
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.leave_encashment_amount)}
                  </span>
                </div>
                {(activeCalculation.excluded_leave?.length ?? 0) > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Not paid out (this leave type can't be encashed):{" "}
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
                      Gratuity ({activeCalculation.completed_years} completed
                      years)
                    </span>
                    <div className="flex items-center gap-1.5 mt-1 text-xs text-muted-foreground">
                      <label htmlFor="exit-cause">Exit due to</label>
                      <select
                        id="exit-cause"
                        value={exitCause ?? ""}
                        onChange={(e) =>
                          setExitCause(exitCauseOf(e.target.value))
                        }
                        className="h-9 max-md:h-11 rounded-md border bg-background px-2 text-xs"
                      >
                        <option value="">Any other reason</option>
                        <option value="death">Death</option>
                        <option value="disability">Disability</option>
                      </select>
                    </div>
                    {!exitCause && (
                      <div className="flex items-center gap-1.5 mt-0.5 text-xs text-muted-foreground">
                        <Switch
                          checked={gratuityWaived}
                          onCheckedChange={setGratuityWaived}
                          id="grat-waive"
                        />
                        <label htmlFor="grat-waive">
                          Waive 5-year tenure rule
                        </label>
                      </div>
                    )}
                  </div>
                  <span className="font-semibold tabular-nums">
                    {formatMoney(activeCalculation.gratuity_amount)}
                  </span>
                </div>
                {exitCause && (
                  <div
                    data-testid="settlement-nominee"
                    className="rounded border p-2 space-y-1.5"
                  >
                    <p className="text-xs text-muted-foreground">
                      Gratuity is payable whatever the length of service, to the
                      nominee or legal heir. Save the draft to recalculate.
                    </p>
                    <div className="flex gap-2">
                      <Input
                        aria-label="Nominee or legal heir"
                        placeholder="Nominee or legal heir (full name)"
                        value={nomineeName}
                        onChange={(e) => setNomineeName(e.target.value)}
                        className="text-xs"
                      />
                      <Input
                        aria-label="Relationship to the employee"
                        placeholder="Relationship (e.g. Spouse)"
                        value={nomineeRelationship}
                        onChange={(e) => setNomineeRelationship(e.target.value)}
                        className="text-xs w-44"
                      />
                    </div>
                  </div>
                )}
                {!exitCause && gratuityWaived && (
                  <Input
                    aria-label="Reason for waiving the 5-year gratuity rule"
                    placeholder="Reason for waiving the 5-year rule (required)"
                    value={gratuityWaiverReason}
                    onChange={(e) => setGratuityWaiverReason(e.target.value)}
                    className="text-xs"
                  />
                )}
                <div className="border-t pt-1 flex justify-between font-bold text-foreground">
                  <span>Total earnings</span>
                  <span className="tabular-nums">
                    {formatMoney(activeCalculation.total_earnings)}
                  </span>
                </div>
              </div>

              {/* Deductions Block */}
              <div className="rounded-md border p-4 bg-muted/20 space-y-2">
                <h4 className="font-semibold text-foreground text-sm border-b pb-1">
                  2. Recoveries and deductions
                </h4>
                <div className="flex justify-between items-center">
                  <div>
                    <span>
                      Notice Buyout ({activeCalculation.shortfall_days} days of
                      notice not served)
                    </span>
                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-muted-foreground">
                      <Switch
                        checked={noticeWaived}
                        onCheckedChange={setNoticeWaived}
                        id="not-waive"
                      />
                      <label htmlFor="not-waive">Waive Notice Buyout</label>
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums text-destructive-text">
                    -{formatMoney(activeCalculation.notice_recovery_amount)}
                  </span>
                </div>
                {noticeWaived && (
                  <Input
                    aria-label="Reason for waiving the Notice Buyout"
                    placeholder="Reason for waiving the Notice Buyout (required)"
                    value={noticeWaiverReason}
                    onChange={(e) => setNoticeWaiverReason(e.target.value)}
                    className="text-xs"
                  />
                )}
                {hasBuyout && (
                  <div
                    data-testid="settlement-buyout-approval"
                    className="rounded border p-2 space-y-1.5 text-xs"
                  >
                    {buyoutApproved ? (
                      <p className="text-success-text">
                        Notice Buyout approved by{" "}
                        {nameForUser(
                          selectedSettlement?.notice_buyout_approved_by,
                        )}{" "}
                        on{" "}
                        {formatIstDateTime(
                          selectedSettlement?.notice_buyout_approved_at,
                        )}
                        {selectedSettlement?.notice_buyout_reason
                          ? `: ${selectedSettlement.notice_buyout_reason}`
                          : "."}
                      </p>
                    ) : (
                      <>
                        <p className="text-warning-text">
                          {selectedSettlement?.notice_buyout_approved_at
                            ? "The Notice Buyout amount changed after it was approved. Approve the new amount."
                            : "The Notice Buyout needs an approval before the settlement is finalised. Save the draft first."}
                        </p>
                        <div className="flex gap-2">
                          <Input
                            aria-label="Reason for approving the Notice Buyout"
                            placeholder="Reason for approving (required)"
                            value={buyoutReason}
                            onChange={(e) => setBuyoutReason(e.target.value)}
                            className="text-xs"
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => approveBuyoutMutation.mutate()}
                            loading={approveBuyoutMutation.isPending}
                          >
                            Approve Notice Buyout
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Clearance and asset recoveries</span>
                  <span className="font-semibold tabular-nums text-destructive-text">
                    -{formatMoney(activeCalculation.asset_recovery_amount)}
                  </span>
                </div>
                {Number(activeCalculation.one_time_deductions ?? 0) > 0 && (
                  <div className="flex justify-between">
                    <span>One-time deductions from the exit month's run</span>
                    <span className="font-semibold tabular-nums text-destructive-text">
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
                      {formatMoney(
                        Number(activeCalculation.deduction_esi ?? 0),
                      )}
                      , PT{" "}
                      {formatMoney(Number(activeCalculation.deduction_pt ?? 0))}
                      )
                    </span>
                    <span className="font-semibold tabular-nums text-destructive-text">
                      -
                      {formatMoney(
                        Number(activeCalculation.statutory_deductions),
                      )}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center">
                  <div>
                    <label htmlFor="settlement-tds">
                      Tax deducted at source (TDS)
                    </label>
                    <div className="text-xs text-muted-foreground">
                      Calculated TDS for the year, including this settlement:{" "}
                      {formatMoney(Number(activeCalculation.computed_tds ?? 0))}
                    </div>
                  </div>
                  <Input
                    id="settlement-tds"
                    type="number"
                    value={overrideTds ?? 0}
                    onChange={(e) => setOverrideTds(Number(e.target.value))}
                    className="w-28 text-xs text-right"
                    aria-label="TDS for this settlement"
                  />
                </div>
                {(overrideTds ?? 0) <
                  Number(activeCalculation.computed_tds ?? 0) && (
                  <p className="text-xs text-warning-text">
                    The TDS entered is lower than the calculated figure. The
                    difference stays unpaid tax for this employee.
                  </p>
                )}
                {Number(activeCalculation.tds_shortfall ?? 0) > 0 && (
                  <p className="text-xs text-destructive-text">
                    {formatMoney(Number(activeCalculation.tds_shortfall))} of
                    TDS could not be withheld from this payout. It is added to
                    the amount the employee owes.
                  </p>
                )}
                <div className="border-t pt-1 flex justify-between font-bold text-foreground">
                  <span>Total recoveries</span>
                  <span className="tabular-nums text-destructive-text">
                    -{formatMoney(activeCalculation.total_recoveries)}
                  </span>
                </div>
              </div>

              {/* Final settlement total */}
              <div className="rounded-md border p-4 bg-card space-y-2">
                <div className="flex justify-between text-base font-bold">
                  <span>Gross settlement</span>
                  <span className="tabular-nums">
                    {formatMoney(activeCalculation.gross_settlement)}
                  </span>
                </div>
                {activeCalculation.recovery_demand_amount > 0 ? (
                  <div className="rounded border border-destructive/30 bg-destructive/10 p-3 text-destructive-text space-y-1">
                    <div className="font-bold text-sm">
                      Amount the employee owes the company:{" "}
                      {formatMoney(activeCalculation.recovery_demand_amount)}
                    </div>
                    <p className="text-xs">
                      Recoveries are more than earnings, so the net payout is ₹0
                      and a recovery demand notice is issued for the rest.
                    </p>
                  </div>
                ) : (
                  <div className="flex justify-between text-lg font-bold text-success-text">
                    <span>Net payout</span>
                    <span className="tabular-nums">
                      {formatMoney(activeCalculation.net_settlement)}
                    </span>
                  </div>
                )}
              </div>

              {/* Document downloads */}
              {selectedSettlementId && (
                <div className="border-t pt-3 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1"
                    onClick={() =>
                      downloadPdf("statement", selectedSettlementId)
                    }
                  >
                    <FileText className="size-3.5" aria-hidden="true" /> F&amp;F
                    statement PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1"
                    onClick={() =>
                      downloadPdf("relieving", selectedSettlementId)
                    }
                  >
                    <FileCheck className="size-3.5" aria-hidden="true" />{" "}
                    Relieving letter PDF
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1"
                    onClick={() => downloadPdf("no_dues", selectedSettlementId)}
                  >
                    <ShieldCheck className="size-3.5" aria-hidden="true" /> No
                    dues certificate PDF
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
              disabled={
                saveDraftMutation.isPending || calcLoading || !activeCalculation
              }
            >
              Save draft
            </Button>
            {/* Only opens the check step (ImpactDialog), so it keeps the default style. */}
            <Button
              onClick={() => {
                setConfirmCheckbox(false);
                setImpactModalOpen(true);
              }}
              disabled={
                finalizeMutation.isPending || calcLoading || !activeCalculation
              }
            >
              {activeCalculation?.prepared_by_user_id
                ? "Confirm settlement"
                : "Prepare settlement for review"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
