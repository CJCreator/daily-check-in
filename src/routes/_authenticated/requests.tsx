import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Calendar, History, Plus, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { getTodayInIst } from "@/lib/timezone";
import { LeaveBalanceSummary } from "@/components/LeaveBalanceSummary";
import { RequestHistory } from "@/components/RequestHistory";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLeaveSheet } from "@/components/leave/useLeaveSheet";
import {
  formatDateRange,
  groupLeaveRequests,
  type LeaveRequestGroup,
} from "@/lib/attendance";
import { resolveVisibleStatus, type RequestEvent } from "@/lib/approval";
import { withdrawLeaveRequest } from "@/lib/approvals.functions";
import {
  codesQuery,
  employeesQuery,
  leaveBalancesQuery,
  meQuery,
  myRequestsQuery,
  type RequestWithEvents,
} from "@/lib/data";
import { getStageSummary } from "@/lib/stage-view";

export const Route = createFileRoute("/_authenticated/requests")({
  head: () => ({
    meta: [
      { title: "My Requests — CheckInDaily" },
      {
        name: "description",
        content:
          "Track the leave requests you have applied for and their sign-off history.",
      },
      { property: "og:title", content: "My Requests" },
      {
        property: "og:description",
        content: "Your leave requests and their approval history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RequestsPage,
});

function RequestsPage() {
  const queryClient = useQueryClient();
  const today = getTodayInIst();
  const meResult = useQuery(meQuery);
  const { data: me } = meResult;
  const employeeId = me?.employee?.id;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: balances = [] } = useQuery(leaveBalancesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const requestsResult = useQuery(myRequestsQuery(employeeId));
  const { data: requests = [] } = requestsResult;
  // The "none" employee key resolves to [] before `me` loads, so wait for both.
  const requestsQueryState = {
    data: requestsResult.data,
    isPending: meResult.isPending || requestsResult.isPending,
    isError: meResult.isError || requestsResult.isError,
    error: meResult.error ?? requestsResult.error,
    refetch: () => Promise.all([meResult.refetch(), requestsResult.refetch()]),
  };

  const [activeHistory, setActiveHistory] = useState<{
    id: string;
    date: string;
    events: RequestEvent[];
  } | null>(null);
  const { openLeaveSheet } = useLeaveSheet();
  const [pendingWithdrawals, setPendingWithdrawals] = useState<
    Map<string, { timeoutId: any; cancelFn: () => void }>
  >(new Map());

  const withdraw = useServerFn(withdrawLeaveRequest);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );
  const groups = useMemo(() => groupLeaveRequests(requests), [requests]);

  /** Withdraws every day of a grouped application, after a 5-second undo window. */
  const handleWithdrawWithUndo = (
    group: LeaveRequestGroup<RequestWithEvents>,
  ) => {
    const requestId = group.key;
    const timeoutId = setTimeout(async () => {
      try {
        let outcome: string | undefined;
        for (const id of group.ids) {
          const res = await withdraw({ data: { requestId: id } });
          outcome = res.outcome;
        }
        const res = { outcome };
        queryClient.invalidateQueries({ queryKey: ["requests"] });
        queryClient.invalidateQueries({ queryKey: ["entries"] });
        queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
        toast.success(
          res.outcome === "cancellation_requested"
            ? "Cancellation requested. An approver will decide."
            : "Request withdrawn.",
        );
      } catch (err: any) {
        toast.error(err.message || "Failed to withdraw request");
      } finally {
        setPendingWithdrawals((prev) => {
          const next = new Map(prev);
          next.delete(requestId);
          return next;
        });
      }
    }, 5000);

    const cancelFn = () => {
      clearTimeout(timeoutId);
      setPendingWithdrawals((prev) => {
        const next = new Map(prev);
        next.delete(requestId);
        return next;
      });
      toast.info("Withdrawal cancelled.");
    };

    setPendingWithdrawals((prev) => {
      const next = new Map(prev);
      next.set(requestId, { timeoutId, cancelFn });
      return next;
    });

    toast("Withdrawal scheduled. 5 seconds to undo.", {
      action: {
        label: "Undo",
        onClick: cancelFn,
      },
      duration: 5000,
    });
  };

  return (
    <AppShell
      title="My Requests"
      actions={
        <Button
          size="sm"
          onClick={() => openLeaveSheet()}
          className="gap-1.5 min-h-[44px] sm:min-h-0"
        >
          <Plus className="size-4" /> Apply for Leave
        </Button>
      }
    >
      <LeaveBalanceSummary
        balances={balances}
        codes={codes}
        year={Number(getTodayInIst().slice(0, 4))}
      />

      <QueryState query={requestsQueryState}>
        {() => (
          <DataTableFrame className="rounded-md border bg-card text-card-foreground">
            <table className="w-full text-xs">
              <thead className="bg-muted/60">
                <tr>
                  <th className="px-3.5 py-2.5 text-left font-medium text-foreground">
                    Date
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-medium text-foreground">
                    Leave type
                  </th>
                  <th className="px-3.5 py-2.5 text-left font-medium text-foreground">
                    Status &amp; Stage
                  </th>
                  <th className="px-3.5 py-2.5 text-right font-medium text-foreground">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {groups.map((group) => {
                  const request = group.requests[0]!;
                  const range = formatDateRange(group.startDate, group.endDate);
                  const code = codeById.get(request.code_id);
                  const visible = resolveVisibleStatus(
                    request.status,
                    request.events,
                  );
                  const stageSummary = getStageSummary(
                    request.events,
                    request.status,
                    {
                      nameOf: (id) =>
                        id ? (nameById.get(id) ?? "Someone") : "System",
                    },
                  );

                  return (
                    <tr
                      key={group.key}
                      className="hover:bg-muted/30 transition-colors"
                    >
                      <td className="px-3.5 py-3 tabular-nums font-medium text-foreground">
                        {range}
                        {group.days > 1 && (
                          <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                            {group.days} days
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-2">
                          {code && (
                            <StatusChip
                              code={code.short_code}
                              status={code.short_code}
                            />
                          )}
                          <span className="text-muted-foreground">
                            {code?.label}
                          </span>
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5">
                            <StatusChip status={visible} />
                            <span className="font-semibold text-foreground text-xs">
                              {request.status === "pending"
                                ? stageSummary
                                  ? `Pending: ${stageSummary}`
                                  : "Pending Review"
                                : request.status === "approved"
                                  ? "Approved"
                                  : request.status === "rejected"
                                    ? "Rejected"
                                    : request.status}
                            </span>
                          </div>
                          {request.status === "pending" && stageSummary && (
                            <div className="text-[11px] text-muted-foreground font-medium">
                              Workflow Step: {stageSummary}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-3.5 py-3 text-right">
                        <div className="flex justify-end items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-[44px] sm:min-h-0 sm:h-7 text-xs gap-1"
                            onClick={() =>
                              setActiveHistory({
                                id: group.key,
                                date: range,
                                events: request.events,
                              })
                            }
                          >
                            <History className="size-3.5" />
                            View history
                          </Button>
                          {pendingWithdrawals.has(group.key) ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-[44px] sm:min-h-0 sm:h-7 text-xs text-amber-800 dark:text-amber-400 border-amber-500/40 gap-1 animate-pulse"
                              onClick={() =>
                                pendingWithdrawals.get(group.key)?.cancelFn()
                              }
                            >
                              <Undo2 className="size-3" /> Undo Withdrawal
                            </Button>
                          ) : request.status === "pending" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-[44px] sm:min-h-0 sm:h-7 text-xs"
                              onClick={() => handleWithdrawWithUndo(group)}
                            >
                              Withdraw request
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {requests.length === 0 && (
                  <tr>
                    <td
                      className="px-3.5 py-8 text-center text-xs text-muted-foreground"
                      colSpan={4}
                    >
                      No leave requests submitted yet. Use the "Apply for Leave"
                      button above to request planned time off.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </DataTableFrame>
        )}
      </QueryState>

      {/* Audit History Modal */}
      <Dialog
        open={!!activeHistory}
        onOpenChange={(open) => !open && setActiveHistory(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Sign-off History — {activeHistory?.date}</DialogTitle>
            <DialogDescription>
              Complete event timeline and approver sign-offs for this request.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            {activeHistory && (
              <RequestHistory
                events={activeHistory.events}
                nameOf={(id) =>
                  id ? (nameById.get(id) ?? "Someone") : "System"
                }
              />
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveHistory(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
