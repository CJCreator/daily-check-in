import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Calendar, History, Plus } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { RequestHistory } from "@/components/RequestHistory";
import { StatusChip } from "@/components/StatusChip";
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
import { contrastText } from "@/lib/attendance";
import { resolveVisibleStatus, type RequestEvent } from "@/lib/approval";
import {
  runApprovalTimeouts,
  submitLeaveRequest,
  withdrawLeaveRequest,
} from "@/lib/approvals.functions";
import { codesQuery, employeesQuery, meQuery, myRequestsQuery } from "@/lib/data";
import { isoDate } from "@/lib/month";

export const Route = createFileRoute("/_authenticated/requests")({
  head: () => ({
    meta: [
      { title: "My Requests — Attendance Tracker" },
      {
        name: "description",
        content: "Track the leave requests you have applied for and their sign-off history.",
      },
      { property: "og:title", content: "My Requests" },
      { property: "og:description", content: "Your leave requests and their approval history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RequestsPage,
});

function RequestsPage() {
  const queryClient = useQueryClient();
  const today = isoDate(new Date());
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));

  const [activeHistory, setActiveHistory] = useState<{
    id: string;
    date: string;
    events: RequestEvent[];
  } | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [selectedCodeId, setSelectedCodeId] = useState<string>("");
  const [leaveNote, setLeaveNote] = useState("");

  const sweep = useServerFn(runApprovalTimeouts);
  const withdraw = useServerFn(withdrawLeaveRequest);
  const apply = useServerFn(submitLeaveRequest);

  useEffect(() => {
    sweep({})
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ["requests"] });
        queryClient.invalidateQueries({ queryKey: ["entries"] });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);
  const leaveCodes = useMemo(
    () => codes.filter((c) => c.requires_approval && !c.archived),
    [codes],
  );

  const cancel = useMutation({
    mutationFn: async (requestId: string) => withdraw({ data: { requestId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      toast.success("Request withdrawn");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const submitLeave = useMutation({
    mutationFn: async () => {
      if (!employeeId) throw new Error("No employee record linked to your account");
      if (!selectedCodeId) throw new Error("Please select a leave code");
      if (startDate > endDate) throw new Error("Start date cannot be after end date");

      const cur = new Date(startDate);
      const end = new Date(endDate);
      const dates: string[] = [];
      while (cur <= end) {
        dates.push(isoDate(cur));
        cur.setDate(cur.getDate() + 1);
      }

      for (const d of dates) {
        await apply({ data: { date: d, codeId: selectedCodeId, note: leaveNote.trim() || null } });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setApplyOpen(false);
      setLeaveNote("");
      toast.success("Leave request submitted for approval");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function getStageSummary(events: RequestEvent[], status: string): string {
    if (status === "withdrawn") return "Withdrawn by you";
    if (status === "rejected") {
      const rejectEvent = events.find((e) => e.action === "rejected");
      return rejectEvent?.comment ? `Rejected: ${rejectEvent.comment}` : "Rejected";
    }
    if (status === "approved") {
      const lastEvent = events.filter((e) => e.action === "approved").at(-1);
      return lastEvent?.actor_employee_id
        ? `Approved by ${nameById.get(lastEvent.actor_employee_id) ?? "manager"}`
        : "Approved";
    }
    // Pending status
    const approvalEvents = events.filter((e) => e.action === "approved");
    if (approvalEvents.length > 0) {
      const lastApprover = approvalEvents.at(-1);
      return `Signed off by ${nameById.get(lastApprover?.actor_employee_id ?? "") ?? "Lead"} • Awaiting next stage`;
    }
    return "Waiting for first sign-off";
  }

  return (
    <AppShell
      title="My Requests"
      actions={
        <Button
          size="sm"
          onClick={() => {
            setSelectedCodeId(leaveCodes[0]?.id ?? "");
            setApplyOpen(true);
          }}
          className="gap-1.5"
        >
          <Plus className="size-4" /> Apply for Leave
        </Button>
      }
    >
      <div className="overflow-hidden rounded-md border bg-card text-card-foreground">
        <table className="w-full text-xs">
          <thead className="bg-muted/60">
            <tr>
              <th className="px-3.5 py-2.5 text-left font-medium text-foreground">Date</th>
              <th className="px-3.5 py-2.5 text-left font-medium text-foreground">Leave type</th>
              <th className="px-3.5 py-2.5 text-left font-medium text-foreground">
                Status &amp; Stage
              </th>
              <th className="px-3.5 py-2.5 text-right font-medium text-foreground">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {requests.map((request) => {
              const code = codeById.get(request.code_id);
              const visible = resolveVisibleStatus(request.status, request.events);
              const stageSummary = getStageSummary(request.events, request.status);

              return (
                <tr key={request.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-3.5 py-3 tabular-nums font-medium text-foreground">
                    {request.date}
                  </td>
                  <td className="px-3.5 py-3">
                    <div className="flex items-center gap-2">
                      {code && <StatusChip code={code.short_code} status={code.short_code} />}
                      <span className="text-muted-foreground">{code?.label}</span>
                    </div>
                  </td>
                  <td className="px-3.5 py-3">
                    <div className="space-y-1">
                      <StatusChip status={visible} />
                      <div className="text-[11px] text-muted-foreground">{stageSummary}</div>
                    </div>
                  </td>
                  <td className="px-3.5 py-3 text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs gap-1"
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
                      {request.status === "pending" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          disabled={cancel.isPending}
                          onClick={() => cancel.mutate(request.id)}
                        >
                          Withdraw request
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {requests.length === 0 && (
              <tr>
                <td className="px-3.5 py-8 text-center text-xs text-muted-foreground" colSpan={4}>
                  No leave requests submitted yet. Use the "Apply for Leave" button above to request
                  planned time off.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Audit History Modal */}
      <Dialog open={!!activeHistory} onOpenChange={(open) => !open && setActiveHistory(null)}>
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
                nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setActiveHistory(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Apply For Leave Modal */}
      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calendar className="size-4" />
              Apply for Leave
            </DialogTitle>
            <DialogDescription>
              Submit an attendance exception or leave request for managerial approval.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="req-start-date" className="text-xs">
                  Start Date
                </Label>
                <Input
                  id="req-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="req-end-date" className="text-xs">
                  End Date
                </Label>
                <Input
                  id="req-end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Leave Type</Label>
              <div className="grid grid-cols-2 gap-2">
                {leaveCodes.map((code) => (
                  <button
                    key={code.id}
                    type="button"
                    onClick={() => setSelectedCodeId(code.id)}
                    className={`flex items-center justify-between rounded-md border p-2 text-left text-xs transition-colors ${
                      selectedCodeId === code.id
                        ? "border-primary bg-primary/5 font-semibold"
                        : "hover:bg-accent"
                    }`}
                  >
                    <span>{code.label}</span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                      style={{ backgroundColor: code.color, color: "#fff" }}
                    >
                      {code.short_code}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="req-note" className="text-xs">
                Reason / Note (optional)
              </Label>
              <Input
                id="req-note"
                maxLength={200}
                value={leaveNote}
                onChange={(e) => setLeaveNote(e.target.value)}
                placeholder="E.g., Doctor appointment or family travel"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={submitLeave.isPending || !selectedCodeId}
              onClick={() => submitLeave.mutate()}
            >
              Submit Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
