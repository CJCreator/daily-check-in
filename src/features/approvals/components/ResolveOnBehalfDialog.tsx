import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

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
import { formatDayShortIst } from "@/lib/format";
import { forceResolveLeaveRequest } from "@/lib/approvals.functions";
import type { RequestWithEvents } from "@/lib/data";
import { toastError } from "@/lib/friendly-error";
import { queryKeys } from "@/lib/queryKeys";

/** Events that mean the Approval Sweep (or the route itself) handed a request to HR. */
const ESCALATION_ACTIONS = new Set(["escalated_to_admin", "needs_review"]);

/** A pending request that has been escalated to HR and is waiting for Resolve on Behalf. */
export function isEscalatedToHr(request: RequestWithEvents): boolean {
  return (
    request.status === "pending" &&
    (request.events ?? []).some((e) => ESCALATION_ACTIONS.has(e.action))
  );
}

type Target = {
  requestId: string;
  employeeName: string;
  date: string;
  action: "approve" | "reject";
};

interface ResolveOnBehalfDialogProps {
  target: Target | null;
  onClose: () => void;
}

/**
 * Resolve on Behalf (HR only): HR approves or rejects a stuck request in place of its approver.
 * A written reason is required for both, and the server records it in the audit log.
 */
export function ResolveOnBehalfDialog({
  target,
  onClose,
}: ResolveOnBehalfDialogProps) {
  const queryClient = useQueryClient();
  const resolve = useServerFn(forceResolveLeaveRequest);
  const [reason, setReason] = useState("");
  const [convertToLwp, setConvertToLwp] = useState(false);

  const mutation = useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "approve" | "reject";
      comment: string;
      convertToLwp?: boolean;
    }) => resolve({ data: input }),
    onSuccess: (_result, input) => {
      toast.success(
        input.action === "approve"
          ? "Approved on behalf of the approver."
          : "Rejected on behalf of the approver.",
      );
      setReason("");
      setConvertToLwp(false);
      onClose();
    },
    onError: (e: Error) => toastError(e),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.requests.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.entries.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
  });

  const approving = target?.action === "approve";
  const trimmed = reason.trim();

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          setReason("");
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {approving
              ? "Resolve on behalf: approve"
              : "Resolve on behalf: reject"}
          </DialogTitle>
          <DialogDescription id="resolve-on-behalf-description">
            You are deciding the request for{" "}
            <span className="font-semibold text-foreground">
              {target?.employeeName}
            </span>{" "}
            on{" "}
            <span className="font-semibold text-foreground">
              {target?.date ? formatDayShortIst(target.date) : ""}
            </span>{" "}
            in place of the approver it is stuck with.{" "}
            {approving
              ? "Approving completes every remaining step."
              : "Rejecting ends the request."}{" "}
            Your name and reason are saved in the audit log and shown to the
            employee.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1 py-2 text-xs">
          <Label htmlFor="resolve-on-behalf-reason" className="text-xs">
            Reason (required)
          </Label>
          <Textarea
            id="resolve-on-behalf-reason"
            aria-describedby="resolve-on-behalf-description"
            aria-required
            required
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            placeholder="For example: manager has left; confirmed with the team lead."
            className="min-h-[70px] text-xs resize-none"
          />
        </div>

        {approving && (
          <label className="flex cursor-pointer select-none items-center gap-2 pb-1">
            <input
              type="checkbox"
              id="resolve-convert-lwp"
              checked={convertToLwp}
              onChange={(e) => setConvertToLwp(e.target.checked)}
              className="size-4 cursor-pointer rounded border-input accent-primary"
            />
            <span className="text-xs font-medium text-foreground">
              Convert to LWP: turn any balance shortfall into Loss of Pay for
              the excess days
            </span>
          </label>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setReason("");
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            variant={approving ? "default" : "destructive"}
            size="sm"
            disabled={!trimmed || mutation.isPending || !target}
            onClick={() => {
              if (!target || !trimmed) return;
              mutation.mutate({
                requestId: target.requestId,
                action: target.action,
                comment: trimmed,
                convertToLwp: approving && convertToLwp,
              });
            }}
          >
            {mutation.isPending
              ? "Saving…"
              : approving
                ? "Approve on behalf"
                : "Reject on behalf"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface StuckRequestsSectionProps {
  requests: RequestWithEvents[];
  nameById: Map<string, string>;
  codeChip: (codeId: string) => ReactNode;
}

/** HR-only list of requests escalated to HR, each with "Resolve on behalf". Renders nothing when empty. */
export function StuckRequestsSection({
  requests,
  nameById,
  codeChip,
}: StuckRequestsSectionProps) {
  const [target, setTarget] = useState<Target | null>(null);
  if (requests.length === 0) return null;

  const open = (request: RequestWithEvents, action: "approve" | "reject") =>
    setTarget({
      requestId: request.id,
      employeeName: nameById.get(request.employee_id) ?? "Employee",
      date: request.date,
      action,
    });

  return (
    <>
      <h2 className="mt-6 mb-1 text-sm font-semibold tracking-tight text-foreground">
        Stuck requests escalated to HR
      </h2>
      <p className="mb-2 text-xs text-muted-foreground">
        These requests timed out on their final step or are waiting on an
        approver who has left. They are never approved automatically. Resolve
        each one on behalf of the approver, with a reason.
      </p>
      <div className="space-y-2">
        {requests.map((request) => {
          const escalation = [...(request.events ?? [])]
            .reverse()
            .find((e) => ESCALATION_ACTIONS.has(e.action));
          return (
            <div
              key={request.id}
              className="rounded-md border border-border bg-card p-3 text-card-foreground shadow-none"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {nameById.get(request.employee_id) ?? "Employee"}
                </span>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {formatDayShortIst(request.date)}
                </span>
                {codeChip(request.code_id)}
                <div className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => open(request, "reject")}
                  >
                    Reject on behalf
                  </Button>
                  <Button size="sm" onClick={() => open(request, "approve")}>
                    Approve on behalf
                  </Button>
                </div>
              </div>
              {escalation?.comment && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {escalation.comment}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <ResolveOnBehalfDialog target={target} onClose={() => setTarget(null)} />
    </>
  );
}
