import { formatDateIst } from "@/lib/format";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QueryState } from "@/components/QueryState";
import { useServerFn } from "@tanstack/react-start";
import { Edit2 } from "lucide-react";
import { useMemo, useState } from "react";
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
import { employeesQuery, leaveBalancesQuery } from "@/lib/data";
import { updateLeaveBalance } from "@/lib/leave-balance.functions";
import { getCurrentYearInIst } from "@/lib/timezone";

/** Leave balance adjustments (moved from System Health, behavior unchanged: a reason is required). */
export function LeaveBalancesPanel() {
  const queryClient = useQueryClient();
  const [selectedYear, setSelectedYear] = useState<number>(
    getCurrentYearInIst(),
  );

  const { data: employees = [] } = useQuery(employeesQuery);
  const balancesResult = useQuery(leaveBalancesQuery);
  const { data: balances = [] } = balancesResult;

  const empMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );

  const [editBalance, setEditBalance] = useState<{
    id: string;
    employeeName: string;
    year: number;
    carriedForwardDays: number;
    accruedDays: number;
    usedDays: number;
    reason: string;
  } | null>(null);

  const updateBalanceServer = useServerFn(updateLeaveBalance);
  const saveBalance = useMutation({
    mutationFn: async (data: {
      id: string;
      carriedForwardDays: number;
      accruedDays: number;
      usedDays: number;
      reason: string;
    }) => updateBalanceServer({ data }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
      setEditBalance(null);
      toast.success("Leave balance updated successfully.");
    },
    onError: (err: any) => {
      toast.error(`Failed to update balance: ${err.message}`);
    },
  });

  const filteredBalances = useMemo(() => {
    return balances.filter((b) => b.year === selectedYear);
  }, [balances, selectedYear]);

  const yearsAvailable = useMemo(() => {
    const current = getCurrentYearInIst();
    const set = new Set([current, current - 1, ...balances.map((b) => b.year)]);
    return Array.from(set).sort((a, b) => b - a);
  }, [balances]);

  return (
    <>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Label
              htmlFor="year-select"
              className="text-xs text-muted-foreground"
            >
              Calendar Year:
            </Label>
            <select
              id="year-select"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="h-8 rounded-md border bg-background px-2 text-xs"
            >
              {yearsAvailable.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div className="text-xs text-muted-foreground">
            Showing balances for {filteredBalances.length} employee(s) in{" "}
            {selectedYear}
          </div>
        </div>

        <QueryState
          query={balancesResult}
          isEmpty={() => filteredBalances.length === 0}
          empty={{
            heading: `No leave balance records found for year ${selectedYear}.`,
            subtext: "Records are created on leave application or rollover.",
          }}
          loadingMessage="Loading leave balances..."
          className="py-8"
        >
          {() => (
            <div className="overflow-hidden rounded-md border bg-card">
              <div
                tabIndex={0}
                role="region"
                aria-label={`Leave balances for ${filteredBalances.length} employee(s) in ${selectedYear}`}
                className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary"
              >
                <table className="w-full text-xs">
                  <thead className="border-b bg-muted/30 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">
                        Employee
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Carried Forward
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Accrued
                      </th>
                      <th className="px-3 py-2 text-right font-medium">Used</th>
                      <th className="px-3 py-2 text-right font-medium">
                        Closing Balance
                      </th>
                      <th className="px-3 py-2 text-left font-medium">
                        Last Updated
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredBalances.map((b) => {
                      const closing =
                        Number(b.carried_forward_days) +
                        Number(b.accrued_days) -
                        Number(b.used_days);
                      const empName =
                        empMap.get(b.employee_id) ?? b.employee_id;
                      return (
                        <tr key={b.id} className="hover:bg-muted/10">
                          <td className="px-3 py-2 font-medium">{empName}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {b.carried_forward_days}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {b.accrued_days}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                            {b.used_days}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-800 dark:text-emerald-400">
                            {closing.toFixed(1)}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {b.updated_at
                              ? formatDateIst(b.updated_at)
                              : "—"}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setEditBalance({
                                  id: b.id,
                                  employeeName: empName,
                                  reason: "",
                                  year: b.year,
                                  carriedForwardDays: Number(
                                    b.carried_forward_days,
                                  ),
                                  accruedDays: Number(b.accrued_days),
                                  usedDays: Number(b.used_days),
                                })
                              }
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <Edit2 className="size-3" />
                              Edit
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </QueryState>
      </div>

      {/* Edit Balance Dialog */}
      <Dialog
        open={!!editBalance}
        onOpenChange={(open) => !open && setEditBalance(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Leave Balance</DialogTitle>
            <DialogDescription>
              Adjust {editBalance?.employeeName}&apos;s leave balance ledger for{" "}
              {editBalance?.year}.
            </DialogDescription>
          </DialogHeader>
          {editBalance && (
            <div className="space-y-3 py-2 text-xs">
              <div className="space-y-1">
                <Label htmlFor="cf-days">
                  Carried Forward (from prev year)
                </Label>
                <Input
                  id="cf-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={editBalance.carriedForwardDays}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      carriedForwardDays: Number(e.target.value),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="acc-days">
                  Accrued Days (earned this year)
                </Label>
                <Input
                  id="acc-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={editBalance.accruedDays}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      accruedDays: Number(e.target.value),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="used-days">Used Days (consumed leaves)</Label>
                <Input
                  id="used-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={editBalance.usedDays}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      usedDays: Number(e.target.value),
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="balance-reason" className="text-xs">
                  Reason (required, recorded in the audit log)
                </Label>
                <Input
                  id="balance-reason"
                  value={editBalance.reason}
                  maxLength={500}
                  onChange={(e) =>
                    setEditBalance({
                      ...editBalance,
                      reason: e.target.value,
                    })
                  }
                  className="h-8 text-xs"
                />
              </div>

              <div className="rounded border bg-muted/30 p-2.5 text-right font-medium">
                Closing Balance:{" "}
                <span className="font-bold text-emerald-800 dark:text-emerald-400">
                  {(
                    editBalance.carriedForwardDays +
                    editBalance.accruedDays -
                    editBalance.usedDays
                  ).toFixed(1)}{" "}
                  days
                </span>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEditBalance(null)}
              disabled={saveBalance.isPending}
            >
              Cancel
            </Button>
            <Button
              onClick={() => editBalance && saveBalance.mutate(editBalance)}
              disabled={saveBalance.isPending || !editBalance?.reason.trim()}
            >
              {saveBalance.isPending ? "Saving..." : "Save Adjustments"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
