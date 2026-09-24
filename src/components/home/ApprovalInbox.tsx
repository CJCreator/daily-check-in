import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  AlertTriangle,
  CheckCheck,
  CheckSquare,
  FileText,
  Square,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { StatusChip } from "@/components/StatusChip";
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
import {
  countMonthlyCodeRequests,
  hasCoverageConflict,
  isFinalizingRole,
  policyWarningAdvisory,
  requestsAwaiting,
  type CoverageConflictContext,
} from "@/lib/approval";

import {
  assessCoverageSeveritiesBatch,
  assessLeaveRiskBatch,
  batchDecideLeaveRequests,
  decideLeaveRequest,
} from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  employeesQuery,
  meQuery,
  policyWarningThresholdsQuery,
  scopedRequestsQuery,
} from "@/lib/data";

import { ROLE_LABEL } from "@/lib/roles";

/** Pending requests waiting on this viewer, actionable inline with bulk edit mode. */
export function ApprovalInbox({ limit = 8 }: { limit?: number }) {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: policyThresholds = [] } = useQuery(
    policyWarningThresholdsQuery,
  );

  const decide = useServerFn(decideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);

  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchRejectModalOpen, setBatchRejectModalOpen] = useState(false);
  const [batchRejectReason, setBatchRejectReason] = useState("");
  const [batchApproveComment, setBatchApproveComment] = useState("");
  const [rejectItem, setRejectItem] = useState<{
    id: string;
    name: string;
    date: string;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const waiting = requestsAwaiting(
    requests,
    chains,
    me?.roles ?? [],
    me?.employee?.id,
  );
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const nameById = new Map(employees.map((e) => [e.id, e.name]));

  const employeeTeamMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.team_id])),
    [employees],
  );
  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === "pending"),
    [requests],
  );
  const approvedLeaves = useMemo(
    () =>
      requests
        .filter((r) => r.status === "approved")
        .map((r) => ({ employee_id: r.employee_id, date: r.date })),
    [requests],
  );
  const coverageContext: CoverageConflictContext = useMemo(
    () => ({
      employeeTeamMap,
      pendingRequests,
      approvedLeaves,
    }),
    [employeeTeamMap, pendingRequests, approvedLeaves],
  );

  const employeeById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees],
  );

  // F59: advisory chip — counts approved+pending requests for the same code
  // in the same month and surfaces a warning when the threshold is exceeded.
  // Advisory only; never blocks a decision.
  function policyAdvisoryFor(request: {
    employee_id: string;
    code_id: string;
    date: string;
  }): string | null {
    const forCode = policyThresholds.filter(
      (t) => t.code_id === request.code_id,
    );
    if (forCode.length === 0) return null;
    const teamId = employeeById.get(request.employee_id)?.team_id ?? null;
    const scoped = teamId ? forCode.find((t) => t.team_id === teamId) : null;
    const rule = scoped ?? forCode.find((t) => t.team_id === null);
    const threshold = rule?.policy_warning_threshold ?? null;
    if (threshold == null) return null;

    const monthlyCount = countMonthlyCodeRequests(
      requests,
      request.employee_id,
      request.code_id,
      request.date.slice(0, 7),
    );
    const codeLabel = codeById.get(request.code_id)?.short_code ?? "leave";
    return policyWarningAdvisory({ codeLabel, monthlyCount, threshold });
  }

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
    queryClient.invalidateQueries({ queryKey: ["leave-risk-assessments"] });
    queryClient.invalidateQueries({ queryKey: ["coverage-severities"] });
  }

  const assessRiskFn = useServerFn(assessLeaveRiskBatch);
  const waitingIdsKey = waiting
    .map((w) => w.request.id)
    .sort()
    .join(",");
  const { data: riskAssessments = {} } = useQuery({
    queryKey: ["leave-risk-assessments", waitingIdsKey],
    enabled: waiting.some((w) => Boolean(w.request.note)),
    queryFn: async () => {
      const items = waiting
        .filter((w) => Boolean(w.request.note))
        .map((w) => ({
          id: w.request.id,
          note: w.request.note,
          code: codeById.get(w.request.code_id)?.short_code ?? null,
        }));
      return assessRiskFn({ data: items });
    },
    staleTime: 60_000,
  });

  const assessCoverageFn = useServerFn(assessCoverageSeveritiesBatch);
  const { data: coverageSeverities = {} } = useQuery({
    queryKey: ["coverage-severities", waitingIdsKey],
    enabled: waiting.some((w) =>
      hasCoverageConflict(w.request, coverageContext),
    ),
    queryFn: async () => {
      const items = waiting
        .filter((w) => hasCoverageConflict(w.request, coverageContext))
        .map((w) => {
          const emp = employeeById.get(w.request.employee_id);
          const teamId = emp?.team_id;
          const teamSize =
            employees.filter((e) => e.team_id === teamId).length || 1;
          const approvedOutCount = approvedLeaves.filter(
            (a) =>
              a.date === w.request.date &&
              employeeTeamMap.get(a.employee_id) === teamId,
          ).length;
          const pendingCount = pendingRequests.filter(
            (p) =>
              p.date === w.request.date &&
              employeeTeamMap.get(p.employee_id) === teamId,
          ).length;
          const day = parseInt(w.request.date.slice(8, 10), 10);
          const isMonthEnd = day >= 27;
          return {
            requestId: w.request.id,
            teamSize,
            approvedOutCount,
            pendingCount,
            isMonthEnd,
          };
        });
      return assessCoverageFn({ data: items });
    },
    staleTime: 60_000,
  });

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
      toast.success(
        result?.visible_status === "approved"
          ? "Approved."
          : "Decision recorded.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const batchAct = useMutation({
    mutationFn: async (input: {
      requestIds: string[];
      action: "approve" | "reject";
      comment?: string | null;
    }) => batchDecide({ data: input }),
    onSuccess: (result) => {
      refresh();
      setSelectedIds(new Set());
      setBatchModalOpen(false);
      setBatchRejectModalOpen(false);
      setBatchRejectReason("");
      setBatchApproveComment("");
      toast.success(
        result.action === "reject"
          ? `Successfully rejected ${result.count} request(s).`
          : `Successfully approved ${result.count} request(s).`,
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function toggleSelect(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  function selectAll() {
    setSelectedIds(new Set(waiting.map(({ request }) => request.id)));
  }

  function selectAllRoutine() {
    // Routine = no notes (or routine note assessed as safe), and no tight/critical coverage conflict
    const routineIds = waiting
      .filter(({ request }) => {
        const risk = riskAssessments[request.id];
        const hasUnsafeNote = request.note
          ? risk
            ? !risk.isRoutine
            : true
          : false;
        if (hasUnsafeNote) return false;

        const conflict = hasCoverageConflict(request, coverageContext);
        if (conflict) {
          const sev = coverageSeverities[request.id]?.severity;
          if (sev === "critical" || sev === "tight" || !sev) return false;
        }

        return true;
      })
      .map(({ request }) => request.id);
    setSelectedIds(new Set(routineIds));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  const selectedList = waiting.filter(({ request }) =>
    selectedIds.has(request.id),
  );
  const hasSelectedConflicts = selectedList.some(({ request }) =>
    hasCoverageConflict(request, coverageContext),
  );
  const hasSelectedNotes = selectedList.some(({ request }) => !!request.note);

  const displayedRequests = waiting.slice(0, limit);

  return (
    <>
      <Panel
        title="Waiting for you"
        action={
          <div className="flex items-center gap-2">
            {waiting.length > 0 && (
              <Button
                variant={bulkMode ? "secondary" : "outline"}
                size="sm"
                onClick={() => {
                  const next = !bulkMode;
                  setBulkMode(next);
                  if (!next) setSelectedIds(new Set());
                }}
                className="h-7 text-xs gap-1.5"
              >
                <CheckSquare className="size-3.5" />
                {bulkMode ? "Exit bulk mode" : "Bulk edit"}
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              {waiting.length} pending
            </span>
          </div>
        }
      >
        {/* Bulk Action Bar (when Bulk Edit Mode is Active) */}
        {bulkMode && waiting.length > 0 && (
          <div className="mb-3 rounded-md border border-primary/30 bg-primary/5 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  Bulk Edit Mode
                </span>
                <span className="text-muted-foreground">
                  ({selectedIds.size} of {waiting.length} selected)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={selectAll}
                  className="h-7 text-xs px-2"
                >
                  Select all
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={selectAllRoutine}
                  className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
                >
                  Select routine
                </Button>
                {selectedIds.size > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={deselectAll}
                    className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
                  >
                    Clear
                  </Button>
                )}
                <div className="h-4 w-px bg-border mx-1" />
                <Button
                  size="sm"
                  disabled={selectedIds.size === 0 || batchAct.isPending}
                  onClick={() => setBatchModalOpen(true)}
                  className="h-7 text-xs gap-1"
                >
                  <CheckCheck className="size-3.5" />
                  Approve ({selectedIds.size})
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={selectedIds.size === 0 || batchAct.isPending}
                  onClick={() => setBatchRejectModalOpen(true)}
                  className="h-7 text-xs gap-1"
                >
                  <XCircle className="size-3.5" />
                  Reject ({selectedIds.size})
                </Button>
              </div>
            </div>
          </div>
        )}

        <ul className="divide-y">
          {displayedRequests.map(({ request, stage, isStepIn }) => {
            const hasConflict = hasCoverageConflict(request, coverageContext);
            const code = codeById.get(request.code_id);
            const isChecked = selectedIds.has(request.id);
            const advisory = policyAdvisoryFor(request);

            return (
              <li
                key={request.id}
                className={`flex flex-wrap items-center gap-2 py-2 first:pt-0 transition-colors rounded px-1.5 ${
                  bulkMode && isChecked
                    ? "bg-primary/5 border border-primary/20"
                    : "hover:bg-muted/40"
                }`}
                onClick={(e) => {
                  // In bulk mode, clicking the item row toggles selection
                  if (
                    bulkMode &&
                    (e.target as HTMLElement).tagName !== "BUTTON"
                  ) {
                    toggleSelect(request.id);
                  }
                }}
              >
                {bulkMode ? (
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelect(request.id)}
                    aria-label={`Select request for ${nameById.get(request.employee_id)}`}
                    className="size-4 rounded border-input cursor-pointer accent-primary"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setBulkMode(true);
                      toggleSelect(request.id);
                    }}
                    title="Enter bulk edit mode"
                    className="text-muted-foreground/40 hover:text-foreground transition-colors p-0.5"
                  >
                    <Square className="size-3.5" />
                  </button>
                )}

                <span className="text-sm font-medium">
                  {nameById.get(request.employee_id) ?? "Employee"}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {request.date}
                </span>

                {code && (
                  <StatusChip code={code.short_code} status={code.short_code} />
                )}

                {isStepIn && (
                  <span className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400">
                    Step-in
                  </span>
                )}

                {hasConflict &&
                  (coverageSeverities[request.id]?.severity === "critical" ? (
                    <StatusChip
                      variant="destructive"
                      icon={<AlertCircle className="size-3" />}
                      label="Critical Coverage"
                      title="Severe team coverage risk: multiple teammates on the same team are out on this date"
                    />
                  ) : (
                    <StatusChip
                      variant="warning"
                      icon={<AlertCircle className="size-3" />}
                      label="Tight Coverage"
                      title="Tight team coverage: teammates are already approved or requesting leave on this date"
                    />
                  ))}

                {request.note &&
                  (riskAssessments[request.id]?.riskCategory === "escalate" ? (
                    <span
                      className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive"
                      title={request.note}
                    >
                      <AlertTriangle className="size-3" />
                      Note (Escalate)
                    </span>
                  ) : riskAssessments[request.id]?.riskCategory ===
                    "moderate" ? (
                    <span
                      className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400"
                      title={request.note}
                    >
                      <FileText className="size-3" />
                      Note (Review)
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
                      title={request.note}
                    >
                      <FileText className="size-3" />
                      Note{" "}
                      {riskAssessments[request.id]?.isRoutine
                        ? "(Routine)"
                        : ""}
                    </span>
                  ))}

                {advisory && (
                  <span
                    className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400"
                    title="Advisory only — this does not block your decision"
                  >
                    {advisory}
                  </span>
                )}

                <span className="text-[11px] text-muted-foreground">
                  Stage {stage.stage_order} — {ROLE_LABEL[stage.approver_role]}
                  {isFinalizingRole(stage.approver_role)
                    ? " (Final)"
                    : " (Passes on)"}
                </span>

                {!bulkMode && (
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
                      Reject request
                    </Button>
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() =>
                        act.mutate({ requestId: request.id, action: "approve" })
                      }
                    >
                      Approve request
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {waiting.length === 0 && (
          <Empty>
            No pending requests to review. When team members apply for leave,
            they will appear here.
          </Empty>
        )}
        {waiting.length > limit && (
          <p className="pt-2 text-xs text-muted-foreground">
            {waiting.length - limit} more pending in Approvals.
          </p>
        )}
      </Panel>

      {/* Bulk Approval Confirmation Dialog */}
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
                <strong>Team Concurrency Warning:</strong> Some selected
                requests share the same date. Please verify adequate team
                coverage.
              </div>
            )}

            {hasSelectedNotes && (
              <div className="rounded border bg-muted/40 p-2.5 text-muted-foreground">
                <strong>Note attached:</strong> One or more requests include
                employee notes.
              </div>
            )}

            <div className="max-h-48 overflow-y-auto divide-y border rounded">
              {selectedList.map(({ request }) => (
                <div
                  key={request.id}
                  className="flex items-center justify-between p-2"
                >
                  <span className="font-medium">
                    {nameById.get(request.employee_id)}
                  </span>
                  <span className="text-muted-foreground">{request.date}</span>
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <Label htmlFor="batch-approve-comment" className="text-xs">
                Optional Approval Comment
              </Label>
              <Input
                id="batch-approve-comment"
                value={batchApproveComment}
                maxLength={250}
                onChange={(e) => setBatchApproveComment(e.target.value)}
                placeholder="E.g., Approved across department"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBatchModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={batchAct.isPending}
              onClick={() =>
                batchAct.mutate({
                  requestIds: Array.from(selectedIds),
                  action: "approve",
                  comment: batchApproveComment.trim() || null,
                })
              }
            >
              Confirm Batch Approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Rejection Confirmation Dialog */}
      <Dialog
        open={batchRejectModalOpen}
        onOpenChange={setBatchRejectModalOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Reject {selectedIds.size} Requests
            </DialogTitle>
            <DialogDescription>
              Provide a reason for rejecting all selected leave requests. Each
              employee will be notified.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="max-h-40 overflow-y-auto divide-y border rounded">
              {selectedList.map(({ request }) => (
                <div
                  key={request.id}
                  className="flex items-center justify-between p-2"
                >
                  <span className="font-medium">
                    {nameById.get(request.employee_id)}
                  </span>
                  <span className="text-muted-foreground">{request.date}</span>
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <Label htmlFor="batch-reject-reason" className="text-xs">
                Reason for Rejection (required)
              </Label>
              <Input
                id="batch-reject-reason"
                value={batchRejectReason}
                maxLength={250}
                onChange={(e) => setBatchRejectReason(e.target.value)}
                placeholder="E.g., Operational coverage constraints / Q3 release freeze"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBatchRejectModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={batchAct.isPending || !batchRejectReason.trim()}
              onClick={() =>
                batchAct.mutate({
                  requestIds: Array.from(selectedIds),
                  action: "reject",
                  comment: batchRejectReason.trim(),
                })
              }
            >
              Confirm Bulk Rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Individual Rejection Accountability Dialog */}
      <Dialog
        open={!!rejectItem}
        onOpenChange={(open) => !open && setRejectItem(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Reject Leave Request
            </DialogTitle>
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRejectItem(null)}
            >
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
