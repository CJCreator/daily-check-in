import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  getEmployeeSalaryHistory,
  getSalaryAsOf,
  voidSalaryRevision,
} from "@/lib/employee.functions";
import { formatDateIst, formatInr } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { queryKeys } from "@/lib/queryKeys";
import { getTodayInIst } from "@/lib/timezone";

export type SalaryDraft = { id: string; name: string; amount: string };

type HistoryRow = {
  id: string;
  effective_from: string;
  effective_to: string | null;
  base_salary: number;
  reason: string;
};

export function SalaryRevisionDialog({
  salaryDraft,
  setSalaryDraft,
  reviseSalary,
}: {
  salaryDraft: SalaryDraft | null;
  setSalaryDraft: (d: SalaryDraft | null) => void;
  reviseSalary: {
    isPending: boolean;
    mutate: (v: {
      id: string;
      amount: string;
      effectiveFrom: string;
      reason: string;
    }) => void;
  };
}) {
  const employeeId = salaryDraft?.id ?? null;
  const [effectiveFrom, setEffectiveFrom] = useState(getTodayInIst());
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (employeeId) {
      setEffectiveFrom(getTodayInIst());
      setReason("");
    }
  }, [employeeId]);

  // The revision being withdrawn, while HR types why.
  const [voiding, setVoiding] = useState<{ id: string; why: string } | null>(
    null,
  );
  useEffect(() => setVoiding(null), [employeeId]);
  const queryClient = useQueryClient();
  const voidFn = useServerFn(voidSalaryRevision);
  const withdraw = useMutation({
    mutationFn: (v: { id: string; why: string }) =>
      voidFn({
        data: { employeeId: employeeId!, revisionId: v.id, reason: v.why },
      }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.statutory.baseSalaries(),
      });
      queryClient.invalidateQueries({ queryKey: ["employee-salary-history"] });
      queryClient.invalidateQueries({ queryKey: ["salary-as-of"] });
      setVoiding(null);
      setSalaryDraft(null);
      toast.success("Salary revision withdrawn.");
      if (result.draftRunsFlagged > 0)
        toast.info("Recalculate the draft payroll run before finalizing it.");
      if (result.draftSettlement)
        toast.info("Recalculate this person's draft final settlement.");
    },
    onError: (e: unknown) =>
      toastError(e, "Could not withdraw the salary revision."),
  });

  const historyFn = useServerFn(getEmployeeSalaryHistory);
  const asOfFn = useServerFn(getSalaryAsOf);

  const history = useQuery({
    queryKey: ["employee-salary-history", employeeId],
    enabled: !!employeeId,
    queryFn: async () => {
      const res = await historyFn({ data: { employeeId: employeeId! } });
      return (res.history ?? []) as unknown as HistoryRow[];
    },
  });

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom);
  const asOf = useQuery({
    queryKey: ["salary-as-of", employeeId, effectiveFrom],
    enabled: !!employeeId && validDate,
    staleTime: Infinity,
    queryFn: () =>
      asOfFn({ data: { employeeId: employeeId!, asOfDate: effectiveFrom } }),
  });

  const trimmedReason = reason.trim();
  const reasonOk = trimmedReason.length >= 5 && trimmedReason.length <= 500;
  const amount = Number(salaryDraft?.amount ?? "");
  const amountOk =
    (salaryDraft?.amount ?? "").trim() !== "" &&
    Number.isFinite(amount) &&
    amount > 0;
  const today = getTodayInIst();

  return (
    <Dialog
      open={!!salaryDraft}
      onOpenChange={(open) => !open && setSalaryDraft(null)}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Revise salary</DialogTitle>
          <DialogDescription>
            {salaryDraft?.name}: the monthly base salary payroll uses from the
            effective date. Only people with salary permission can see this.
          </DialogDescription>
        </DialogHeader>
        {salaryDraft && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="salary-amount">New monthly base salary (₹)</Label>
              <Input
                id="salary-amount"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={salaryDraft.amount}
                onChange={(e) =>
                  setSalaryDraft({ ...salaryDraft, amount: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="salary-effective">Effective from</Label>
              <Input
                id="salary-effective"
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {asOf.data
                  ? `Salary on ${formatDateIst(effectiveFrom)} before this change: ${formatInr(asOf.data.baseSalary, { decimals: "auto" })}. `
                  : ""}
                {validDate && effectiveFrom > today
                  ? "This is a future date. Don't calculate a payroll run for an earlier month after saving it: a month with no mid-month change is paid at the latest salary."
                  : "If this date falls in a month already paid, the difference is added as arrears (or taken back as a recovery) in the next draft payroll run."}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="salary-reason">Reason</Label>
              <Textarea
                id="salary-reason"
                value={reason}
                maxLength={500}
                rows={2}
                placeholder="For example: Annual increment 2026"
                onChange={(e) => setReason(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                5 to 500 characters. Saved with the revision and in the audit
                log.
              </p>
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Past revisions</p>
              {history.isLoading ? (
                <p className="text-xs text-muted-foreground">Loading…</p>
              ) : history.isError ? (
                <p className="text-xs text-destructive-text">
                  Could not load past revisions.
                </p>
              ) : (history.data ?? []).length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No revisions yet. Saving this one also records the current
                  salary as the starting salary from the joining date.
                </p>
              ) : (
                <ul
                  className={`space-y-1 text-xs ${voiding ? "" : "max-h-40 overflow-y-auto"}`}
                >
                  {(history.data ?? []).map((row, index) => (
                    <li
                      key={row.id}
                      className="flex flex-wrap justify-between gap-x-3 border-b py-1 last:border-0"
                    >
                      <span className="tabular-nums">
                        {formatDateIst(row.effective_from)}
                        {row.effective_to
                          ? ` to ${formatDateIst(row.effective_to)}`
                          : " onwards"}
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatInr(Number(row.base_salary), {
                          decimals: "auto",
                        })}
                      </span>
                      <span className="w-full text-muted-foreground">
                        {row.reason}
                      </span>
                      {index === 0 && voiding?.id !== row.id && (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto p-0 text-xs"
                          onClick={() => setVoiding({ id: row.id, why: "" })}
                        >
                          Withdraw this revision
                        </Button>
                      )}
                      {voiding?.id === row.id && (
                        <div className="w-full space-y-1.5 pt-1">
                          <Label htmlFor="salary-void-reason">
                            Why is it being withdrawn?
                          </Label>
                          <Input
                            id="salary-void-reason"
                            value={voiding.why}
                            maxLength={500}
                            onChange={(e) =>
                              setVoiding({ id: row.id, why: e.target.value })
                            }
                          />
                          <p className="text-muted-foreground">
                            The earlier salary comes back and unpaid arrears
                            from this revision are removed.
                          </p>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              loading={withdraw.isPending}
                              disabled={voiding.why.trim().length < 5}
                              onClick={() => withdraw.mutate(voiding)}
                            >
                              Withdraw
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setVoiding(null)}
                            >
                              Keep it
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setSalaryDraft(null)}>
            Cancel
          </Button>
          <Button
            onClick={() =>
              salaryDraft &&
              reviseSalary.mutate({
                id: salaryDraft.id,
                amount: salaryDraft.amount,
                effectiveFrom,
                reason: trimmedReason,
              })
            }
            disabled={
              reviseSalary.isPending || !reasonOk || !amountOk || !validDate
            }
          >
            Save revision
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
