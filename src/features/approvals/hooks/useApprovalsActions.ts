import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback } from "react";
import { toast } from "sonner";

import {
  batchDecideLeaveRequests,
  decideLeaveCancellation,
  decideLeaveRequest,
  overrideLeaveRequest,
} from "@/lib/approvals.functions";
import { requestQueueQuery, type RequestWithEvents } from "@/lib/data";
import { formatDayShortIst } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { queryKeys } from "@/lib/queryKeys";
import { approveCompOffCredit } from "@/lib/leave-balance.functions";
import { toUserMessage } from "@/lib/user-message";

import type { Setter, WaitingItem } from "../helpers";

export { createPendingStore } from "@/lib/pending-store";
export type { PendingStore } from "@/lib/pending-store";

interface UseApprovalsActionsInput {
  nameById?: Map<string, string>;
  visibleWaiting?: WaitingItem[];
  setOpen?: Setter<string | null>;
  setHiddenIds?: Setter<Set<string>>;
  setFocusedIndex?: Setter<number>;
  setSelectedIds?: Setter<Set<string>>;
  setBatchModalOpen?: Setter<boolean>;
  setBatchApproveComment?: Setter<string>;
  setBulkMode?: Setter<boolean>;
}

/** What to tell the approver when some of a bulk approval was refused. */
export function describeBatchFailures(
  result: {
    total: number;
    succeeded: string[];
    failed: { id: string; reason: string }[];
  },
  requests: { id: string; employee_id: string; date: string }[],
  nameById: Map<string, string>,
) {
  const lines = result.failed.map(({ id, reason }) => {
    const request = requests.find((r) => r.id === id);
    const who = request
      ? `${nameById.get(request.employee_id) ?? "Employee"} (${formatDayShortIst(request.date)})`
      : "One request";
    return `${who}: ${toUserMessage(reason, "Could not approve it.")}`;
  });
  const title = result.succeeded.length
    ? `Approved ${result.succeeded.length} of ${result.total}. ${result.failed.length} could not be approved.`
    : `None of the ${result.total} request${result.total === 1 ? "" : "s"} could be approved.`;
  return { title, lines, failedIds: result.failed.map((f) => f.id) };
}

/** Reads `visible_status` from a mutation result whose shape the server does not type. */
function visibleStatusOf(result: unknown): unknown {
  return typeof result === "object" &&
    result !== null &&
    "visible_status" in result
    ? result.visible_status
    : undefined;
}

export function useApprovalsActions({
  nameById,
  visibleWaiting,
  setOpen,
  setFocusedIndex,
  setSelectedIds,
  setBatchModalOpen,
  setBatchApproveComment,
  setBulkMode,
}: UseApprovalsActionsInput = {}) {
  const queryClient = useQueryClient();

  const decide = useServerFn(decideLeaveRequest);
  const override = useServerFn(overrideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);
  const decideCancel = useServerFn(decideLeaveCancellation);
  const approveCredit = useServerFn(approveCompOffCredit);

  const act = useMutation({
    mutationFn: async (input: {
      requestId: string;
      action: "approve" | "reject";
      comment?: string | null;
      convertToLwp?: boolean;
    }) =>
      decide({
        data: {
          requestId: input.requestId,
          action: input.action,
          comment: input.comment ?? null,
          convertToLwp: input.convertToLwp ?? false,
        },
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({
        queryKey: requestQueueQuery.queryKey,
      });
      const previous = queryClient.getQueryData<RequestWithEvents[]>(
        requestQueueQuery.queryKey,
      );
      if (previous) {
        queryClient.setQueryData(
          requestQueueQuery.queryKey,
          previous.filter((r) => r.id !== input.requestId),
        );
      }
      setOpen?.(null);
      return { previous };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous) {
        queryClient.setQueryData(requestQueueQuery.queryKey, context.previous);
      }
      toastError(e);
    },
    onSuccess: (result) => {
      toast.success(
        result?.visible_status === "approved"
          ? "Approved — the day now shows in its code colour."
          : "Decision recorded.",
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.requests.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.entries.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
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
          comment: input.comment ?? null,
        },
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({
        queryKey: requestQueueQuery.queryKey,
      });
      const previous = queryClient.getQueryData<RequestWithEvents[]>(
        requestQueueQuery.queryKey,
      );
      if (previous) {
        queryClient.setQueryData(
          requestQueueQuery.queryKey,
          previous.filter((r) => r.id !== input.requestId),
        );
      }
      setOpen?.(null);
      return { previous };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous) {
        queryClient.setQueryData(requestQueueQuery.queryKey, context.previous);
      }
      toastError(e);
    },
    onSuccess: (result: unknown) => {
      toast.success(
        visibleStatusOf(result) === "approved"
          ? "Signed off as skip-level manager — the day now shows in its code colour."
          : "Rejected as skip-level manager.",
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.requests.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.entries.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
  });

  const batchAct = useMutation({
    mutationFn: async (input: {
      requestIds: string[];
      action: "approve";
      comment?: string | null;
      convertToLwp?: boolean;
    }) =>
      batchDecide({
        data: {
          requestIds: input.requestIds,
          action: input.action,
          comment: input.comment ?? null,
          convertToLwp: input.convertToLwp ?? false,
        },
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({
        queryKey: requestQueueQuery.queryKey,
      });
      const previous = queryClient.getQueryData<RequestWithEvents[]>(
        requestQueueQuery.queryKey,
      );
      if (previous) {
        const idSet = new Set(input.requestIds);
        queryClient.setQueryData(
          requestQueueQuery.queryKey,
          previous.filter((r) => !idSet.has(r.id)),
        );
      }
      setSelectedIds?.(new Set());
      setBatchModalOpen?.(false);
      setBatchApproveComment?.("");
      return { previous };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous) {
        queryClient.setQueryData(requestQueueQuery.queryKey, context.previous);
      }
      toastError(e);
    },
    onSuccess: (result, _, context) => {
      if (result.failed.length === 0) {
        toast.success(`Successfully approved ${result.count} request(s).`);
        return;
      }
      const previous = context?.previous ?? [];
      const { title, lines, failedIds } = describeBatchFailures(
        result,
        previous,
        nameById ?? new Map(),
      );
      const done = new Set(result.succeeded);
      queryClient.setQueryData(
        requestQueueQuery.queryKey,
        previous.filter((r) => !done.has(r.id)),
      );
      setSelectedIds?.(new Set(failedIds));
      setBulkMode?.(true);
      toast.error(title, {
        description: lines.join("\n"),
        descriptionClassName: "whitespace-pre-line",
        duration: Infinity,
        closeButton: true,
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.requests.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.entries.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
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
      toastError(e);
    },
    onSuccess: (result) => {
      toast.success(
        result.outcome === "cancelled"
          ? "Cancellation approved — the leave is cancelled."
          : "Cancellation rejected — the leave still applies.",
      );
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.requests.all() });
      queryClient.invalidateQueries({ queryKey: queryKeys.entries.all() });
      queryClient.invalidateQueries({
        queryKey: queryKeys.leaveBalances.all(),
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
  });

  const approveCreditAct = useMutation({
    mutationFn: async (creditId: string) =>
      approveCredit({ data: { creditId } }),
    onError: (e: Error) => {
      toastError(e);
    },
    onSuccess: () => {
      toast.success("Comp-off credit approved — the balance is updated.");
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.compOffCredits.all(),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.leaveBalances.all(),
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.entries.all() });
    },
  });

  const handleApproveWithDeferredUndo = useCallback(
    async (
      requestId: string,
      _requestData: unknown,
      isOverride = false,
      approveComment?: string | null,
      convertToLwp = false,
    ): Promise<void> => {
      setFocusedIndex?.((prev) =>
        Math.min(prev, Math.max(0, (visibleWaiting?.length ?? 1) - 2)),
      );

      if (isOverride) {
        await actOverride.mutateAsync({
          requestId,
          action: "approve",
          comment: approveComment ?? null,
        });
        return;
      }
      await act.mutateAsync({
        requestId,
        action: "approve",
        comment: approveComment ?? null,
        convertToLwp,
      });
    },
    [act, actOverride, setFocusedIndex, visibleWaiting?.length],
  );

  return {
    act,
    actOverride,
    batchAct,
    cancelAct,
    approveCreditAct,
    handleApproveWithDeferredUndo,
  };
}

export type ApprovalsActions = ReturnType<typeof useApprovalsActions>;
