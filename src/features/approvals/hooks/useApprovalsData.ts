import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import {
  isSkipLevelOverrider,
  pickChain,
  policyWarningAdvisory,
  requestsAwaiting,
} from "@/lib/approval";
import { canActorActOnStage } from "@/lib/approval-authority";
import {
  chainsQuery,
  codesQuery,
  employeesQuery,
  managerLinksQuery,
  meQuery,
  pendingCompOffCreditsQuery,
  policyWarningThresholdsQuery,
  requestQueueQuery,
  requestsInMonthsQuery,
  rolesQuery,
  teamsQuery,
} from "@/lib/data";
import { holdsAtLeast } from "@/lib/permissions";
import type { Role } from "@/lib/roles";
import { describeStages, type StagePeople } from "@/lib/stage-view";

/** Loading and error state of the queries the approval lists are computed from. */
export interface QueueState {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/**
 * Whether the months read is still not loaded. keepPreviousData can serve the
 * earlier months' rows as placeholder data with isPending false, and an empty
 * placeholder means the real rows are not in yet.
 */
export function monthsReadPending(
  read: { isPending: boolean; isPlaceholderData: boolean },
  rows: readonly unknown[],
): boolean {
  return read.isPending || (read.isPlaceholderData && rows.length === 0);
}

export function useApprovalsData(hiddenIds: Set<string>) {
  const meResult = useQuery(meQuery);
  const { data: me } = meResult;
  const { data: codes = [] } = useQuery(codesQuery);
  const employeesResult = useQuery(employeesQuery);
  const { data: employees = [] } = employeesResult;
  const { data: teams = [] } = useQuery(teamsQuery);
  const { data: roleRows = [] } = useQuery(rolesQuery);
  const { data: managerLinks = [] } = useQuery(managerLinksQuery);
  const chainsResult = useQuery(chainsQuery);
  const { data: chains = [] } = chainsResult;
  const requestsResult = useQuery(requestQueueQuery);
  const { data: requests = [] } = requestsResult;
  // Months of the queue: coverage and monthly counts need every pending or approved request in them.
  const months = useMemo(
    () => [...new Set(requests.map((r) => r.date.slice(0, 7)))].sort(),
    [requests],
  );
  // Until the queue has loaded, months is [] and the read must not run (and cache []) for it.
  const monthsResult = useQuery({
    ...requestsInMonthsQuery(months),
    enabled: requestsResult.isSuccess,
  });
  const { data: monthRequests = [] } = monthsResult;
  const { data: policyThresholds = [] } = useQuery(
    policyWarningThresholdsQuery,
  );
  // Comp-off approval is HR only (leave.balance.adjust, org scope). The page checks the same roles it uses for approvals.
  const canApproveCompOff = holdsAtLeast(
    me?.roles ?? [],
    "leave.balance.adjust",
    "org",
  );
  const creditsQuery = useQuery({
    ...pendingCompOffCreditsQuery,
    enabled: canApproveCompOff,
  });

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
    const map = new Map<string, ReturnType<typeof describeStages>>();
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
    for (const r of monthRequests) {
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
  }, [monthRequests, employeeTeamMap]);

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
    for (const r of monthRequests) {
      if (r.status !== "pending" && r.status !== "approved") continue;
      const monthKey = r.date.slice(0, 7);
      const key = `${r.employee_id}|${r.code_id}|${monthKey}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [monthRequests]);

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

  // The lists above are only meaningful once these four queries have loaded.
  const queueQueries = [
    meResult,
    employeesResult,
    chainsResult,
    requestsResult,
    monthsResult,
  ];
  // A failed queue read leaves the months read disabled and pending, so an error is shown first.
  const queueIsError = queueQueries.some((q) => q.isError);
  const queueState: QueueState = {
    isPending:
      !queueIsError &&
      (queueQueries.some((q) => q.isPending) ||
        monthsReadPending(monthsResult, monthRequests)),
    isError: queueIsError,
    error: queueQueries.find((q) => q.isError)?.error,
    refetch: () => Promise.all(queueQueries.map((q) => q.refetch())),
  };

  return {
    canApproveCompOff,
    creditsQuery,
    queueState,
    codeById,
    nameById,
    viewsFor,
    checkCoverageConflict,
    policyAdvisoryFor,
    visibleWaiting,
    openCancellations,
    skipLevel,
    others,
  };
}

export type ApprovalsData = ReturnType<typeof useApprovalsData>;
