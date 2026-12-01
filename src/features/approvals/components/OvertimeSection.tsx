import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createServerFn, useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";

import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { OvertimeToApprove } from "@/lib/overtime-approval.server";
import { toUserMessage } from "@/lib/user-message";

/* ------------------------------------------------------------------ server functions */
// The bodies live in src/lib/overtime-approval.server.ts, which checks request.approve over the
// employee, refuses a person's own overtime, takes the actor from the session and audits.

const listOvertimeToApprove = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    (await import("@/lib/overtime-approval.server")).listOvertimeToApproveCore(
      context,
    ),
  );

const decideOvertime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      id: string;
      action: string;
      comment?: string | null;
      expectedHours?: number | null;
    }) => {
      const id = String(input?.id ?? "").trim();
      if (!id || id.length > 60) throw new Error("Missing overtime.");
      const action = String(input?.action ?? "");
      if (action !== "approve" && action !== "reject")
        throw new Error("Unknown action.");
      const comment = input?.comment ? String(input.comment).trim() : "";
      if (action === "reject" && !comment)
        throw new Error("A reason is required to reject overtime.");
      const expected = Number(input?.expectedHours);
      return {
        id,
        action: action as "approve" | "reject",
        comment: comment ? comment.slice(0, 500) : null,
        expectedHours: Number.isFinite(expected) ? expected : null,
      };
    },
  )
  .handler(async ({ data, context }) =>
    (await import("@/lib/overtime-approval.server")).decideOvertimeCore(
      data,
      context,
    ),
  );

/* ------------------------------------------------------------------ helpers */

const QUERY_KEY = ["approvals", "overtime"] as const;

function formatIstDate(iso: string): string {
  return new Date(`${iso}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    weekday: "short",
  });
}

function formatHours(hours: number): string {
  const h = hours.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return `${h} hour${hours === 1 ? "" : "s"}`;
}

/**
 * Overtime waiting for a manager. Only approved hours are paid by payroll; hours from sessions
 * that were checked out automatically never appear here. The section hides itself when the
 * caller has nothing to decide, and before migration 0124 is applied.
 */
export function OvertimeSection() {
  const queryClient = useQueryClient();
  const list = useServerFn(listOvertimeToApprove);
  const decide = useServerFn(decideOvertime);
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: async () => (await list()).items as OvertimeToApprove[],
    staleTime: 60_000,
  });
  const [rejecting, setRejecting] = useState<OvertimeToApprove | null>(null);
  const [reason, setReason] = useState("");

  const decideAct = useMutation({
    mutationFn: (input: {
      id: string;
      action: "approve" | "reject";
      comment?: string | null;
      expectedHours: number;
    }) => decide({ data: input }),
    onSuccess: (result) => {
      toast.success(
        result.status === "approved"
          ? "Overtime approved. It is paid in the next payroll run."
          : "Overtime rejected. It will not be paid.",
      );
      setRejecting(null);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (error) => {
      toast.error(
        toUserMessage(error, "Could not save the decision. Try again."),
      );
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  if (query.isSuccess && query.data.length === 0) return null;

  return (
    <>
      <h2 className="mt-8 mb-2 text-sm font-semibold tracking-tight text-foreground">
        Overtime
        {query.isSuccess ? ` (${query.data.length})` : ""}
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        Hours worked over the daily or weekly limit. Only approved overtime is
        paid. Days that were checked out automatically never count.
      </p>
      <div className="space-y-2.5">
        <QueryState
          query={query}
          className="rounded-md border border-dashed py-8"
        >
          {(items) =>
            items.map((item) => (
              <div
                key={item.id}
                className="rounded-md border border-border bg-card p-3.5 text-card-foreground shadow-none"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">
                    {item.employee_name}
                  </span>
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {formatIstDate(item.work_date)}
                  </span>
                  <span className="text-sm font-medium tabular-nums">
                    {formatHours(item.hours)} overtime
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatHours(
                      Math.round((item.worked_minutes / 60) * 100) / 100,
                    )}{" "}
                    worked
                  </span>
                  <div className="ml-auto flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={decideAct.isPending}
                      onClick={() => {
                        setRejecting(item);
                        setReason("");
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      disabled={decideAct.isPending}
                      onClick={() =>
                        decideAct.mutate({
                          id: item.id,
                          action: "approve",
                          expectedHours: item.hours,
                        })
                      }
                    >
                      Approve
                    </Button>
                  </div>
                </div>
              </div>
            ))
          }
        </QueryState>
      </div>

      <Dialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject overtime</DialogTitle>
            <DialogDescription>
              {rejecting
                ? `${rejecting.employee_name}'s ${formatHours(rejecting.hours)} on ${formatIstDate(rejecting.work_date)} will not be paid. Your reason is kept with the decision.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="overtime-reject-reason">Reason</Label>
            <Textarea
              id="overtime-reject-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)}>
              Cancel
            </Button>
            <Button
              disabled={!reason.trim() || decideAct.isPending}
              onClick={() => {
                if (!rejecting) return;
                decideAct.mutate({
                  id: rejecting.id,
                  action: "reject",
                  comment: reason,
                  expectedHours: rejecting.hours,
                });
              }}
            >
              Reject overtime
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
