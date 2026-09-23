import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCheck, CheckSquare, Inbox, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { RequestHistory } from "@/components/RequestHistory";
import { StagePanel } from "@/components/StagePanel";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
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
import {
  countMonthlyCodeRequests,
  hasCoverageConflict,
  isSkipLevelOverrider,
  pickChain,
  policyWarningAdvisory,
  requestsAwaiting,
  resolveVisibleStatus,
  type CoverageConflictContext,
} from "@/lib/approval";
import {
  batchDecideLeaveRequests,
  decideLeaveRequest,
  overrideLeaveRequest,
} from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  employeesQuery,
  managerLinksQuery,
  meQuery,
  policyWarningThresholdsQuery,
  rolesQuery,
  scopedRequestsQuery,
  teamsQuery,
} from "@/lib/data";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { describeStages, type StagePeople } from "@/lib/stage-view";

export const Route = createFileRoute("/_authenticated/approvals")({
  head: () => ({
    meta: [
      { title: "Approvals — Attendance Tracker" },
      {
        name: "description",
        content: "Review and sign off leave requests waiting at your stage.",
      },
      { property: "og:title", content: "Approvals" },
      {
        property: "og:description",
        content: "Leave requests waiting for your decision.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ApprovalsPage,
});

function ApprovalsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);
  const { data: managerLinks = [] } = useQuery(managerLinksQuery);
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: policyThresholds = [] } = useQuery(
    policyWarningThresholdsQuery,
  );
  const [open, setOpen] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchRejectModalOpen, setBatchRejectModalOpen] = useState(false);
  const [batchRejectReason, setBatchRejectReason] = useState("");
  const [batchApproveComment, setBatchApproveComment] = useState("");
  const [approveAllDialogOpen, setApproveAllDialogOpen] = useState(false);
  const [rejectDialogTarget, setRejectDialogTarget] = useState<{
    requestId: string;
    employeeName: string;
    date: string;
    isOverride?: boolean;
  } | null>(null);
  const [singleRejectReason, setSingleRejectReason] = useState("");

  const decide = useServerFn(decideLeaveRequest);
  const override = useServerFn(overrideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const employeeById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees],
  );
  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );
  const chainById = useMemo(
    () => new Map(chains.map((c) => [c.id, c])),
    [chains],
  );
  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const myEmployeeId = me?.employee?.id;

  const managedTeamIds = useMemo(
    () =>
      new Set(
        managerLinks
          .filter((l) => l.manager_employee_id === myEmployeeId)
          .map((l) => l.team_id),
      ),
    [managerLinks, myEmployeeId],
  );
  const leadTeamIds = useMemo(
    () =>
      new Set(
        teams
          .filter((t) => t.lead_employee_id === myEmployeeId)
          .map((t) => t.id),
      ),
    [teams, myEmployeeId],
  );

  const people: StagePeople = useMemo(() => {
    const rolesByUser = new Map<string, Role[]>();
    for (const r of roleRows) {
      const cur = rolesByUser.get(r.user_id) ?? [];
      cur.push(r.role);
      rolesByUser.set(r.user_id, cur);
    }
    return {
      employees: employees.map((e) => ({
        id: e.id,
        name: e.name,
        user_id: e.user_id,
        status: e.status,
        active: e.active,
      })),
      rolesByUser,
      teams: teams.map((t) => ({
        id: t.id,
        lead_employee_id: t.lead_employee_id,
      })),
      managerLinks: managerLinks.map((l) => ({
        manager_employee_id: l.manager_employee_id,
        team_id: l.team_id,
      })),
    };
  }, [employees, roleRows, teams, managerLinks]);

  function viewsFor(request: (typeof requests)[number]) {
    const employee = employeeById.get(request.employee_id);
    const chain =
      (request.chain_id ? chainById.get(request.chain_id) : null) ??
      pickChain(chains, request.code_id, employee?.team_id ?? null);
    return describeStages({
      stages: chain?.stages ?? [],
      events: request.events,
      currentStage: request.current_stage,
      status: request.status,
      stageEnteredAt: request.stage_entered_at,
      targetTeamId: employee?.team_id ?? null,
      people,
    });
  }

  const waiting = useMemo(() => {
    const rawWaiting = requestsAwaiting(requests, chains, roles, myEmployeeId);
    if (roles.includes("hr_admin")) return rawWaiting;

    // Filter by team ownership to match canActOnStage server-side authority
    return rawWaiting.filter(({ request, stage }) => {
      const targetEmp = employeeById.get(request.employee_id);
      if (!targetEmp?.team_id) return false;

      if (stage.approver_role === "manager") {
        return (
          roles.includes("manager") && managedTeamIds.has(targetEmp.team_id)
        );
      }
      if (stage.approver_role === "team_lead") {
        const isLead =
          roles.includes("team_lead") && leadTeamIds.has(targetEmp.team_id);
        const isManager =
          roles.includes("manager") && managedTeamIds.has(targetEmp.team_id);
        return isLead || isManager;
      }
      return false;
    });
  }, [
    requests,
    chains,
    roles,
    myEmployeeId,
    employeeById,
    managedTeamIds,
    leadTeamIds,
  ]);

  const waitingIds = new Set(waiting.map((w) => w.request.id));
  // People who list me as their skip-level manager — I can step in at any stage.
  const skipLevel = requests.filter(
    (r) =>
      r.status === "pending" &&
      !waitingIds.has(r.id) &&
      isSkipLevelOverrider(employeeById.get(r.employee_id), myEmployeeId),
  );
  const skipIds = new Set(skipLevel.map((r) => r.id));
  const others = requests.filter(
    (r) =>
      r.status === "pending" && !waitingIds.has(r.id) && !skipIds.has(r.id),
  );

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

  const act = useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
    }) =>
      decide({
        data: {
          requestId: input.requestId,
          action: input.action,
          comment: input.comment ?? (comment.trim() || null),
        },
      }),
    onMutate: async (input) => {
      const queryKey = ["requests", "scope"];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<any[]>(queryKey);
      if (previous) {
        queryClient.setQueryData(
          queryKey,
          previous.filter((r) => r.id !== input.requestId),
        );
      }
      setOpen(null);
      setComment("");
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
    },
    onSuccess: (result: any) => {
      toast.success(
        result?.visible_status === "approved"
          ? "Approved — the day now shows in its code colour."
          : "Decision recorded.",
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const actOverride = useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
    }) =>
      override({
        data: {
          requestId: input.requestId,
          action: input.action,
          comment: input.comment ?? (comment.trim() || null),
        },
      }),
    onMutate: async (input) => {
      const queryKey = ["requests", "scope"];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<any[]>(queryKey);
      if (previous) {
        queryClient.setQueryData(
          queryKey,
          previous.filter((r) => r.id !== input.requestId),
        );
      }
      setOpen(null);
      setComment("");
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
    },
    onSuccess: (result: any) => {
      toast.success(
        result?.visible_status === "approved"
          ? "Signed off as skip-level manager — the day now shows in its code colour."
          : "Rejected as skip-level manager.",
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const batchAct = useMutation({
    mutationFn: async (input: {
      requestIds: string[];
      action: "approve" | "reject";
      comment?: string | null;
    }) => batchDecide({ data: input }),
    onMutate: async (input) => {
      const queryKey = ["requests", "scope"];
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<any[]>(queryKey);
      if (previous) {
        const idSet = new Set(input.requestIds);
        queryClient.setQueryData(
          queryKey,
          previous.filter((r) => !idSet.has(r.id)),
        );
      }
      setSelectedIds(new Set());
      setBatchModalOpen(false);
      setBatchRejectModalOpen(false);
      setBatchRejectReason("");
      setBatchApproveComment("");
      return { previous, queryKey };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous && context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previous);
      }
      toast.error(e.message);
    },
    onSuccess: (result) => {
      toast.success(
        result.action === "reject"
          ? `Successfully rejected ${result.count} request(s).`
          : `Successfully approved ${result.count} request(s).`,
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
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
    const routineIds = waiting
      .filter(
        ({ request }) =>
          !request.note && !hasCoverageConflict(request, coverageContext),
      )
      .map(({ request }) => request.id);
    setSelectedIds(new Set(routineIds));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  function codeChip(codeId: string) {
    const code = codeById.get(codeId);
    if (!code) return null;
    return <StatusChip code={code.short_code} status={code.short_code} />;
  }

  // F59: leave_rules.policy_warning_threshold ("Nth WFH/OD day this month")
  // was collected and stored but never read anywhere. Advisory only —
  // never blocks a decision.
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

  const selectedList = waiting.filter(({ request }) =>
    selectedIds.has(request.id),
  );

  return (
    <AppShell title="Approvals">
      <p className="mb-4 text-xs text-muted-foreground">
        Leave requests follow the configured chain for the employee's team. If
        an approver is unavailable, the request escalates after the configured
        timeout.
      </p>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          Waiting for your decision
        </h2>
        {waiting.length > 0 && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={batchAct.isPending}
              onClick={() => setApproveAllDialogOpen(true)}
              className="h-7 text-xs gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-medium cursor-pointer"
            >
              <CheckCheck className="size-3.5" />
              Approve All ({waiting.length})
            </Button>
            <Button
              variant={bulkMode ? "secondary" : "outline"}
              size="sm"
              onClick={() => {
                const next = !bulkMode;
                setBulkMode(next);
                if (!next) setSelectedIds(new Set());
              }}
              className="h-7 text-xs gap-1.5 cursor-pointer"
            >
              <CheckSquare className="size-3.5" />
              {bulkMode ? "Exit selection" : "Select specific"}
            </Button>
          </div>
        )}
      </div>

      {/* Bulk Action Toolbar */}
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

      <div className="space-y-2.5">
        {waiting.map(({ request, stage, isStepIn }) => {
          const visible = resolveVisibleStatus(request.status, request.events);
          const expanded = open === request.id;
          const views = viewsFor(request);
          const isChecked = selectedIds.has(request.id);
          const hasConflict = hasCoverageConflict(request, coverageContext);
          const advisory = policyAdvisoryFor(request);
          return (
            <div
              key={request.id}
              {...(bulkMode
                ? {
                    role: "button" as const,
                    tabIndex: 0,
                    "aria-pressed": isChecked,
                    "aria-label": `Select request for ${nameById.get(request.employee_id) ?? "employee"} on ${request.date}`,
                    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleSelect(request.id);
                      }
                    },
                  }
                : {})}
              className={`rounded-md border p-3.5 text-card-foreground shadow-none transition-all duration-150 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none ${
                bulkMode && isChecked
                  ? "border-primary/40 bg-primary/5"
                  : "border-border bg-card"
              }`}
              onClick={(e) => {
                if (
                  bulkMode &&
                  (e.target as HTMLElement).tagName !== "BUTTON"
                ) {
                  toggleSelect(request.id);
                }
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                {bulkMode && (
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelect(request.id)}
                    aria-label={`Select request for ${nameById.get(request.employee_id)}`}
                    className="size-4 rounded border-input cursor-pointer accent-primary"
                  />
                )}
                <span className="font-medium text-foreground">
                  {nameById.get(request.employee_id) ?? "Employee"}
                </span>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {request.date}
                </span>
                {codeChip(request.code_id)}
                <StatusChip status={visible} />
                {isStepIn && (
                  <span className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                    Step-in
                  </span>
                )}
                {hasConflict && (
                  <span
                    className="inline-flex items-center rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive-text"
                    title="Another team member has pending or approved leave on this date"
                  >
                    Coverage Conflict
                  </span>
                )}
                {advisory && (
                  <span
                    className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400"
                    title="Advisory only — this does not block your decision"
                  >
                    {advisory}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  Step {stage.stage_order}: {ROLE_LABEL[stage.approver_role]}{" "}
                  review
                </span>
                {!bulkMode && (
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setOpen(expanded ? null : request.id)}
                    >
                      {expanded ? "Hide steps" : "View steps"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={act.isPending}
                      onClick={() => {
                        setRejectDialogTarget({
                          requestId: request.id,
                          employeeName:
                            nameById.get(request.employee_id) ?? "Employee",
                          date: request.date,
                        });
                        setSingleRejectReason("");
                      }}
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
              </div>
              {request.note && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {request.note}
                </p>
              )}
              <div className="mt-2">
                <StagePanel
                  views={views}
                  nameOf={(id) =>
                    id ? (nameById.get(id) ?? "Someone") : "System"
                  }
                  compact
                />
              </div>
              {expanded && (
                <div className="mt-3 space-y-2 border-t pt-3">
                  <StagePanel
                    views={views}
                    nameOf={(id) =>
                      id ? (nameById.get(id) ?? "Someone") : "System"
                    }
                  />
                  <RequestHistory
                    events={request.events}
                    nameOf={(id) =>
                      id ? (nameById.get(id) ?? "Someone") : "System"
                    }
                  />
                  <Input
                    value={comment}
                    maxLength={300}
                    placeholder="Comment (optional)"
                    className="h-8 text-xs"
                    onChange={(e) => setComment(e.target.value)}
                  />
                </div>
              )}
            </div>
          );
        })}
        {waiting.length === 0 && (
          <EmptyState
            icon={Inbox}
            heading="All caught up"
            subtext="No leave requests waiting for your decision. New requests from your team will appear here."
            className="rounded-md border border-dashed py-12"
          />
        )}
      </div>

      {/* Approve All Confirmation Dialog */}
      <Dialog
        open={approveAllDialogOpen}
        onOpenChange={setApproveAllDialogOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve {waiting.length} Requests?</DialogTitle>
            <DialogDescription>
              This will immediately sign off all {waiting.length} pending
              request{waiting.length !== 1 ? "s" : ""} in your queue. This
              action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setApproveAllDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={batchAct.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
              onClick={() => {
                batchAct.mutate({
                  requestIds: waiting.map((w) => w.request.id),
                  action: "approve",
                  comment: "Bulk automated sign-off",
                });
                setApproveAllDialogOpen(false);
              }}
            >
              Confirm &amp; Approve All
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Approval Dialog */}
      <Dialog open={batchModalOpen} onOpenChange={setBatchModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve {selectedIds.size} Requests</DialogTitle>
            <DialogDescription>
              Review the batch summary before approving all selected requests.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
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
              <Label
                htmlFor="approvals-batch-approve-comment"
                className="text-xs"
              >
                Optional Approval Comment
              </Label>
              <Input
                id="approvals-batch-approve-comment"
                value={batchApproveComment}
                maxLength={250}
                onChange={(e) => setBatchApproveComment(e.target.value)}
                placeholder="E.g., Approved by management"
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

      {/* Bulk Rejection Dialog */}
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
              Provide a reason for rejecting all selected leave requests.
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
              <Label
                htmlFor="approvals-batch-reject-reason"
                className="text-xs"
              >
                Reason for Rejection (required)
              </Label>
              <Input
                id="approvals-batch-reject-reason"
                value={batchRejectReason}
                maxLength={250}
                onChange={(e) => setBatchRejectReason(e.target.value)}
                placeholder="E.g., Team coverage conflict / Q3 freeze"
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

      {skipLevel.length > 0 && (
        <>
          <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
            Skip-level team members
          </h2>
          <p className="mb-2 text-xs text-muted-foreground">
            Team members listing you as their skip-level manager. You can step
            in to approve or reject at any stage.
          </p>
          <div className="space-y-2.5">
            {skipLevel.map((request) => (
              <div
                key={request.id}
                className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none transition-all duration-150"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {nameById.get(request.employee_id) ?? "Employee"}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {request.date}
                  </span>
                  {codeChip(request.code_id)}
                  <StatusChip
                    status={resolveVisibleStatus(
                      request.status,
                      request.events,
                    )}
                  />
                  <StatusChip status="skip_level_override" />
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={actOverride.isPending}
                      onClick={() => {
                        setRejectDialogTarget({
                          requestId: request.id,
                          employeeName:
                            nameById.get(request.employee_id) ?? "Employee",
                          date: request.date,
                          isOverride: true,
                        });
                        setSingleRejectReason("");
                      }}
                    >
                      Reject request
                    </Button>
                    <Button
                      size="sm"
                      disabled={actOverride.isPending}
                      onClick={() =>
                        actOverride.mutate({
                          requestId: request.id,
                          action: "approve",
                        })
                      }
                    >
                      Approve request
                    </Button>
                  </div>
                </div>
                {request.note && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    {request.note}
                  </p>
                )}
                <div className="mt-2">
                  <StagePanel
                    views={viewsFor(request)}
                    nameOf={(id) =>
                      id ? (nameById.get(id) ?? "Someone") : "System"
                    }
                    compact
                  />
                </div>
                <div className="mt-2">
                  <RequestHistory
                    events={request.events}
                    nameOf={(id) =>
                      id ? (nameById.get(id) ?? "Someone") : "System"
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {others.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold tracking-tight text-foreground">
            Other requests in progress
          </h2>
          <div className="space-y-2">
            {others.map((request) => (
              <div
                key={request.id}
                className="rounded-md border border-border bg-card p-3 text-card-foreground shadow-none"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {nameById.get(request.employee_id) ?? "Employee"}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {request.date}
                  </span>
                  {codeChip(request.code_id)}
                  <StatusChip
                    status={resolveVisibleStatus(
                      request.status,
                      request.events,
                    )}
                  />
                </div>
                <div className="mt-2">
                  <StagePanel
                    views={viewsFor(request)}
                    nameOf={(id) =>
                      id ? (nameById.get(id) ?? "Someone") : "System"
                    }
                    compact
                  />
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Single Rejection Dialog */}
      <Dialog
        open={Boolean(rejectDialogTarget)}
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            setRejectDialogTarget(null);
            setSingleRejectReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive-text">
              Reject Leave Request
            </DialogTitle>
            <DialogDescription>
              Provide a reason for rejecting the request for{" "}
              <span className="font-semibold text-foreground">
                {rejectDialogTarget?.employeeName}
              </span>{" "}
              on{" "}
              <span className="font-semibold text-foreground">
                {rejectDialogTarget?.date}
              </span>
              . A reason is required to record the decision.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="single-reject-reason" className="text-xs">
              Reason for Rejection (required)
            </Label>
            <Input
              id="single-reject-reason"
              value={singleRejectReason}
              maxLength={250}
              autoFocus
              onChange={(e) => setSingleRejectReason(e.target.value)}
              placeholder="E.g., Team coverage conflict / urgent project milestone"
              className="h-8 text-xs"
            />
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRejectDialogTarget(null);
                setSingleRejectReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={
                !singleRejectReason.trim() ||
                act.isPending ||
                actOverride.isPending
              }
              onClick={() => {
                if (!rejectDialogTarget) return;
                const reason = singleRejectReason.trim();
                if (rejectDialogTarget.isOverride) {
                  actOverride.mutate({
                    requestId: rejectDialogTarget.requestId,
                    action: "reject",
                    comment: reason,
                  });
                } else {
                  act.mutate({
                    requestId: rejectDialogTarget.requestId,
                    action: "reject",
                    comment: reason,
                  });
                }
                setRejectDialogTarget(null);
                setSingleRejectReason("");
              }}
            >
              Confirm Rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
