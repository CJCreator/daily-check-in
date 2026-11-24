import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";

import {
  batchDecideLeaveRequests,
  decideLeaveCancellation,
  decideLeaveRequest,
  overrideLeaveRequest,
} from "@/lib/approvals.functions";
import { approveCompOffCredit } from "@/lib/leave-balance.functions";
import { meQuery } from "@/lib/data";
import { createPendingStore } from "@/lib/pending-store";

import type { DeferredCommit, Setter, WaitingItem } from "../helpers";

export { createPendingStore } from "@/lib/pending-store";
export type { PendingStore } from "@/lib/pending-store";

export interface PendingApproval {
  /** The leave request id; the record is keyed by it. */
  id: string;
  isOverride: boolean;
  comment: string | null;
  convertToLwp?: boolean;
}

/** Root store; the hook uses `forUser(userId)` so records never cross users. */
const pendingApprovalStores = createPendingStore<PendingApproval>(
  "checkindaily.pendingApprovals.v1",
);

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
  const { data: me } = useQuery(meQuery);
  const userId = me?.userId ?? null;
  // Records are read and written for the signed-in user only; no user, no persistence.
  const pendingApprovals = useMemo(
    () => pendingApprovalStores.forUser(userId),
    [userId],
  );
  const deferredCommitsRef = useRef<Map<string, DeferredCommit>>(new Map());
  // Request ids whose commit is on the wire; replay skips these.
  const inFlightRef = useRef<Set<string>>(new Set());
  // Latest retry action, read by toasts that outlive the render that made them.
  const retryRef = useRef<(requestId: string) => void>(() => undefined);

  const decide = useServerFn(decideLeaveRequest);
  const override = useServerFn(overrideLeaveRequest);
  const batchDecide = useServerFn(batchDecideLeaveRequests);
  const decideCancel = useServerFn(decideLeaveCancellation);
  const approveCredit = useServerFn(approveCompOffCredit);

  // Sends one approval and clears its durable record once the server has answered
  // (either way). If the page is torn down mid-call the record stays for replay.
  const commitRecord = useCallback(
    async (record: PendingApproval) => {
      inFlightRef.current.add(record.id);
      try {
        if (record.isOverride) {
          return await override({
            data: {
              requestId: record.id,
              action: "approve" as const,
              comment: record.comment ?? null,
            },
          });
        }
        return await decide({
          data: {
            requestId: record.id,
            action: "approve" as const,
            comment: record.comment ?? null,
            convertToLwp: record.convertToLwp ?? false,
          },
        });
      } finally {
        inFlightRef.current.delete(record.id);
        pendingApprovals.remove(record.id);
      }
    },
    [decide, override, pendingApprovals],
  );

  const toRecord = (item: DeferredCommit): PendingApproval => ({
    id: item.requestId,
    isOverride: item.isOverride,
    comment: item.comment ?? null,
    convertToLwp: item.convertToLwp ?? false,
  });

  const rollbackHidden = useCallback(
    (requestId: string) => {
      setHiddenIds((prev) => {
        const next = new Set(prev);
        next.delete(requestId);
        return next;
      });
    },
    [setHiddenIds],
  );

  const invalidateAfterCommit = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["requests"] });
    queryClient.invalidateQueries({ queryKey: ["entries"] });
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }, [queryClient]);

  // Flush all pending deferred commits to the server immediately
  const flushAllPendingCommits = useCallback(async () => {
    const commits = Array.from(deferredCommitsRef.current.values());
    if (commits.length === 0) return;
    deferredCommitsRef.current.clear();
    // Mark every commit in flight up front so replay cannot pick a later one.
    for (const item of commits) inFlightRef.current.add(item.requestId);

    for (const item of commits) {
      clearTimeout(item.timeoutId);
      try {
        await commitRecord(toRecord(item));
      } catch (err: any) {
        // Rollback item on failure and offer retry
        rollbackHidden(item.requestId);
        toast.error(`Approval failed: ${err.message}`, {
          action: {
            label: "Retry",
            onClick: () => retryRef.current(item.requestId),
          },
        });
      }
    }
    invalidateAfterCommit();
  }, [commitRecord, invalidateAfterCommit, rollbackHidden]);

  // Commit on unmount / navigation, and on unload. The unload fetch may not
  // finish; the durable record covers that case.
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
        await commitRecord(toRecord(item));
        invalidateAfterCommit();
      } catch (err: any) {
        // Rollback row on failure and offer retry
        rollbackHidden(item.requestId);
        toast.error(`Approval failed for ${item.empName}: ${err.message}`, {
          action: {
            label: "Retry",
            onClick: () => retryRef.current(item.requestId),
          },
        });
      }
    },
    [commitRecord, invalidateAfterCommit, rollbackHidden],
  );

  // Replay approvals whose commit was interrupted by a page close. Runs on load
  // and whenever the callbacks change; in-flight and deferred ids are skipped.
  useEffect(() => {
    for (const record of pendingApprovals.list()) {
      if (
        inFlightRef.current.has(record.id) ||
        deferredCommitsRef.current.has(record.id)
      ) {
        continue;
      }
      inFlightRef.current.add(record.id);
      setHiddenIds((prev) => new Set([...prev, record.id]));
      commitRecord(record)
        .then(() => {
          toast.success("An approval interrupted by a page close was saved.");
        })
        .catch((err: any) => {
          rollbackHidden(record.id);
          toast.error(
            `An approval interrupted by a page close was not saved: ${err?.message ?? "unknown error"}`,
          );
        })
        .finally(() => {
          inFlightRef.current.delete(record.id);
          invalidateAfterCommit();
        });
    }
  }, [
    commitRecord,
    invalidateAfterCommit,
    pendingApprovals,
    rollbackHidden,
    setHiddenIds,
  ]);

  // 1-action approve with 5-second deferred Undo
  const handleApproveWithDeferredUndo = useCallback(
    async (
      requestId: string,
      requestData: any,
      isOverride = false,
      approveComment?: string | null,
      convertToLwp = false,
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
        convertToLwp,
        timeoutId: setTimeout(() => {
          executeDeferredCommit(item);
        }, 5000),
      };

      deferredCommitsRef.current.set(requestId, item);
      // Persist before the undo window opens so a close inside it is recoverable.
      pendingApprovals.put(toRecord(item));

      toast(`Approved request for ${empName} (${date})`, {
        duration: 5000,
        action: {
          label: "Undo",
          onClick: () => {
            clearTimeout(item.timeoutId);
            deferredCommitsRef.current.delete(requestId);
            pendingApprovals.remove(requestId);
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
      pendingApprovals,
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

  // Keep the retry toast pointed at the latest mutation without listing it as a dependency.
  useEffect(() => {
    retryRef.current = (requestId) =>
      act.mutate({ requestId, action: "approve" });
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
