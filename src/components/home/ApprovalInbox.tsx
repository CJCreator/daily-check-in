import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { Empty, Panel } from "@/components/home/HomeBits";
import { Button } from "@/components/ui/button";
import { contrastText } from "@/lib/attendance";
import { isFinalizingRole, requestsAwaiting } from "@/lib/approval";
import { decideLeaveRequest } from "@/lib/approvals.functions";
import { chainsQuery, codesQuery, employeesQuery, meQuery, scopedRequestsQuery } from "@/lib/data";
import { ROLE_LABEL } from "@/lib/roles";

/** Pending requests waiting on this viewer, actionable inline. */
export function ApprovalInbox({ limit = 5 }: { limit?: number }) {
  const queryClient = useQueryClient();
  const { data: me } = useQuery(meQuery);
  const { data: requests = [] } = useQuery(scopedRequestsQuery);
  const { data: chains = [] } = useQuery(chainsQuery);
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const decide = useServerFn(decideLeaveRequest);

  const waiting = requestsAwaiting(requests, chains, me?.roles ?? [], me?.employee?.id);
  const codeById = new Map(codes.map((c) => [c.id, c]));
  const nameById = new Map(employees.map((e) => [e.id, e.name]));

  const act = useMutation({
    mutationFn: async (input: { requestId: string; action: "approve" | "reject" }) =>
      decide({ data: { ...input, comment: null } }),
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success(
        result?.visible_status === "approved" ? "Approved." : "Decision recorded.",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Panel
      title="Waiting for you"
      action={
        <span className="text-xs text-muted-foreground">
          {waiting.length} pending
        </span>
      }
    >
      <ul className="divide-y">
        {waiting.slice(0, limit).map(({ request, stage }) => (
          <li key={request.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0">
            <span className="text-sm font-medium">
              {nameById.get(request.employee_id) ?? "Employee"}
            </span>
            <span className="text-sm tabular-nums text-muted-foreground">{request.date}</span>
            {codeById.get(request.code_id) && (
              <span
                className="inline-flex min-w-9 justify-center rounded px-1.5 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: codeById.get(request.code_id)!.color,
                  color: contrastText(codeById.get(request.code_id)!.color),
                }}
              >
                {codeById.get(request.code_id)!.short_code}
              </span>
            )}
            <span className="text-[11px] text-muted-foreground">
              Stage {stage.stage_order} · {ROLE_LABEL[stage.approver_role]}
              {isFinalizingRole(stage.approver_role) ? " · finalizing" : " · passes it on"}
            </span>
            <div className="ml-auto flex gap-1.5">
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
          </li>
        ))}
      </ul>
      {waiting.length === 0 && <Empty>Nothing is waiting for your decision.</Empty>}
      {waiting.length > limit && (
        <p className="pt-2 text-xs text-muted-foreground">
          {waiting.length - limit} more in Approvals.
        </p>
      )}
    </Panel>
  );
}
