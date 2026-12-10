import { Download } from "lucide-react";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  ListCard,
  ListCardRow,
  ResponsiveList,
} from "@/components/ui/responsive-list";
import { formatDayShortIst } from "@/lib/format";
import { ClaimStatusChip } from "@/features/reimbursements/components/ClaimStatusChip";
import { approvalProgress, formatClaimAmount } from "@/lib/reimbursements";
import type { ClaimRow } from "@/lib/reimbursements.functions";

/** Possible Duplicate Claim and two-approval flags for one claim. Used wherever claims are listed. */
export function ClaimFlags({ claim }: { claim: ClaimRow }) {
  const progress = approvalProgress(claim);
  if (!claim.possible_duplicate_of && !progress && !claim.taxable) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {claim.possible_duplicate_of && (
        <span
          className="rounded-sm border border-warning/40 bg-warning/10 px-1.5 py-0.5 text-xs font-medium text-foreground"
          title="Matches an earlier claim by the same employee on amount, date and category, or on bill number."
        >
          Possible duplicate
        </span>
      )}
      {progress && (
        <span className="rounded-sm border px-1.5 py-0.5 text-xs text-muted-foreground">
          {progress}
        </span>
      )}
      {claim.taxable && (
        <span className="rounded-sm border px-1.5 py-0.5 text-xs text-muted-foreground">
          Taxable
        </span>
      )}
    </div>
  );
}

/** Claims as a table. Used for "my claims" (with withdraw) and the HR view (with the employee). */
export function ClaimsTable({
  claims,
  showEmployee = false,
  onOpenReceipt,
  onWithdraw,
  withdrawing = false,
}: {
  claims: ClaimRow[];
  showEmployee?: boolean;
  onOpenReceipt: (claimId: string) => void;
  onWithdraw?: (claimId: string) => void | Promise<void>;
  withdrawing?: boolean;
}) {
  const [confirming, setConfirming] = useState<ClaimRow | null>(null);
  return (
    <>
      <ResponsiveList
        cards={claims.map((claim) => (
          <ListCard key={claim.id}>
            {showEmployee && (
              <div className="mb-1 text-xs font-medium">
                {claim.employee?.name ?? ""}{" "}
                <span className="font-normal text-muted-foreground">
                  {claim.employee?.employee_code ?? ""}
                </span>
              </div>
            )}
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-foreground">
                  {claim.category?.label ?? "Other"}
                </div>
                <div className="text-xs tabular-nums text-muted-foreground">
                  {formatDayShortIst(claim.expense_date)}
                </div>
              </div>
              <div className="text-sm font-semibold tabular-nums">
                {formatClaimAmount(claim.amount)}
              </div>
            </div>
            {claim.description && (
              <p className="mt-1 text-xs text-muted-foreground">
                {claim.description}
              </p>
            )}
            <ClaimFlags claim={claim} />
            <div className="mt-2 space-y-1">
              <ListCardRow label="Status">
                <ClaimStatusChip status={claim.status} />
              </ListCardRow>
              {claim.status === "paid" && claim.paid_on && (
                <ListCardRow label="Paid on">
                  {formatDayShortIst(claim.paid_on)}
                </ListCardRow>
              )}
              {claim.decision_comment && (
                <ListCardRow label="Decision">
                  {claim.decision_comment}
                  {claim.forced ? " (HR step-in)" : ""}
                </ListCardRow>
              )}
            </div>
            <div className="mt-3 flex gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="min-h-[44px]"
                onClick={() => onOpenReceipt(claim.id)}
              >
                <Download className="size-3.5" aria-hidden="true" />
                Receipt
              </Button>
              {onWithdraw && claim.status === "pending" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-[44px]"
                  disabled={withdrawing}
                  onClick={() => setConfirming(claim)}
                >
                  Withdraw
                </Button>
              )}
            </div>
          </ListCard>
        ))}
        table={
          <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
            <table className="w-full text-xs">
              <thead className="bg-muted/50">
                <tr>
                  {showEmployee && (
                    <th className="px-4 py-2.5 text-left font-medium">
                      Employee
                    </th>
                  )}
                  <th className="px-4 py-2.5 text-left font-medium">Expense</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-left font-medium">
                    Decision
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {claims.map((claim) => (
                  <tr key={claim.id} className="hover:bg-muted/30">
                    {showEmployee && (
                      <td className="px-4 py-3">
                        <div className="font-medium">
                          {claim.employee?.name ?? ""}
                        </div>
                        <div className="text-muted-foreground">
                          {claim.employee?.employee_code ?? ""}
                        </div>
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">
                        {claim.category?.label ?? "Other"}
                        <span className="ml-2 font-normal tabular-nums text-muted-foreground">
                          {formatDayShortIst(claim.expense_date)}
                        </span>
                      </div>
                      <div className="max-w-xs truncate text-muted-foreground">
                        {claim.description}
                      </div>
                      {(claim.bill_number || claim.vendor_gstin) && (
                        <div className="text-muted-foreground">
                          {claim.bill_number ? `Bill ${claim.bill_number}` : ""}
                          {claim.bill_number && claim.vendor_gstin ? " · " : ""}
                          {claim.vendor_gstin
                            ? `GSTIN ${claim.vendor_gstin}`
                            : ""}
                        </div>
                      )}
                      <ClaimFlags claim={claim} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatClaimAmount(claim.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <ClaimStatusChip status={claim.status} />
                      {claim.status === "paid" && claim.paid_on && (
                        <div className="mt-1 tabular-nums text-muted-foreground">
                          Paid {formatDayShortIst(claim.paid_on)}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {claim.decision_comment ?? ""}
                      {claim.forced ? " (HR step-in)" : ""}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onOpenReceipt(claim.id)}
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                          Receipt
                        </Button>
                        {onWithdraw && claim.status === "pending" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={withdrawing}
                            onClick={() => setConfirming(claim)}
                          >
                            Withdraw
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTableFrame>
        }
      />

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        title={
          confirming
            ? `Withdraw your ${confirming.category?.label ?? "Other"} claim?`
            : "Withdraw this claim?"
        }
        description={
          confirming
            ? `Your ${confirming.category?.label ?? "Other"} claim of ${formatClaimAmount(confirming.amount)} dated ${formatDayShortIst(confirming.expense_date)} will be withdrawn and won't be paid. To claim it again you will need to file a new claim.`
            : ""
        }
        tone="destructive"
        irreversible
        confirmLabel="Withdraw claim"
        cancelLabel="Keep the claim"
        onConfirm={async () => {
          if (confirming && onWithdraw) await onWithdraw(confirming.id);
        }}
      />
    </>
  );
}
