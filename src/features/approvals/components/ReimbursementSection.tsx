import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  claimsToApproveQuery,
  useClaimMutations,
  useOpenReceipt,
} from "@/features/reimbursements/hooks/useReimbursements";
import { ClaimFlags } from "@/features/reimbursements/components/ClaimsTable";
import { formatDayShortIst } from "@/lib/format";
import { formatClaimAmount } from "@/lib/reimbursements";
import type { ClaimRow } from "@/lib/reimbursements.functions";

/**
 * Pending reimbursement claims the signed-in approver may decide. The section hides itself when the
 * caller has nothing to decide, so people who never approve claims do not see an empty block.
 */
export function ReimbursementSection() {
  const query = useQuery(claimsToApproveQuery);
  const openReceipt = useOpenReceipt();
  const { decide } = useClaimMutations();
  const [rejecting, setRejecting] = useState<ClaimRow | null>(null);
  const [reason, setReason] = useState("");

  if (query.isSuccess && query.data.length === 0) return null;

  return (
    <>
      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Reimbursement claims
        {query.isSuccess ? ` (${query.data.length})` : ""}
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Open the receipt before you decide. Approved claims are paid with the
        next payroll run. To see every claim, go to{" "}
        <Link to="/reimbursements" className="underline underline-offset-2">
          Reimbursements
        </Link>
        .
      </p>
      <div className="space-y-2.5">
        <QueryState
          query={query}
          className="rounded-md border border-dashed py-8"
        >
          {(claims) =>
            claims.map((claim) => (
              <div
                key={claim.id}
                className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {claim.employee?.name ?? "Employee"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {claim.category?.label ?? "Other"}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {formatDayShortIst(claim.expense_date)}
                  </span>
                  <span className="text-sm font-medium tabular-nums">
                    {formatClaimAmount(claim.amount)}
                  </span>
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void openReceipt(claim.id)}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      Receipt
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={decide.isPending}
                      onClick={() => {
                        setRejecting(claim);
                        setReason("");
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      disabled={decide.isPending}
                      onClick={() =>
                        decide.mutate({
                          data: { claimId: claim.id, action: "approve" },
                        })
                      }
                    >
                      Approve
                    </Button>
                  </div>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {claim.description}
                </p>
                <ClaimFlags claim={claim} />
              </div>
            ))
          }
        </QueryState>
      </div>

      <Dialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject claim</DialogTitle>
            <DialogDescription>
              {rejecting
                ? `${rejecting.employee?.name ?? "The employee"} will see your reason.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="claim-reject-reason">Reason</Label>
            <Textarea
              id="claim-reject-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button
              disabled={!reason.trim() || decide.isPending}
              onClick={() => {
                if (!rejecting) return;
                decide.mutate(
                  {
                    data: {
                      claimId: rejecting.id,
                      action: "reject",
                      comment: reason,
                    },
                  },
                  { onSuccess: () => setRejecting(null) },
                );
              }}
            >
              Reject claim
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
