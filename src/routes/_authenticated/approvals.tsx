import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { RequestHistory } from "@/components/RequestHistory";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { contrastText } from "@/lib/attendance";
import { isFinalizingRole, resolveVisibleStatus } from "@/lib/approval";
import { decideLeaveRequest, runApprovalTimeouts } from "@/lib/approvals.functions";
import { chainsQuery, codesQuery, employeesQuery, meQuery, scopedRequestsQuery } from "@/lib/data";
import { ROLE_LABEL } from "@/lib/roles";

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
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const [open, setOpen] = useState<string | null>(null);
  const [comment, setComment] = useState("");

  const sweep = useServerFn(runApprovalTimeouts);
  const decide = useServerFn(decideLeaveRequest);

  useEffect(() => {
    sweep({}).then(() => queryClient.invalidateQueries({ queryKey: ["requests"] })).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);
  const chainById = useMemo(() => new Map(chains.map((c) => [c.id, c])), [chains]);
  const roles = me?.roles ?? [];
  const myEmployeeId = me?.employee?.id;

  const waiting = useMemo(
    () =>
      requests
        .filter((r) => r.status === "pending" && r.employee_id !== myEmployeeId)
        .map((r) => {
          const chain = r.chain_id ? chainById.get(r.chain_id) : undefined;
          const stage = chain?.stages.find((s) => s.stage_order === r.current_stage);
          return { request: r, stage };
        })
        .filter(({ stage }) => !!stage && roles.includes(stage.approver_role)),
    [requests, chainById, roles, myEmployeeId],
  );

  const act = useMutation({
    mutationFn: async (input: { requestId: string; action: "approve" | "reject" }) =>
      decide({ data: { ...input, comment: comment.trim() || null } }),
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      setComment("");
      toast.success(
        result?.visible_status === "approved"
          ? "Approved — the day now shows in its code colour."
          : "Decision recorded.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AppShell title="Approvals">
      <p className="mb-4 text-sm text-muted-foreground">
        Approving at a team-lead stage passes the request on — the day only turns into its code colour once a
        manager or HR / Admin signs off.
      </p>

      <div className="space-y-2">
        {waiting.map(({ request, stage }) => {
          const code = codeById.get(request.code_id);
          const visible = resolveVisibleStatus(request.status, request.events);
          const expanded = open === request.id;
          const finalizing = isFinalizingRole(stage!.approver_role);
          return (
            <div key={request.id} className="rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{nameById.get(request.employee_id) ?? "Employee"}</span>
                <span className="tabular-nums text-sm text-muted-foreground">{request.date}</span>
                {code && (
                  <span
                    className="inline-flex min-w-10 justify-center rounded px-1.5 py-0.5 text-xs font-semibold"
                    style={{ backgroundColor: code.color, color: contrastText(code.color) }}
                  >
                    {code.short_code}
                  </span>
                )}
                <StatusChip status={visible} />
                <span className="text-xs text-muted-foreground">
                  Stage {stage!.stage_order} · {ROLE_LABEL[stage!.approver_role]}
                  {finalizing ? " · finalizing" : " · passes it on"}
                </span>
                <div className="ml-auto flex gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => setOpen(expanded ? null : request.id)}>
                    {expanded ? "Hide" : "Details"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ requestId: request.id, action: "reject" })}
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
              </div>
              {request.note && <p className="mt-2 text-sm text-muted-foreground">{request.note}</p>}
              {expanded && (
                <div className="mt-3 space-y-2 border-t pt-3">
                  <RequestHistory
                    events={request.events}
                    nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
                  />
                  <Input
                    value={comment}
                    maxLength={300}
                    placeholder="Comment (optional)"
                    onChange={(e) => setComment(e.target.value)}
                  />
                </div>
              )}
            </div>
          );
        })}
        {waiting.length === 0 && (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            Nothing is waiting for your decision.
          </p>
        )}
      </div>
    </AppShell>
  );
}
