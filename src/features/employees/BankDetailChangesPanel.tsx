import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  approveBankDetailChange,
  listBankDetailChanges,
  rejectBankDetailChange,
} from "@/lib/employee.functions";
import { queryKeys } from "@/lib/queryKeys";
import { OPERATIONAL_TIMEZONE } from "@/lib/timezone";

function formatIstDateTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: OPERATIONAL_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

/**
 * Bank Detail Change (CONTEXT.md): pending new bank details for one employee, with Approve and
 * Reject. Shown only to people with salary permission. The person who asked for a change can't
 * approve it; they can reject (withdraw) it.
 */
export function BankDetailChangesPanel({
  employeeId,
  onDecided,
}: {
  employeeId: string;
  /** Called after an approve or reject. The edit dialog closes, because its form still holds
   *  the bank details from when it opened, and saving it would ask to change them back. */
  onDecided?: () => void;
}) {
  const queryClient = useQueryClient();
  const listFn = useServerFn(listBankDetailChanges);
  const approveFn = useServerFn(approveBankDetailChange);
  const rejectFn = useServerFn(rejectBankDetailChange);

  const { data } = useQuery({
    queryKey: ["bank-detail-changes", employeeId],
    queryFn: async () => listFn({ data: { employeeId } }),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["bank-detail-changes"] });
    queryClient.invalidateQueries({ queryKey: queryKeys.statutory.details() });
    onDecided?.();
  };

  const approve = useMutation({
    mutationFn: async (changeId: string) => approveFn({ data: { changeId } }),
    onSuccess: () => {
      refresh();
      toast.success("Bank details approved. They apply from now on.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reject = useMutation({
    mutationFn: async (changeId: string) => rejectFn({ data: { changeId } }),
    onSuccess: () => {
      refresh();
      toast.success("Bank detail change rejected. The old details stay.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!data?.canReview) return null;
  if (!data.available) {
    return (
      <p className="text-xs text-muted-foreground">
        Bank detail approvals aren't switched on yet, so bank details can't be
        changed for now.
      </p>
    );
  }
  if (data.changes.length === 0) return null;

  const busy = approve.isPending || reject.isPending;
  return (
    <div
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/30"
      role="region"
      aria-label="Bank detail change waiting for approval"
    >
      <p className="text-xs font-semibold text-foreground">
        New bank details waiting for approval
      </p>
      {data.changes.map((c) => (
        <div key={c.id} className="space-y-2 text-xs">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Bank</dt>
            <dd>{c.bankName ?? "Not set"}</dd>
            <dt className="text-muted-foreground">Account holder</dt>
            <dd>{c.holderName ?? "Not set"}</dd>
            <dt className="text-muted-foreground">Account number</dt>
            <dd>
              {c.accountNumberLast4
                ? `ending ${c.accountNumberLast4}`
                : "Not set"}
            </dd>
            <dt className="text-muted-foreground">IFSC</dt>
            <dd>{c.ifsc ?? "Not set"}</dd>
            <dt className="text-muted-foreground">Asked by</dt>
            <dd>
              {c.requestedByMe ? "You" : (c.requestedByName ?? "Someone")} on{" "}
              {formatIstDateTime(c.requestedAt)} IST
            </dd>
          </dl>
          {c.requestedByMe && (
            <p className="text-muted-foreground">
              You asked for this change, so someone else with salary permission
              must approve it.
            </p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy || c.requestedByMe}
              title={
                c.requestedByMe
                  ? "Someone else must approve a change you asked for."
                  : undefined
              }
              onClick={() => approve.mutate(c.id)}
            >
              Approve
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => reject.mutate(c.id)}
            >
              {c.requestedByMe ? "Withdraw" : "Reject"}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
