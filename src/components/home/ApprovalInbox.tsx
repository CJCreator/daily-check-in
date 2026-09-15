import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, CheckCheck, FileText } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Empty, Panel } from "@/components/home/HomeBits";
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
import { isFinalizingRole, requestsAwaiting } from "@/lib/approval";
import { batchDecideLeaveRequests, decideLeaveRequest } from "@/lib/approvals.functions";
import { chainsQuery, codesQuery, employeesQuery, meQuery, scopedRequestsQuery } from "@/lib/data";
import { ROLE_LABEL } from "@/lib/roles";

/** Pending requests waiting on this viewer, actionable inline with batch approvals. */
export function ApprovalInbox({ limit = 8 }: { limit?: number }) {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);

  const decide = useServerFn(decideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [rejectItem, setRejectItem] = useState<{ id: string; name: string; date: string } | null>(
    null,
  );
  const [rejectReason, setRejectReason] = useState("");

  const waiting = requestsAwaiting(requests, chains, me?.roles ?? [], me?.employee?.id);
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const nameById = new Map(employees.map((e) => [e.id, e.name]));

  // Pre-calculate date concurrency: count how many people requested the same date
  const dateCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { request } of waiting) {
      counts.set(request.date, (counts.get(request.date) ?? 0) + 1);
    }
    return counts;
  }, [waiting]);

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  const act = useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
    }) => decide({ data: input }),
    onSuccess: (result: any) => {
      refresh();
      setRejectItem(null);
      setRejectReason("");
      toast.success(result?.visible_status === "approved" ? "Approved." : "Decision recorded.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const batchAct = useMutation({
    mutationFn: async (requestIds: string[]) =>
      batchDecide({ data: { requestIds, action: "approve" } }),
    onSuccess: (result) => {
      refresh();
      setSelectedIds(new Set());
      setBatchModalOpen(false);
      toast.success(`Successfully approved ${result.count} request(s).`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function toggleSelect(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  function selectAllRoutine() {
    // Routine = no notes and no date conflict (count === 1)
    const routineIds = waiting
      .filter(({ request }) => !request.note && (dateCounts.get(request.date) ?? 0) <= 1)
      .map(({ request }) => request.id);
    setSelectedIds(new Set(routineIds));
  }

  const selectedList = waiting.filter(({ request }) => selectedIds.has(request.id));
  const hasSelectedConflicts = selectedList.some(
    ({ request }) => (dateCounts.get(request.date) ?? 0) > 1,
  );
  const hasSelectedNotes = selectedList.some(({ request }) => !!request.note);

  return (
    <>
      <Panel
        title="Waiting for you"
        action={
          <div className="flex items-center gap-2">
            {waiting.length > 1 && (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={selectAllRoutine}
                  className="h-7 text-xs text-muted-foreground hover:text-foreground"
                >
                  Select routine
                </Button>
                {selectedIds.size > 0 && (
                  <Button
                    size="sm"
                    onClick={() => setBatchModalOpen(true)}
                    className="h-7 text-xs gap-1"
                  >
                    <CheckCheck className="size-3.5" />
                    Approve ({selectedIds.size})
                  </Button>
                )}
              </>
            )}
            <span className="text-xs text-muted-foreground">{waiting.length} pending</span>
          </div>
        }
      >
        <ul className="divide-y">
          {waiting.slice(0, limit).map(({ request, stage }) => {
            const hasConflict = (dateCounts.get(request.date) ?? 0) > 1;
            const code = codeById.get(request.code_id);
            const isChecked = selectedIds.has(request.id);

            return (
              <li key={request.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0">
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleSelect(request.id)}
                  aria-label={`Select request for ${nameById.get(request.employee_id)}`}
                  className="size-3.5 rounded border-input cursor-pointer"
                />
                <span className="text-sm font-medium">
                  {nameById.get(request.employee_id) ?? "Employee"}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{request.date}</span>

                {code && (
                  <span
                    className="inline-flex min-w-9 justify-center rounded px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: code.color,
                      color: contrastText(code.color),
                    }}
                  >
                    {code.short_code}
                  </span>
                )}

                {hasConflict && (
                  <span
                    className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400"
                    title="Multiple team members requested time off on this date"
                  >
                    <AlertCircle className="size-3" />
                    Overlap
                  </span>
                )}

                {request.note && (
                  <span
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
                    title={request.note}
                  >
                    <FileText className="size-3" />
                    Note
                  </span>
                )}

                <span className="text-[11px] text-muted-foreground">
                  Stage {stage.stage_order} · {ROLE_LABEL[stage.approver_role]}
                  {isFinalizingRole(stage.approver_role) ? " · final" : " · passes on"}
                </span>

                <div className="ml-auto flex gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={act.isPending}
                    onClick={() =>
                      setRejectItem({
                        id: request.id,
                        name: nameById.get(request.employee_id) ?? "Employee",
                        date: request.date,
                      })
                    }
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ requestId: request.id, action: "approve" })}
                  >
                    Approve
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>

        {waiting.length === 0 && <Empty>Nothing is waiting for your decision.</Empty>}
        {waiting.length > limit && (
          <p className="pt-2 text-xs text-muted-foreground">
            {waiting.length - limit} more in Approvals.
          </p>
        )}
      </Panel>

      {/* Batch Approval Confirmation Dialog */}
      <Dialog open={batchModalOpen} onOpenChange={setBatchModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve {selectedIds.size} Requests</DialogTitle>
            <DialogDescription>
              Review the batch summary before approving all selected requests.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            {hasSelectedConflicts && (
              <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-300">
                <strong>Team Concurrency Warning:</strong> Some selected requests share the same
                date. Please verify adequate team coverage.
              </div>
            )}

            {hasSelectedNotes && (
              <div className="rounded border bg-muted/40 p-2.5 text-muted-foreground">
                <strong>Note attached:</strong> One or more requests include employee notes.
              </div>
            )}

            <div className="max-h-48 overflow-y-auto divide-y border rounded">
              {selectedList.map(({ request }) => (
                <div key={request.id} className="flex items-center justify-between p-2">
                  <span className="font-medium">{nameById.get(request.employee_id)}</span>
                  <span className="text-muted-foreground">{request.date}</span>
                </div>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setBatchModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={batchAct.isPending}
              onClick={() => batchAct.mutate(Array.from(selectedIds))}
            >
              Confirm Batch Approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Individual Rejection Accountability Dialog */}
      <Dialog open={!!rejectItem} onOpenChange={(open) => !open && setRejectItem(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">Reject Leave Request</DialogTitle>
            <DialogDescription>
              Rejecting {rejectItem?.name}'s request for {rejectItem?.date}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="reject-reason" className="text-xs">
              Reason for Rejection (required)
            </Label>
            <Input
              id="reject-reason"
              value={rejectReason}
              maxLength={250}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="E.g., Team deliverables conflict, insufficient notice"
              className="h-9 text-xs"
            />
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRejectItem(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={act.isPending || !rejectReason.trim()}
              onClick={() =>
                rejectItem &&
                act.mutate({
                  requestId: rejectItem.id,
                  action: "reject",
                  comment: rejectReason.trim(),
                })
              }
            >
              Confirm Rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
