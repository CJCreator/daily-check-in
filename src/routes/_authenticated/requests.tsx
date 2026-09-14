import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { AppShell } from "@/components/AppShell";
import { RequestHistory } from "@/components/RequestHistory";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { contrastText } from "@/lib/attendance";
import { resolveVisibleStatus } from "@/lib/approval";
import { runApprovalTimeouts, withdrawLeaveRequest } from "@/lib/approvals.functions";
import { codesQuery, employeesQuery, meQuery, myRequestsQuery } from "@/lib/data";

export const Route = createFileRoute("/_authenticated/requests")({
  head: () => ({
    meta: [
      { title: "My Requests — Attendance Tracker" },
      { name: "description", content: "Track the leave requests you have applied for and their sign-off history." },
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
  const { data: me } = useQuery(meQuery);
  const employeeId = me?.employee?.id;
  const { data: codes = [] } = useQuery(codesQuery);
  const { data: employees = [] } = useQuery(employeesQuery);
  const { data: requests = [] } = useQuery(myRequestsQuery(employeeId));
  const [open, setOpen] = useState<string | null>(null);

  const sweep = useServerFn(runApprovalTimeouts);
  const withdraw = useServerFn(withdrawLeaveRequest);

  useEffect(() => {
    sweep({}).then(() => queryClient.invalidateQueries({ queryKey: ["requests"] })).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const codeById = useMemo(() => new Map(codes.map((c) => [c.id, c])), [codes]);
  const nameById = useMemo(() => new Map(employees.map((e) => [e.id, e.name])), [employees]);

  const cancel = useMutation({
    mutationFn: async (requestId: string) => withdraw({ data: { requestId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
      queryClient.invalidateQueries({ queryKey: ["entries"] });
      toast.success("Request withdrawn");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AppShell title="My Requests">
      <div className="overflow-hidden rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Date</th>
              <th className="px-3 py-2 text-left font-medium">Type</th>
              <th className="px-3 py-2 text-left font-medium">Status</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => {
              const code = codeById.get(request.code_id);
              const visible = resolveVisibleStatus(request.status, request.events);
              const expanded = open === request.id;
              return (
                <>
                  <tr key={request.id} className="border-t">
                    <td className="px-3 py-2 tabular-nums">{request.date}</td>
                    <td className="px-3 py-2">
                      {code && (
                        <span
                          className="inline-flex min-w-10 justify-center rounded px-1.5 py-0.5 text-xs font-semibold"
                          style={{ backgroundColor: code.color, color: contrastText(code.color) }}
                        >
                          {code.short_code}
                        </span>
                      )}
                      <span className="ml-2 text-muted-foreground">{code?.label}</span>
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip status={visible} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setOpen(expanded ? null : request.id)}
                        >
                          {expanded ? "Hide history" : "History"}
                        </Button>
                        {request.status === "pending" && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={cancel.isPending}
                            onClick={() => cancel.mutate(request.id)}
                          >
                            Withdraw
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {expanded && (
                    <tr key={`${request.id}-history`} className="border-t bg-muted/30">
                      <td colSpan={4} className="px-3 py-3">
                        <RequestHistory
                          events={request.events}
                          nameOf={(id) => (id ? (nameById.get(id) ?? "Someone") : "System")}
                        />
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
            {requests.length === 0 && (
              <tr>
                <td className="px-3 py-6 text-muted-foreground" colSpan={4}>
                  You haven't applied for anything yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        A request stays “Applied” — including after a team lead signs off — until a manager or HR / Admin
        approves it.
      </p>
    </AppShell>
  );
}
