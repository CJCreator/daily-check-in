import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Calendar, History, Plus, Sparkles, Undo2, Zap } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { addDaysIso, getTodayInIst } from "@/lib/timezone";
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
import { AdaptiveLeaveSheet } from "@/components/leave/AdaptiveLeaveSheet";
import { contrastText } from "@/lib/attendance";
import { resolveVisibleStatus, type RequestEvent } from "@/lib/approval";
import {
  submitLeaveRequestRange,
  withdrawLeaveRequest,
} from "@/lib/approvals.functions";
import {
  codesQuery,
  employeesQuery,
  leaveBalancesQuery,
  meQuery,
  myRequestsQuery,
} from "@/lib/data";
import { isoDate } from "@/lib/month";
import { getStageSummary } from "@/lib/stage-view";

export const Route = createFileRoute("/_authenticated/requests")({
  head: () => ({
    meta: [
      { title: "My Requests — Attendance Tracker" },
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
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: balances = [] } = useQuery(leaveBalancesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));

  const [activeHistory, setActiveHistory] = useState<{
    id: string;
    date: string;
    events: RequestEvent[];
  } | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<
    Map<string, { timeoutId: any; cancelFn: () => void }>
  >(new Map());

  const withdraw = useServerFn(withdrawLeaveRequest);
  const applyRange = useServerFn(submitLeaveRequestRange);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );
  const leaveCodes = useMemo(
    () => codes.filter((c) => c.requires_approval && !c.archived),
    [codes],
  );

  const handleWithdrawWithUndo = (requestId: string) => {
    // 5-second deferred commit
    const timeoutId = setTimeout(async () => {
      try {
        await withdraw({ data: { requestId } });
        queryClient.invalidateQueries({ queryKey: ["requests"] });
        queryClient.invalidateQueries({ queryKey: ["entries"] });
        queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
        toast.success("Request withdrawn.");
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

  const handleQuickPreset = async (type: "tomorrow" | "friday" | "monday") => {
    const clCode = leaveCodes.find((c) => c.short_code === "CL");
    if (!clCode) {
      toast.error("Casual leave (CL) code not configured");
      return;
    }
    const today = getTodayInIst();
    const parts = today.split("-").map(Number);
    const y = parts[0] ?? 2026;
    const m = parts[1] ?? 1;
    const d = parts[2] ?? 1;
    const todayDate = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = todayDate.getUTCDay();

    let iso: string;
    if (type === "tomorrow") {
      iso = addDaysIso(today, 1);
    } else if (type === "friday") {
      const diff = dayOfWeek <= 5 ? 5 - dayOfWeek : 5 + 7 - dayOfWeek;
      iso = addDaysIso(today, diff === 0 ? 7 : diff);
    } else {
      const diff = (8 - dayOfWeek) % 7 || 7;
      iso = addDaysIso(today, diff);
    }

    try {
      const result: any = await applyRange({
        data: {
          startDate: iso,
          endDate: iso,
          codeId: clCode.id,
          note: `Automated 1-click leave (${type})`,
        },
      });
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });

      const createdId =
        result?.requestIds?.[0] ||
        result?.id ||
        (Array.isArray(result) ? result[0]?.id : null);
      if (createdId) {
        toast.success(`1-Click Leave request submitted for ${iso}! 🎉`, {
          action: {
            label: "Undo",
            onClick: () => handleWithdrawWithUndo(createdId),
          },
          duration: 6000,
        });
      } else {
        toast.success(`1-Click Leave request submitted for ${iso}! 🎉`);
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to submit leave");
    }
  };

  return (
    <AppShell
      title="My Requests"
      actions={
        <Button
          size="sm"
          onClick={() => setApplyOpen(true)}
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

      {/* Automated Quick-Leave Presets Deck */}
      <div className="mb-4 rounded-md border border-primary/20 bg-card p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-amber-500" />
            <span className="text-xs font-bold uppercase tracking-wider text-foreground">
              Automated 1-Click Leave Presets
            </span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            Zero-modal submission • 1 tap apply
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => handleQuickPreset("tomorrow")}
            className="flex items-center justify-between rounded-md border border-border/80 bg-background p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/40 cursor-pointer"
          >
            <div>
              <div className="text-xs font-semibold text-foreground">
                Tomorrow Off
              </div>
              <div className="text-[11px] text-muted-foreground">
                1-Day Casual Leave
              </div>
            </div>
            <Zap className="size-3.5 text-primary" />
          </button>

          <button
            type="button"
            onClick={() => handleQuickPreset("friday")}
            className="flex items-center justify-between rounded-md border border-border/80 bg-background p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/40 cursor-pointer"
          >
            <div>
              <div className="text-xs font-semibold text-foreground">
                This Friday Off
              </div>
              <div className="text-[11px] text-muted-foreground">
                Extend your upcoming weekend
              </div>
            </div>
            <Zap className="size-3.5 text-primary" />
          </button>

          <button
            type="button"
            onClick={() => handleQuickPreset("monday")}
            className="flex items-center justify-between rounded-md border border-border/80 bg-background p-3 text-left transition-all hover:border-primary/50 hover:bg-muted/40 cursor-pointer"
          >
            <div>
              <div className="text-xs font-semibold text-foreground">
                Next Monday Off
              </div>
              <div className="text-[11px] text-muted-foreground">
                Long weekend recharge
              </div>
            </div>
            <Zap className="size-3.5 text-primary" />
          </button>
        </div>
      </div>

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
            {requests.map((request) => {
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
                  key={request.id}
                  className="hover:bg-muted/30 transition-colors"
                >
                  <td className="px-3.5 py-3 tabular-nums font-medium text-foreground">
                    {request.date}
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
                            id: request.id,
                            date: request.date,
                            events: request.events,
                          })
                        }
                      >
                        <History className="size-3.5" />
                        View history
                      </Button>
                      {pendingWithdrawals.has(request.id) ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-[44px] sm:min-h-0 sm:h-7 text-xs text-amber-800 dark:text-amber-400 border-amber-500/40 gap-1 animate-pulse"
                          onClick={() =>
                            pendingWithdrawals.get(request.id)?.cancelFn()
                          }
                        >
                          <Undo2 className="size-3" /> Undo Withdrawal
                        </Button>
                      ) : request.status === "pending" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-[44px] sm:min-h-0 sm:h-7 text-xs"
                          onClick={() => handleWithdrawWithUndo(request.id)}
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

      {/* Adaptive Leave Application Sheet (<= 3 actions, presets, live balance preview) */}
      <AdaptiveLeaveSheet open={applyOpen} onOpenChange={setApplyOpen} />
    </AppShell>
  );
}
