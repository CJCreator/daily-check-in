import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { ClaimStatusChip } from "@/features/reimbursements/components/ClaimStatusChip";
import { formatClaimAmount } from "@/lib/reimbursements";
import type { ClaimRow } from "@/lib/reimbursements.functions";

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
  onWithdraw?: (claimId: string) => void;
  withdrawing?: boolean;
}) {
  return (
    <DataTableFrame className="rounded-md border bg-card text-card-foreground shadow-xs">
      <table className="w-full text-xs">
        <thead className="bg-muted/50">
          <tr>
            {showEmployee && (
              <th className="px-4 py-2.5 text-left font-medium">Employee</th>
            )}
            <th className="px-4 py-2.5 text-left font-medium">Expense</th>
            <th className="px-4 py-2.5 text-right font-medium">Amount</th>
            <th className="px-4 py-2.5 text-left font-medium">Status</th>
            <th className="px-4 py-2.5 text-left font-medium">Decision</th>
            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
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
                    {claim.expense_date}
                  </span>
                </div>
                <div className="max-w-xs truncate text-muted-foreground">
                  {claim.description}
                </div>
              </td>
              <td className="px-4 py-3 text-right tabular-nums">
                {formatClaimAmount(claim.amount)}
              </td>
              <td className="px-4 py-3">
                <ClaimStatusChip status={claim.status} />
                {claim.status === "paid" && claim.paid_on && (
                  <div className="mt-1 tabular-nums text-muted-foreground">
                    Paid {claim.paid_on}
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
                      onClick={() => onWithdraw(claim.id)}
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
  );
}
