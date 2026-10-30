import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import {
  batchDecideLeaveRequests,
  decideLeaveCancellation,
  decideLeaveRequest,
  overrideLeaveRequest,
} from "@/lib/approvals.functions";
import { approveCompOffCredit } from "@/lib/leave-balance.functions";

import type { DeferredCommit, Setter, WaitingItem } from "../helpers";

interface UseApprovalsActionsInput {
  nameById: Map<string, string>;
  visibleWaiting: WaitingItem[];
  comment: string;
  setOpen: Setter<string | null>;
  setComment: Setter<string>;
  setHiddenIds: Setter<Set<string>>;
  setFocusedIndex: Setter<number>;
  setSelectedIds: Setter<Set<string>>;
  setBatchModalOpen: Setter<boolean>;
  setBatchApproveComment: Setter<string>;
}

export function useApprovalsActions({
  nameById,
  visibleWaiting,
  comment,
  setOpen,
  setComment,
  setHiddenIds,
  setFocusedIndex,
  setSelectedIds,
  setBatchModalOpen,
  setBatchApproveComment,
}: UseApprovalsActionsInput) {
  const queryClient = useQueryClient();
  const deferredCommitsRef = useRef<Map<string, DeferredCommit>>(new Map());

  const decide = useServerFn(decideLeaveRequest);
  const override = useServerFn(overrideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);
  const decideCancel = useServerFn(decideLeaveCancellation);
  const approveCredit = useServerFn(approveCompOffCredit);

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
  }, [decide, override, queryClient, setHiddenIds]);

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
    [decide, override, queryClient, setHiddenIds],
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
      setHiddenIds,
      setFocusedIndex,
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
