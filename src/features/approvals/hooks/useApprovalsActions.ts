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
import { scopedRequestsQuery, type RequestWithEvents } from "@/lib/data";
import { queryKeys } from "@/lib/queryKeys";
import { approveCompOffCredit } from "@/lib/leave-balance.functions";

import type { Setter, WaitingItem } from "../helpers";

export { createPendingStore } from "@/lib/pending-store";
export type { PendingStore } from "@/lib/pending-store";

interface UseApprovalsActionsInput {
  nameById?: Map<string, string>;
  visibleWaiting?: WaitingItem[];
  comment?: string;
  setOpen?: Setter<string | null>;
  setComment?: Setter<string>;
  setHiddenIds?: Setter<Set<string>>;
  setFocusedIndex?: Setter<number>;
  setSelectedIds?: Setter<Set<string>>;
  setBatchModalOpen?: Setter<boolean>;
  setBatchApproveComment?: Setter<string>;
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
  visibleWaiting,
  comment = "",
  setOpen,
  setComment,
  setFocusedIndex,
  setSelectedIds,
  setBatchModalOpen,
  setBatchApproveComment,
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
          comment: input.comment ?? (comment.trim() || null),
          convertToLwp: input.convertToLwp ?? false,
        },
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({
        queryKey: scopedRequestsQuery.queryKey,
      });
      const previous = queryClient.getQueryData<RequestWithEvents[]>(
        scopedRequestsQuery.queryKey,
      );
      if (previous) {
        queryClient.setQueryData(
          scopedRequestsQuery.queryKey,
          previous.filter((r) => r.id !== input.requestId),
        );
      }
      setOpen?.(null);
      setComment?.("");
      return { previous };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          scopedRequestsQuery.queryKey,
          context.previous,
        );
      }
      toast.error(e.message);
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
          comment: input.comment ?? (comment.trim() || null),
        },
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({
        queryKey: scopedRequestsQuery.queryKey,
      });
      const previous = queryClient.getQueryData<RequestWithEvents[]>(
        scopedRequestsQuery.queryKey,
      );
      if (previous) {
        queryClient.setQueryData(
          scopedRequestsQuery.queryKey,
          previous.filter((r) => r.id !== input.requestId),
        );
      }
      setOpen?.(null);
      setComment?.("");
      return { previous };
    },
    onError: (e: Error, _, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          scopedRequestsQuery.queryKey,
          context.previous,
        );
      }
      toast.error(e.message);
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
        queryKey: scopedRequestsQuery.queryKey,
      });
      const previous = queryClient.getQueryData<RequestWithEvents[]>(
        scopedRequestsQuery.queryKey,
      );
      if (previous) {
        const idSet = new Set(input.requestIds);
        queryClient.setQueryData(
          scopedRequestsQuery.queryKey,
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
        queryClient.setQueryData(
          scopedRequestsQuery.queryKey,
          context.previous,
        );
      }
      toast.error(e.message);
    },
    onSuccess: (result) => {
      toast.success(`Successfully approved ${result.count} request(s).`);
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
      toast.error(e.message);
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
