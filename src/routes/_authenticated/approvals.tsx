import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { RequestHistory } from "@/components/RequestHistory";
import { StagePanel } from "@/components/StagePanel";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { contrastText } from "@/lib/attendance";
import {
  isSkipLevelOverrider,
  pickChain,
  requestsAwaiting,
  resolveVisibleStatus,
} from "@/lib/approval";
import {
  decideLeaveRequest,
  overrideLeaveRequest,
  runApprovalTimeouts,
} from "@/lib/approvals.functions";
import {
  chainsQuery,
  codesQuery,
  employeesQuery,
  managerLinksQuery,
  meQuery,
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
      { name: "description", content: "Review and sign off leave requests waiting at your stage." },
      { property: "og:title", content: "Approvals" },
      { property: "og:description", content: "Leave requests waiting for your decision." },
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
  const [open, setOpen] = useState<string | null>(null);
  const [comment, setComment] = useState("");

  const sweep = useServerFn(runApprovalTimeouts);
  const decide = useServerFn(decideLeaveRequest);
  const override = useServerFn(overrideLeaveRequest);

  useEffect(() => {
    sweep({})
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ["requests"] });
        queryClient.invalidateQueries({ queryKey: ["entries"] });
        queryClient.invalidateQueries({ queryKey: ["cron-latest"] });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const employeeById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);
  const chainById = useMemo(() => new Map(chains.map((c) => [c.id, c])), [chains]);
  const roles = useMemo(() => me?.roles ?? [], [me?.roles]);
  const myEmployeeId = me?.employee?.id;

  const managedTeamIds = useMemo(
    () =>
      new Set(
        managerLinks.filter((l) => l.manager_employee_id === myEmployeeId).map((l) => l.team_id),
      ),
    [managerLinks, myEmployeeId],
  );
  const leadTeamIds = useMemo(
    () => new Set(teams.filter((t) => t.lead_employee_id === myEmployeeId).map((t) => t.id)),
    [teams, myEmployeeId],
  );

  const people: StagePeople = useMemo(() => {
    const rolesByUser = new Map<string, Role[]>();
    for (const row of roleRows) {
      rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) ?? []), row.role as Role]);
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
      teams: teams.map((t) => ({ id: t.id, lead_employee_id: t.lead_employee_id })),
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
        return roles.includes("manager") && managedTeamIds.has(targetEmp.team_id);
      }
      if (stage.approver_role === "team_lead") {
        const isLead = roles.includes("team_lead") && leadTeamIds.has(targetEmp.team_id);
        const isManager = roles.includes("manager") && managedTeamIds.has(targetEmp.team_id);
        return isLead || isManager;
      }
      return false;
    });
  }, [requests, chains, roles, myEmployeeId, employeeById, managedTeamIds, leadTeamIds]);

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
    (r) => r.status === "pending" && !waitingIds.has(r.id) && !skipIds.has(r.id),
  );

  const act = useMutation({
    mutationFn: async (input: { requestId: string; action: "approve" | "reject" }) =>
      decide({ data: { ...input, comment: comment.trim() || null } }),
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      setComment("");
      toast.success(
        result?.visible_status === "approved"
          ? "Approved — the day now shows in its code colour."
          : "Decision recorded.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const actOverride = useMutation({
    mutationFn: async (input: { requestId: string; action: "approve" | "reject" }) =>
      override({ data: { ...input, comment: comment.trim() || null } }),
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      setComment("");
      toast.success(
        result?.visible_status === "approved"
          ? "Signed off as skip-level manager — the day now shows in its code colour."
          : "Rejected as skip-level manager.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function codeChip(codeId: string) {
    const code = codeById.get(codeId);
    if (!code) return null;
    return <StatusChip code={code.short_code} status={code.short_code} />;
  }

  return (
    <AppShell title="Approvals">
      <p className="mb-4 text-xs text-muted-foreground">
        Leave requests follow the configured chain for the employee's team. If an approver is
        unavailable, the request escalates after the configured timeout.
      </p>

      <h2 className="mb-2 text-sm font-semibold tracking-tight text-foreground">
        Waiting for your decision
      </h2>
      <div className="space-y-2.5">
        {waiting.map(({ request, stage }) => {
          const visible = resolveVisibleStatus(request.status, request.events);
          const expanded = open === request.id;
          const views = viewsFor(request);
          return (
            <div
              key={request.id}
              className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none transition-all duration-150"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">
                  {nameById.get(request.employee_id) ?? "Employee"}
                </span>
                <span className="tabular-nums text-xs text-muted-foreground">{request.date}</span>
                {codeChip(request.code_id)}
                <StatusChip status={visible} />
                <span className="text-xs text-muted-foreground">
                  Step {stage.stage_order}: {ROLE_LABEL[stage.approver_role]} review
                </span>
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
                    onClick={() => act.mutate({ requestId: request.id, action: "reject" })}
                  >
                    Reject request
                  </Button>
                  <Button
                    size="sm"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ requestId: request.id, action: "approve" })}
                  >
                    Approve request
                  </Button>
                </div>
              </div>
              {request.note && <p className="mt-2 text-sm text-muted-foreground">{request.note}</p>}
              <div className="mt-2">
                <StagePanel
                  views={views}
                  nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
                  compact
                />
              </div>
              {expanded && (
                <div className="mt-3 space-y-2 border-t pt-3">
                  <StagePanel
                    views={views}
                    nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
                  />
                  <RequestHistory
                    events={request.events}
                    nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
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
          <div className="rounded-md border border-dashed p-8 text-center text-xs text-muted-foreground">
            No leave requests waiting for your decision. New requests from your team will appear
            here.
          </div>
        )}
      </div>

      {skipLevel.length > 0 && (
        <>
          <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
            Skip-level team members
          </h2>
          <p className="mb-2 text-xs text-muted-foreground">
            Team members listing you as their skip-level manager. You can step in to approve or
            reject at any stage.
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
                  <span className="tabular-nums text-xs text-muted-foreground">{request.date}</span>
                  {codeChip(request.code_id)}
                  <StatusChip status={resolveVisibleStatus(request.status, request.events)} />
                  <StatusChip status="skip_level_override" />
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={actOverride.isPending}
                      onClick={() =>
                        actOverride.mutate({ requestId: request.id, action: "reject" })
                      }
                    >
                      Reject request
                    </Button>
                    <Button
                      size="sm"
                      disabled={actOverride.isPending}
                      onClick={() =>
                        actOverride.mutate({ requestId: request.id, action: "approve" })
                      }
                    >
                      Approve request
                    </Button>
                  </div>
                </div>
                {request.note && (
                  <p className="mt-2 text-sm text-muted-foreground">{request.note}</p>
                )}
                <div className="mt-2">
                  <StagePanel
                    views={viewsFor(request)}
                    nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
                    compact
                  />
                </div>
                <div className="mt-2">
                  <RequestHistory
                    events={request.events}
                    nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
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
              <div key={request.id} className="rounded-md border border-border bg-card p-3 text-card-foreground shadow-none">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {nameById.get(request.employee_id) ?? "Employee"}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">{request.date}</span>
                  {codeChip(request.code_id)}
                  <StatusChip status={resolveVisibleStatus(request.status, request.events)} />
                </div>
                <div className="mt-2">
                  <StagePanel
                    views={viewsFor(request)}
                    nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
                    compact
                  />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </AppShell>
  );
}
