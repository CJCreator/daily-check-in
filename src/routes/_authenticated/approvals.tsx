import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CheckCheck,
  CheckSquare,
  Inbox,
  Undo2,
} from "lucide-react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import {
  isSkipLevelOverrider,
  pickChain,
  policyWarningAdvisory,
  requestsAwaiting,
  resolveVisibleStatus,
} from "@/lib/approval";
import { canActorActOnStage } from "@/lib/approval-authority";
import {
  batchDecideLeaveRequests,
  decideLeaveCancellation,
  decideLeaveRequest,
  overrideLeaveRequest,
} from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  employeesQuery,
  managerLinksQuery,
  meQuery,
  pendingCompOffCreditsQuery,
  policyWarningThresholdsQuery,
  rolesQuery,
  scopedRequestsQuery,
  teamsQuery,
} from "@/lib/data";
import { approveCompOffCredit } from "@/lib/leave-balance.functions";
import { holdsAtLeast } from "@/lib/permissions";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { describeStages, type StagePeople } from "@/lib/stage-view";
import { cn } from "@/lib/utils";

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
  // ?request=<id> opens and highlights that request (deep link from Home).
  validateSearch: (search: Record<string, unknown>) =>
    typeof search["request"] === "string" && search["request"]
      ? { request: search["request"] }
      : {},
  component: ApprovalsPage,
});

const REJECTION_PRESET_REASONS = [
  "Team coverage conflict",
  "Project milestone crunch",
  "Insufficient leave balance",
  "Short notice / policy non-compliance",
  "Other",
] as const;

interface DeferredCommit {
  requestId: string;
  isOverride: boolean;
  requestData: any;
  empName: string;
  date: string;
  comment?: string | null | undefined;
  timeoutId: ReturnType<typeof setTimeout>;
}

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
  // Comp-off approval is HR only (leave.balance.adjust, org scope). The page checks the same roles it uses for approvals.
  const canApproveCompOff = holdsAtLeast(
    me?.roles ?? [],
    "leave.balance.adjust",
    "org",
  );
  const {
    data: pendingCredits = [],
    isLoading: creditsLoading,
    isError: creditsError,
  } = useQuery({ ...pendingCompOffCreditsQuery, enabled: canApproveCompOff });

  const { request: deepLinkRequestId } = Route.useSearch();
  const [open, setOpen] = useState<string | null>(deepLinkRequestId ?? null);
  const [comment, setComment] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchApproveComment, setBatchApproveComment] = useState("");
  const [approveAllDialogOpen, setApproveAllDialogOpen] = useState(false);

  // Rejection dialog state
  const [rejectDialogTarget, setRejectDialogTarget] = useState<{
    requestId: string;
    employeeName: string;
    date: string;
    isOverride?: boolean;
    isCancellation?: boolean;
  } | null>(null);
  const [selectedPresetReason, setSelectedPresetReason] = useState<string>(
    REJECTION_PRESET_REASONS[0],
  );
  const [singleRejectReason, setSingleRejectReason] = useState("");

  // Keyboard navigation & focus state
  const [focusedIndex, setFocusedIndex] = useState(0);

  // Deferred 5-second undo state
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const deferredCommitsRef = useRef<Map<string, DeferredCommit>>(new Map());

  const decide = useServerFn(decideLeaveRequest);
  const override = useServerFn(overrideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);
  const decideCancel = useServerFn(decideLeaveCancellation);
  const approveCredit = useServerFn(approveCompOffCredit);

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

  // Memoized stage descriptions for each request to avoid recomputing on render
  const viewsMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const r of requests) {
      const employee = employeeById.get(r.employee_id);
      const chain =
        (r.chain_id ? chainById.get(r.chain_id) : null) ??
        pickChain(chains, r.code_id, employee?.team_id ?? null);
      map.set(
        r.id,
        describeStages({
          stages: chain?.stages ?? [],
          events: r.events,
          currentStage: r.current_stage,
          status: r.status,
          stageEnteredAt: r.stage_entered_at,
          targetTeamId: employee?.team_id ?? null,
          people,
        }),
      );
    }
    return map;
  }, [requests, employeeById, chainById, chains, people]);

  const viewsFor = useCallback(
    (request: (typeof requests)[number]) => {
      return viewsMap.get(request.id) ?? [];
    },
    [viewsMap],
  );

  // Pre-indexed coverage conflicts: teamId|date -> Set of employeeIds with leaves/requests
  const employeeTeamMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e.team_id])),
    [employees],
  );

  const teamDateLeavesMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const r of requests) {
      if (r.status !== "pending" && r.status !== "approved") continue;
      const teamId = employeeTeamMap.get(r.employee_id);
      if (!teamId) continue;
      const key = `${teamId}|${r.date}`;
      let set = map.get(key);
      if (!set) {
        set = new Set<string>();
        map.set(key, set);
      }
      set.add(r.employee_id);
    }
    return map;
  }, [requests, employeeTeamMap]);

  const checkCoverageConflict = useCallback(
    (req: { employee_id: string; date: string }) => {
      const teamId = employeeTeamMap.get(req.employee_id);
      if (!teamId) return false;
      const key = `${teamId}|${req.date}`;
      const emps = teamDateLeavesMap.get(key);
      if (!emps || emps.size <= 1) return false;
      for (const empId of emps) {
        if (empId !== req.employee_id) return true;
      }
      return false;
    },
    [employeeTeamMap, teamDateLeavesMap],
  );

  // Pre-indexed monthly code counts for policy advisory warnings
  const monthlyCodeCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of requests) {
      if (r.status !== "pending" && r.status !== "approved") continue;
      const monthKey = r.date.slice(0, 7);
      const key = `${r.employee_id}|${r.code_id}|${monthKey}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [requests]);

  const policyAdvisoryFor = useCallback(
    (request: { employee_id: string; code_id: string; date: string }) => {
      const forCode = policyThresholds.filter(
        (t) => t.code_id === request.code_id,
      );
      if (forCode.length === 0) return null;
      const teamId = employeeById.get(request.employee_id)?.team_id ?? null;
      const scoped = teamId ? forCode.find((t) => t.team_id === teamId) : null;
      const rule = scoped ?? forCode.find((t) => t.team_id === null);
      const threshold = rule?.policy_warning_threshold ?? null;
      if (threshold == null) return null;

      const monthKey = request.date.slice(0, 7);
      const monthlyCount =
        monthlyCodeCountMap.get(
          `${request.employee_id}|${request.code_id}|${monthKey}`,
        ) ?? 0;
      const codeLabel = codeById.get(request.code_id)?.short_code ?? "leave";
      return policyWarningAdvisory({ codeLabel, monthlyCount, threshold });
    },
    [policyThresholds, employeeById, monthlyCodeCountMap, codeById],
  );

  const waiting = useMemo(() => {
    const rawWaiting = requestsAwaiting(requests, chains, roles, myEmployeeId);

    return rawWaiting.filter(({ request, stage }) => {
      const targetTeamId =
        employeeById.get(request.employee_id)?.team_id ?? null;
      return canActorActOnStage(
        stage,
        { employeeId: myEmployeeId ?? "", roles },
        {
          targetTeamId,
          isTeamLeadOfTeam: targetTeamId
            ? leadTeamIds.has(targetTeamId)
            : false,
          isManagerOfTeam: targetTeamId
            ? managedTeamIds.has(targetTeamId)
            : false,
        },
      );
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

  // Filter out any items currently in deferred-commit undo window
  const visibleWaiting = useMemo(() => {
    return waiting.filter(({ request }) => !hiddenIds.has(request.id));
  }, [waiting, hiddenIds]);

  const waitingIds = useMemo(
    () => new Set(waiting.map((w) => w.request.id)),
    [waiting],
  );

  // Open cancellations on approved leave. Same reach as the server check: anyone who could act on a
  // stage of the request's chain, or HR when the chain has no stages. The requester cannot decide.
  const openCancellations = useMemo(() => {
    const isHr = holdsAtLeast(roles, "request.approve", "org");
    const actor = { employeeId: myEmployeeId ?? "", roles };
    return requests.filter((r) => {
      if (r.status !== "approved" || !r.cancellation_requested_at) return false;
      if (myEmployeeId && r.employee_id === myEmployeeId) return false;
      const stages =
        (r.chain_id ? chainById.get(r.chain_id)?.stages : null) ?? [];
      if (stages.length === 0) return isHr;
      const targetTeamId = employeeById.get(r.employee_id)?.team_id ?? null;
      const topology = {
        targetTeamId,
        isTeamLeadOfTeam: targetTeamId ? leadTeamIds.has(targetTeamId) : false,
        isManagerOfTeam: targetTeamId
          ? managedTeamIds.has(targetTeamId)
          : false,
      };
      return stages.some((stage) => canActorActOnStage(stage, actor, topology));
    });
  }, [
    requests,
    roles,
    myEmployeeId,
    chainById,
    employeeById,
    leadTeamIds,
    managedTeamIds,
  ]);

  const skipLevel = useMemo(() => {
    return requests.filter(
      (r) =>
        r.status === "pending" &&
        r.request_kind !== "regularization" &&
        !waitingIds.has(r.id) &&
        !hiddenIds.has(r.id) &&
        isSkipLevelOverrider(employeeById.get(r.employee_id), myEmployeeId),
    );
  }, [requests, waitingIds, hiddenIds, employeeById, myEmployeeId]);

  const skipIds = useMemo(
    () => new Set(skipLevel.map((r) => r.id)),
    [skipLevel],
  );

  const others = useMemo(() => {
    return requests.filter(
      (r) =>
        r.status === "pending" &&
        !waitingIds.has(r.id) &&
        !skipIds.has(r.id) &&
        !hiddenIds.has(r.id),
    );
  }, [requests, waitingIds, skipIds, hiddenIds]);

  // Flush all pending deferred commits to the server immediately
  const flushAllPendingCommits = useCallback(async () => {
    const commits = Array.from(deferredCommitsRef.current.values());
    if (commits.length === 0) return;
    deferredCommitsRef.current.clear();

    for (const item of commits) {
      clearTimeout(item.timeoutId);
      try {
        if (item.isOverride) {
          await override({
            data: {
              requestId: item.requestId,
              action: "approve",
              comment: item.comment ?? null,
            },
          });
        } else {
          await decide({
            data: {
              requestId: item.requestId,
              action: "approve",
              comment: item.comment ?? null,
            },
          });
        }
      } catch (err: any) {
        // Rollback item on failure and offer retry
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(item.requestId);
          return next;
        });
        toast.error(`Approval failed: ${err.message}`, {
          action: {
            label: "Retry",
            onClick: () => {
              act.mutate({ requestId: item.requestId, action: "approve" });
            },
          },
        });
      }
    }
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }, [decide, override, queryClient]);

  // Deep link: expand and scroll to the requested item once it is in the list.
  const deepLinkVisible = visibleWaiting.some(
    ({ request }) => request.id === deepLinkRequestId,
  );
  useEffect(() => {
    if (!deepLinkRequestId || !deepLinkVisible) return;
    setOpen(deepLinkRequestId);
    document
      .getElementById(`approval-${deepLinkRequestId}`)
      ?.scrollIntoView({ block: "center" });
  }, [deepLinkRequestId, deepLinkVisible]);

  // Commit on unmount / navigation
  useEffect(() => {
    const onBeforeUnload = () => {
      flushAllPendingCommits();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushAllPendingCommits();
    };
  }, [flushAllPendingCommits]);

  // Execute a single commit after 5s or on deferred commit expiry
  const executeDeferredCommit = useCallback(
    async (item: DeferredCommit) => {
      deferredCommitsRef.current.delete(item.requestId);
      try {
        if (item.isOverride) {
          await override({
            data: {
              requestId: item.requestId,
              action: "approve",
              comment: item.comment ?? null,
            },
          });
        } else {
          await decide({
            data: {
              requestId: item.requestId,
              action: "approve",
              comment: item.comment ?? null,
            },
          });
        }
        queryClient.invalidateQueries({ queryKey: ["requests"] });
        queryClient.invalidateQueries({ queryKey: ["entries"] });
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      } catch (err: any) {
        // Rollback row on failure and offer retry
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(item.requestId);
          return next;
        });
        toast.error(`Approval failed for ${item.empName}: ${err.message}`, {
          action: {
            label: "Retry",
            onClick: () => {
              act.mutate({ requestId: item.requestId, action: "approve" });
            },
          },
        });
      }
    },
    [decide, override, queryClient],
  );

  // 1-action approve with 5-second deferred Undo
  const handleApproveWithDeferredUndo = useCallback(
    async (
      requestId: string,
      requestData: any,
      isOverride = false,
      approveComment?: string | null,
    ) => {
      // Commits any existing deferred commits immediately on subsequent action
      await flushAllPendingCommits();

      const empName = nameById.get(requestData.employee_id) ?? "Employee";
      const date = requestData.date;

      // Optimistically hide from visible queue immediately
      setHiddenIds((prev) => new Set([...prev, requestId]));

      // Auto-advance focused index to next item
      setFocusedIndex((prev) =>
        Math.min(prev, Math.max(0, visibleWaiting.length - 2)),
      );

      const item: DeferredCommit = {
        requestId,
        isOverride,
        requestData,
        empName,
        date,
        comment: approveComment,
        timeoutId: setTimeout(() => {
          executeDeferredCommit(item);
        }, 5000),
      };

      deferredCommitsRef.current.set(requestId, item);

      toast(`Approved request for ${empName} (${date})`, {
        duration: 5000,
        action: {
          label: "Undo",
          onClick: () => {
            clearTimeout(item.timeoutId);
            deferredCommitsRef.current.delete(requestId);
            setHiddenIds((prev) => {
              const next = new Set(prev);
              next.delete(requestId);
              return next;
            });
            toast.info(`Undid approval for ${empName}`);
          },
        },
      });
    },
    [
      flushAllPendingCommits,
      nameById,
      visibleWaiting.length,
      executeDeferredCommit,
    ],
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
      action: "approve";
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
      toast.success(`Successfully approved ${result.count} request(s).`);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const cancelAct = useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
    }) =>
      decideCancel({
        data: {
          requestId: input.requestId,
          action: input.action,
          comment: input.comment ?? null,
        },
      }),
    onError: (e: Error) => {
      toast.error(e.message);
    },
    onSuccess: (result) => {
      toast.success(
        result.outcome === "cancelled"
          ? "Cancellation approved — the leave is cancelled."
          : "Cancellation rejected — the leave still applies.",
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const approveCreditAct = useMutation({
    mutationFn: async (creditId: string) =>
      approveCredit({ data: { creditId } }),
    onError: (e: Error) => {
      toast.error(e.message);
    },
    onSuccess: () => {
      toast.success("Comp-off credit approved — the balance is updated.");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["comp-off-credits"] });
      queryClient.invalidateQueries({ queryKey: ["leave-balances"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
    },
  });

  // Keyboard navigation & controls: J/K focus, A approve, R reject
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }
      if (
        rejectDialogTarget !== null ||
        approveAllDialogOpen ||
        batchModalOpen
      ) {
        return;
      }

      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        setFocusedIndex((prev) =>
          Math.min(visibleWaiting.length - 1, prev + 1),
        );
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === "a" || e.key === "A") {
        if (
          visibleWaiting.length > 0 &&
          focusedIndex >= 0 &&
          focusedIndex < visibleWaiting.length
        ) {
          e.preventDefault();
          const target = visibleWaiting[focusedIndex];
          if (!target) return;
          handleApproveWithDeferredUndo(
            target.request.id,
            target.request,
            Boolean(target.isStepIn),
          );
        }
      } else if (e.key === "r" || e.key === "R") {
        if (
          visibleWaiting.length > 0 &&
          focusedIndex >= 0 &&
          focusedIndex < visibleWaiting.length
        ) {
          e.preventDefault();
          const target = visibleWaiting[focusedIndex];
          if (!target) return;
          setRejectDialogTarget({
            requestId: target.request.id,
            employeeName:
              nameById.get(target.request.employee_id) ?? "Employee",
            date: target.request.date,
            isOverride: Boolean(target.isStepIn),
          });
          setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
          setSingleRejectReason("");
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    visibleWaiting,
    focusedIndex,
    rejectDialogTarget,
    approveAllDialogOpen,
    batchModalOpen,
    handleApproveWithDeferredUndo,
    nameById,
  ]);

  function toggleSelect(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }

  function selectAll() {
    setSelectedIds(new Set(visibleWaiting.map(({ request }) => request.id)));
  }

  function selectAllRoutine() {
    const routineIds = visibleWaiting
      .filter(({ request }) => !request.note && !checkCoverageConflict(request))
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

  const selectedList = visibleWaiting.filter(({ request }) =>
    selectedIds.has(request.id),
  );

  // Approve all summary calculations
  const totalConflictsCount = useMemo(() => {
    return visibleWaiting.filter(({ request }) =>
      checkCoverageConflict(request),
    ).length;
  }, [visibleWaiting, checkCoverageConflict]);

  const totalNotesCount = useMemo(() => {
    return visibleWaiting.filter(({ request }) => Boolean(request.note)).length;
  }, [visibleWaiting]);

  // Local calendar date, for the comp-off expiry check.
  const todayIso = new Date().toLocaleDateString("en-CA");

  return (
    <AppShell title="Approvals">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>
          Leave requests follow the configured chain for the employee's team. If
          an approver is unavailable, the request escalates after the configured
          timeout.
        </p>
        <div className="flex items-center gap-1 rounded bg-muted/60 px-2 py-0.5 text-[11px] font-mono">
          <kbd className="font-semibold text-foreground">J</kbd>/
          <kbd className="font-semibold text-foreground">K</kbd> navigate •{" "}
          <kbd className="font-semibold text-foreground">A</kbd> approve •{" "}
          <kbd className="font-semibold text-foreground">R</kbd> reject
        </div>
      </div>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight text-foreground">
          Waiting for your decision ({visibleWaiting.length})
        </h2>
        {visibleWaiting.length > 0 && (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={batchAct.isPending}
              onClick={() => setApproveAllDialogOpen(true)}
              className="h-7 text-xs gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-medium cursor-pointer"
            >
              <CheckCheck className="size-3.5" />
              Approve All ({visibleWaiting.length})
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
      {bulkMode && visibleWaiting.length > 0 && (
        <div className="mb-3 rounded-md border border-primary/30 bg-primary/5 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-foreground">
                Bulk Edit Mode
              </span>
              <span className="text-muted-foreground">
                ({selectedIds.size} of {visibleWaiting.length} selected)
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
                className="h-7 text-xs gap-1 bg-emerald-700 hover:bg-emerald-800 text-white"
              >
                <CheckCheck className="size-3.5" />
                Approve ({selectedIds.size})
              </Button>
            </div>
          </div>
        </div>
      )}

      <div
        className="space-y-2.5"
        role="feed"
        aria-label="Leave approvals queue"
      >
        {visibleWaiting.map(({ request, stage, isStepIn }, index) => {
          const visible = resolveVisibleStatus(request.status, request.events);
          const expanded = open === request.id;
          const views = viewsFor(request);
          const isChecked = selectedIds.has(request.id);
          const hasConflict = checkCoverageConflict(request);
          const advisory = policyAdvisoryFor(request);
          const isItemFocused = focusedIndex === index;

          return (
            <div
              key={request.id}
              id={`approval-${request.id}`}
              data-deep-linked={
                deepLinkRequestId === request.id ? "true" : undefined
              }
              tabIndex={isItemFocused ? 0 : -1}
              aria-current={isItemFocused ? "true" : undefined}
              className={cn(
                "rounded-md border p-3.5 text-card-foreground shadow-none transition-all duration-150 focus-visible:outline-none",
                isItemFocused || deepLinkRequestId === request.id
                  ? "ring-2 ring-primary ring-offset-2 border-primary/50 bg-card"
                  : bulkMode && isChecked
                    ? "border-primary/40 bg-primary/5"
                    : "border-border bg-card",
              )}
              onClick={(e) => {
                setFocusedIndex(index);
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
                {request.request_kind === "regularization" && (
                  <span className="inline-flex items-center rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                    Attendance correction
                  </span>
                )}
                {isStepIn && (
                  <span className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400">
                    Step-in
                  </span>
                )}
                {hasConflict && (
                  <span
                    className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 text-[11px] font-medium text-destructive-text"
                    title="Another team member has pending or approved leave on this date"
                  >
                    <AlertTriangle className="size-3" />
                    Coverage Conflict
                  </span>
                )}
                {advisory && (
                  <span
                    className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400"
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
                        setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
                        setSingleRejectReason("");
                      }}
                    >
                      Reject request
                    </Button>
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() =>
                        handleApproveWithDeferredUndo(
                          request.id,
                          request,
                          false,
                        )
                      }
                      className="bg-primary hover:bg-primary/90 text-primary-foreground"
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
        {visibleWaiting.length === 0 && (
          <EmptyState
            icon={Inbox}
            heading="All caught up"
            subtext="No leave requests waiting for your decision. New requests from your team will appear here."
            className="rounded-md border border-dashed py-12"
          />
        )}
      </div>

      {/* Guarded Approve All Confirmation Dialog */}
      <Dialog
        open={approveAllDialogOpen}
        onOpenChange={setApproveAllDialogOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve {visibleWaiting.length} Requests?</DialogTitle>
            <DialogDescription>
              Review the summary below before approving all pending requests in
              your queue.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="rounded-md border bg-muted/40 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-foreground">Total Requests:</span>
                <strong className="font-semibold tabular-nums text-foreground">
                  {visibleWaiting.length}
                </strong>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <AlertTriangle className="size-3 text-destructive" />
                  Coverage Conflicts:
                </span>
                <span
                  className={cn(
                    "tabular-nums font-semibold",
                    totalConflictsCount > 0
                      ? "text-destructive-text"
                      : "text-muted-foreground",
                  )}
                >
                  {totalConflictsCount}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">
                  Requests with Attached Notes:
                </span>
                <span
                  className={cn(
                    "tabular-nums font-semibold",
                    totalNotesCount > 0
                      ? "text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {totalNotesCount}
                </span>
              </div>
            </div>

            {totalConflictsCount > 0 && (
              <div className="rounded border border-destructive/30 bg-destructive/5 p-2.5 text-[11px] text-destructive-text">
                <strong>Attention:</strong> {totalConflictsCount} request
                {totalConflictsCount === 1 ? "" : "s"} have team coverage
                conflicts. Approving all will proceed with these overlapping
                leaves.
              </div>
            )}
          </div>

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
                  requestIds: visibleWaiting.map((w) => w.request.id),
                  action: "approve",
                  comment: "Bulk approved",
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

      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Cancellation requests ({openCancellations.length})
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Employees who asked to cancel approved leave. The leave stays in force
        until you decide.
      </p>
      <div className="space-y-2.5">
        {openCancellations.map((request) => (
          <div
            key={request.id}
            className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">
                {nameById.get(request.employee_id) ?? "Employee"}
              </span>
              <span className="tabular-nums text-xs text-muted-foreground">
                {request.date}
              </span>
              {codeChip(request.code_id)}
              <span className="inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-400">
                Cancellation requested
              </span>
              {request.cancellation_requested_by && (
                <span className="text-xs text-muted-foreground">
                  Requested by{" "}
                  {nameById.get(request.cancellation_requested_by) ??
                    "Employee"}
                </span>
              )}
              <div className="ml-auto flex gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={cancelAct.isPending}
                  onClick={() => {
                    setRejectDialogTarget({
                      requestId: request.id,
                      employeeName:
                        nameById.get(request.employee_id) ?? "Employee",
                      date: request.date,
                      isCancellation: true,
                    });
                    setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
                    setSingleRejectReason("");
                  }}
                >
                  Reject
                </Button>
                <Button
                  size="sm"
                  disabled={cancelAct.isPending}
                  onClick={() =>
                    cancelAct.mutate({
                      requestId: request.id,
                      action: "approve",
                    })
                  }
                >
                  Approve cancellation
                </Button>
              </div>
            </div>
            {request.note && (
              <p className="mt-2 text-sm text-muted-foreground">
                {request.note}
              </p>
            )}
          </div>
        ))}
        {openCancellations.length === 0 && (
          <EmptyState
            icon={Inbox}
            heading="No open cancellation requests"
            subtext="When an employee asks to cancel approved leave, it will appear here."
            className="rounded-md border border-dashed py-8"
          />
        )}
      </div>

      {canApproveCompOff && (
        <>
          <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
            Comp-off credits
          </h2>
          <p className="mb-2 text-xs text-muted-foreground">
            Days worked on a week-off or holiday. The leave balance changes only
            after you approve the credit.
          </p>
          {creditsLoading ? (
            <p className="text-xs text-muted-foreground">
              Loading comp-off credits...
            </p>
          ) : creditsError ? (
            <p className="text-xs text-destructive">
              Could not load comp-off credits.
            </p>
          ) : pendingCredits.length === 0 ? (
            <EmptyState
              icon={Inbox}
              heading="No comp-off credits to approve"
              subtext="Credits raised for work on a week-off or holiday will appear here."
              className="rounded-md border border-dashed py-8"
            />
          ) : (
            <div className="space-y-2.5">
              {pendingCredits.map((credit) => {
                const expired = Boolean(
                  credit.expires_on && credit.expires_on < todayIso,
                );
                return (
                  <div
                    key={credit.id}
                    className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">
                        {nameById.get(credit.employee_id) ?? "Employee"}
                      </span>
                      <span className="tabular-nums text-xs text-muted-foreground">
                        {credit.date}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {credit.worked_minutes ?? 0} min worked
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Expires {credit.expires_on ?? "not set"}
                        {expired ? " (expired)" : ""}
                      </span>
                      <div className="ml-auto flex gap-1.5">
                        <Button
                          size="sm"
                          disabled={expired || approveCreditAct.isPending}
                          onClick={() => approveCreditAct.mutate(credit.id)}
                        >
                          Approve
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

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
                        setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
                        setSingleRejectReason("");
                      }}
                    >
                      Reject request
                    </Button>
                    <Button
                      size="sm"
                      disabled={actOverride.isPending}
                      onClick={() =>
                        handleApproveWithDeferredUndo(request.id, request, true)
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

      {/* Reasoned Rejection Dialog */}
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
              {rejectDialogTarget?.isCancellation
                ? "Reject Cancellation Request"
                : "Reject Leave Request"}
            </DialogTitle>
            <DialogDescription>
              Select a reason for rejecting the request for{" "}
              <span className="font-semibold text-foreground">
                {rejectDialogTarget?.employeeName}
              </span>{" "}
              on{" "}
              <span className="font-semibold text-foreground">
                {rejectDialogTarget?.date}
              </span>
              . A preset reason is required.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">
                Preset Reason (required)
              </Label>
              <div className="space-y-1 rounded border p-2 bg-muted/20">
                {REJECTION_PRESET_REASONS.map((reason) => (
                  <label
                    key={reason}
                    className="flex items-center gap-2 cursor-pointer py-1 px-1.5 rounded hover:bg-accent text-xs"
                  >
                    <input
                      type="radio"
                      name="preset-rejection-reason"
                      value={reason}
                      checked={selectedPresetReason === reason}
                      onChange={() => setSelectedPresetReason(reason)}
                      className="accent-primary"
                    />
                    <span className="text-foreground">{reason}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="single-reject-reason" className="text-xs">
                {selectedPresetReason === "Other"
                  ? "Specific Reason (required)"
                  : "Additional Note (optional)"}
              </Label>
              <Input
                id="single-reject-reason"
                value={singleRejectReason}
                maxLength={250}
                onChange={(e) => setSingleRejectReason(e.target.value)}
                placeholder={
                  selectedPresetReason === "Other"
                    ? "Enter specific reason..."
                    : "Add any optional details or context..."
                }
                className="h-8 text-xs"
              />
            </div>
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
                (selectedPresetReason === "Other" &&
                  !singleRejectReason.trim()) ||
                act.isPending ||
                actOverride.isPending ||
                cancelAct.isPending
              }
              onClick={() => {
                if (!rejectDialogTarget) return;
                const finalReason =
                  selectedPresetReason === "Other"
                    ? singleRejectReason.trim()
                    : singleRejectReason.trim()
                      ? `${selectedPresetReason}: ${singleRejectReason.trim()}`
                      : selectedPresetReason;

                if (rejectDialogTarget.isCancellation) {
                  cancelAct.mutate({
                    requestId: rejectDialogTarget.requestId,
                    action: "reject",
                    comment: finalReason,
                  });
                } else if (rejectDialogTarget.isOverride) {
                  actOverride.mutate({
                    requestId: rejectDialogTarget.requestId,
                    action: "reject",
                    comment: finalReason,
                  });
                } else {
                  act.mutate({
                    requestId: rejectDialogTarget.requestId,
                    action: "reject",
                    comment: finalReason,
                  });
                }

                // Auto-advance focus to next item
                setFocusedIndex((prev) =>
                  Math.min(prev, Math.max(0, visibleWaiting.length - 2)),
                );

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
