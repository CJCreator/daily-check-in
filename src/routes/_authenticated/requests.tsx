import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { History, Plus, Undo2 } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { QueryState } from "@/components/QueryState";
import { getTodayInIst } from "@/lib/timezone";
import { LeaveBalanceSummary } from "@/components/LeaveBalanceSummary";
import { RequestHistory } from "@/components/RequestHistory";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { DataTableFrame } from "@/components/ui/data-table-frame";
import { ListCard, ResponsiveList } from "@/components/ui/responsive-list";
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
  myLeaveBalancesQuery,
  meQuery,
  myRequestsQuery,
  ownCompOffCreditsQuery,
  type RequestWithEvents,
} from "@/lib/data";
import { getStageSummary } from "@/lib/stage-view";
import { createPendingStore } from "@/lib/pending-store";

/** A withdrawal that is scheduled or running; `requestIds` shrinks as each one is withdrawn. */
interface PendingWithdrawal {
  id: string;
  requestIds: string[];
}

/** Durable record so a withdrawal inside its undo window survives a page close. */
const pendingWithdrawalStores = createPendingStore<PendingWithdrawal>(
  "checkindaily.pendingWithdrawals.v1",
);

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
  const meResult = useQuery(meQuery);
  const { data: me } = meResult;
  const employeeId = me?.employee?.id;
  const userId = me?.userId ?? null;
  // Records are read and written for the signed-in user only; no user, no persistence.
  const pendingWithdrawalStore = useMemo(
    () => pendingWithdrawalStores.forUser(userId),
    [userId],
  );
  const { data: codes = [] } = useQuery(codesQuery);
  // UIS-03: "Your leave balance" is the signed-in employee's rows only, not every row HR can read.
  const { data: balances = [] } = useQuery(myLeaveBalancesQuery(employeeId));
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: compOffCredits = [] } = useQuery({
    ...ownCompOffCreditsQuery(employeeId),
    enabled: !!employeeId,
  });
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
    Map<
      string,
      { timeoutId: ReturnType<typeof setTimeout>; cancelFn: () => void }
    >
  >(new Map());

  const withdraw = useServerFn(withdrawLeaveRequest);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );
  const groups = useMemo(() => groupLeaveRequests(requests), [requests]);

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [tableScrollTop, setTableScrollTop] = useState(0);
  const [tableViewportHeight, setTableViewportHeight] = useState(600);

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el) return;
    setTableViewportHeight(el.clientHeight || 600);

    let frameId: number | null = null;
    const onScroll = () => {
      if (frameId !== null) return;
      frameId = requestAnimationFrame(() => {
        frameId = null;
        setTableScrollTop(el.scrollTop);
      });
    };

    const onResize = () => {
      setTableViewportHeight(el.clientHeight || 600);
    };
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    if (observer) {
      observer.observe(el);
    } else {
      window.addEventListener("resize", onResize);
    }

    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (observer) {
        observer.disconnect();
      } else {
        window.removeEventListener("resize", onResize);
      }
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
  }, []);

  const ROW_HEIGHT = 56;
  const OVERSCAN = 10;
  const totalRows = groups.length;
  const startIndex = Math.max(
    0,
    Math.floor(tableScrollTop / ROW_HEIGHT) - OVERSCAN,
  );
  const endIndex = Math.min(
    totalRows,
    Math.ceil((tableScrollTop + tableViewportHeight) / ROW_HEIGHT) + OVERSCAN,
  );
  const topSpacerHeight = startIndex * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (totalRows - endIndex) * ROW_HEIGHT);

  const visibleRows = useMemo(() => {
    return groups.slice(startIndex, endIndex);
  }, [groups, startIndex, endIndex]);

  // Withdrawals inside their undo window (timeoutId set) or running (timeoutId null).
  const activeWithdrawalsRef = useRef<
    Map<
      string,
      {
        timeoutId: ReturnType<typeof setTimeout> | null;
        record: PendingWithdrawal;
      }
    >
  >(new Map());

  /** Sends the withdrawals in a record; the durable record shrinks as each one succeeds. */
  const runWithdrawal = async (record: PendingWithdrawal) => {
    activeWithdrawalsRef.current.set(record.id, { timeoutId: null, record });
    try {
      let outcome: string | undefined;
      for (let i = 0; i < record.requestIds.length; i++) {
        const res = await withdraw({
          data: { requestId: record.requestIds[i]! },
        });
        outcome = res.outcome;
        const rest = record.requestIds.slice(i + 1);
        if (rest.length > 0) {
          pendingWithdrawalStore.put({ id: record.id, requestIds: rest });
        } else {
          pendingWithdrawalStore.remove(record.id);
        }
      }
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
      toast.success(
        outcome === "cancellation_requested"
          ? "Cancellation requested. An approver will decide."
          : "Request withdrawn.",
      );
    } catch (err: unknown) {
      toast.error(
        (err instanceof Error && err.message) || "Failed to withdraw request",
      );
    } finally {
      pendingWithdrawalStore.remove(record.id);
      activeWithdrawalsRef.current.delete(record.id);
      setPendingWithdrawals((prev) => {
        const next = new Map(prev);
        next.delete(record.id);
        return next;
      });
    }
  };

  /** Withdraws every day of a grouped application, after a 5-second undo window. */
  const handleWithdrawWithUndo = (
    group: LeaveRequestGroup<RequestWithEvents>,
  ) => {
    const record: PendingWithdrawal = {
      id: group.key,
      requestIds: [...group.ids],
    };
    const timeoutId = setTimeout(() => {
      void runWithdrawal(record);
    }, 5000);
    activeWithdrawalsRef.current.set(record.id, { timeoutId, record });
    pendingWithdrawalStore.put(record);

    const cancelFn = () => {
      clearTimeout(timeoutId);
      activeWithdrawalsRef.current.delete(record.id);
      pendingWithdrawalStore.remove(record.id);
      setPendingWithdrawals((prev) => {
        const next = new Map(prev);
        next.delete(record.id);
        return next;
      });
      toast.info("Withdrawal cancelled.");
    };

    setPendingWithdrawals((prev) => {
      const next = new Map(prev);
      next.set(record.id, { timeoutId, cancelFn });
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

  // Latest handlers for the mount-only effect below.
  const lifecycleRef = useRef({
    replay: () => {},
    flush: () => {},
  });
  useEffect(() => {
    lifecycleRef.current = {
      // Withdrawals whose page closed before the undo window ended.
      replay: () => {
        for (const record of pendingWithdrawalStore.list()) {
          if (!activeWithdrawalsRef.current.has(record.id)) {
            void runWithdrawal(record);
          }
        }
      },
      // Unload: send scheduled withdrawals now; the durable record covers a fetch that never finishes.
      flush: () => {
        for (const entry of Array.from(activeWithdrawalsRef.current.values())) {
          if (entry.timeoutId === null) continue;
          clearTimeout(entry.timeoutId);
          void runWithdrawal(entry.record);
        }
      },
    };
  });

  // Re-runs when the user id becomes known so a record left by this user replays.
  useEffect(() => {
    lifecycleRef.current.replay();
    const onBeforeUnload = () => lifecycleRef.current.flush();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [pendingWithdrawalStore]);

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
        employeeId={employeeId ?? null}
        codes={codes}
        year={Number(getTodayInIst().slice(0, 4))}
        compOffCredits={compOffCredits}
      />

      <QueryState query={requestsQueryState}>
        {() => (
          <ResponsiveList
            cards={
              groups.length === 0 ? (
                <ListCard className="py-8 text-center text-xs text-muted-foreground">
                  No leave requests submitted yet. Use the "Apply for Leave"
                  button above to request planned time off.
                </ListCard>
              ) : (
                groups.map((group) => {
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
                    <ListCard key={group.key}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium tabular-nums text-foreground">
                          {range}
                          {group.days > 1 && (
                            <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                              {group.days} days
                            </span>
                          )}
                        </span>
                        {code && (
                          <StatusChip
                            code={code.short_code}
                            status={code.short_code}
                          />
                        )}
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        {code?.label}
                      </div>
                      <div className="mt-2 flex items-center gap-1.5 text-xs">
                        <StatusChip status={visible} />
                        <span className="font-semibold text-foreground">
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
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-[44px] gap-1 text-xs"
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
                            className="min-h-[44px] gap-1 border-amber-500/40 text-xs text-amber-800 dark:text-amber-400"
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
                            className="min-h-[44px] text-xs"
                            onClick={() => handleWithdrawWithUndo(group)}
                          >
                            Withdraw request
                          </Button>
                        ) : null}
                      </div>
                    </ListCard>
                  );
                })
              )
            }
            table={
              <DataTableFrame className="rounded-md border bg-card text-card-foreground">
                <div
                  ref={tableContainerRef}
                  className="max-h-[70vh] overflow-auto"
                >
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 z-10 bg-muted text-xs">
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
                      {topSpacerHeight > 0 && (
                        <tr
                          aria-hidden="true"
                          style={{ height: `${topSpacerHeight}px` }}
                          className="pointer-events-none"
                        >
                          <td
                            colSpan={4}
                            style={{
                              height: `${topSpacerHeight}px`,
                              padding: 0,
                              border: 0,
                            }}
                          />
                        </tr>
                      )}
                      {visibleRows.map((group) => {
                        const request = group.requests[0]!;
                        const range = formatDateRange(
                          group.startDate,
                          group.endDate,
                        );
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
                                {request.status === "pending" &&
                                  stageSummary && (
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
                                      pendingWithdrawals
                                        .get(group.key)
                                        ?.cancelFn()
                                    }
                                  >
                                    <Undo2 className="size-3" /> Undo Withdrawal
                                  </Button>
                                ) : request.status === "pending" ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="min-h-[44px] sm:min-h-0 sm:h-7 text-xs"
                                    onClick={() =>
                                      handleWithdrawWithUndo(group)
                                    }
                                  >
                                    Withdraw request
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {bottomSpacerHeight > 0 && (
                        <tr
                          aria-hidden="true"
                          style={{ height: `${bottomSpacerHeight}px` }}
                          className="pointer-events-none"
                        >
                          <td
                            colSpan={4}
                            style={{
                              height: `${bottomSpacerHeight}px`,
                              padding: 0,
                              border: 0,
                            }}
                          />
                        </tr>
                      )}
                      {groups.length === 0 && (
                        <tr>
                          <td
                            className="px-3.5 py-8 text-center text-xs text-muted-foreground"
                            colSpan={4}
                          >
                            No leave requests submitted yet. Use the "Apply for
                            Leave" button above to request planned time off.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </DataTableFrame>
            }
          />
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
