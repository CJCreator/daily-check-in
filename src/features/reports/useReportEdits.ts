import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { toastError } from "@/lib/friendly-error";

import type { AttendanceEntry } from "@/lib/attendance";
import {
  batchOverrideAttendanceEntries,
  overrideAttendanceEntry,
} from "@/lib/approvals.functions";

import type { Cell, PendingCellCommit } from "./types";

/** Edit state and write paths for the report: single-cell undo queue and bulk edit. */
export function useReportEdits({
  month,
  me,
  grid,
}: {
  month: string;
  me: { userId?: string | null } | null | undefined;
  grid: Map<string, Map<string, Cell>>;
}) {
  const [cell, setCell] = useState<{
    employeeId: string;
    date: string;
    name: string;
    leaveRequestId: string | null;
  } | null>(null);
  const [pendingOverrideCode, setPendingOverrideCode] = useState<
    string | null | "CLEAR"
  >(null);
  const [cellReason, setCellReason] = useState("");
  const [bulkReason, setBulkReason] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkProgress, setBulkProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const queryClient = useQueryClient();
  const overrideFn = useServerFn(overrideAttendanceEntry);
  const batchOverrideFn = useServerFn(batchOverrideAttendanceEntries);
  // Single-cell direct query cache patcher (<400ms feedback, no full month refetch)
  const patchEntriesCache = useCallback(
    (
      empId: string,
      date: string,
      codeId: string | null,
      userId?: string | null,
    ) => {
      const queryKey = ["entries", month, "all"];
      const previous =
        queryClient.getQueryData<AttendanceEntry[]>(queryKey) ?? [];
      let updated: AttendanceEntry[];
      if (codeId === null) {
        updated = previous.filter(
          (e) => !(e.employee_id === empId && e.date === date),
        );
      } else {
        const idx = previous.findIndex(
          (e) => e.employee_id === empId && e.date === date,
        );
        if (idx >= 0) {
          updated = [...previous];
          updated[idx] = {
            ...updated[idx]!,
            code_id: codeId,
            approval_state: "approved",
            leave_request_id: null,
          };
        } else {
          updated = [
            ...previous,
            {
              id: `opt-${empId}-${date}`,
              employee_id: empId,
              date,
              code_id: codeId,
              note: null,
              approval_state: "approved",
              leave_request_id: null,
              created_by: userId ?? null,
            },
          ];
        }
      }
      queryClient.setQueryData(queryKey, updated);
    },
    [month, queryClient],
  );

  // Deferred 5-second undo queue for single-cell edits
  const pendingCellCommitsRef = useRef<Map<string, PendingCellCommit>>(
    new Map(),
  );

  const flushAllPendingCellCommits = useCallback(async () => {
    const commits = Array.from(pendingCellCommitsRef.current.values());
    if (commits.length === 0) return;
    pendingCellCommitsRef.current.clear();

    for (const c of commits) {
      clearTimeout(c.timeoutId);
      try {
        await overrideFn({
          data: {
            employeeId: c.employeeId,
            date: c.date,
            codeId: c.newCodeId,
            leaveRequestId: c.leaveRequestId,
            reason: c.reason,
          },
        });
      } catch (err) {
        patchEntriesCache(c.employeeId, c.date, c.previousCodeId, me?.userId);
        toast.error(
          `Failed to update attendance for ${c.employeeName}: ${(err as Error).message}`,
        );
      }
    }
    queryClient.invalidateQueries({ queryKey: ["requests"] });
  }, [overrideFn, me?.userId, patchEntriesCache, queryClient]);

  useEffect(() => {
    const onBeforeUnload = () => {
      flushAllPendingCellCommits();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushAllPendingCellCommits();
    };
  }, [flushAllPendingCellCommits]);

  const handleApplyCellEdit = useCallback(
    async (newCodeId: string | null) => {
      if (!cell) return;
      const { employeeId, date, name, leaveRequestId } = cell;
      const reason = cellReason.trim();
      if (!reason) return;
      setCell(null);
      setPendingOverrideCode(null);
      setCellReason("");

      // Flush any prior commit immediately
      await flushAllPendingCellCommits();

      const existingEntry = (
        queryClient.getQueryData<AttendanceEntry[]>([
          "entries",
          month,
          "all",
        ]) ?? []
      ).find((e) => e.employee_id === employeeId && e.date === date);
      const previousCodeId = existingEntry?.code_id ?? null;

      // Optimistically patch cache directly (<400ms feedback, no month refetch)
      patchEntriesCache(employeeId, date, newCodeId, me?.userId);

      const key = `${employeeId}|${date}`;
      const commitItem: PendingCellCommit = {
        employeeId,
        employeeName: name,
        date,
        previousCodeId,
        newCodeId,
        leaveRequestId,
        reason,
        timeoutId: setTimeout(async () => {
          pendingCellCommitsRef.current.delete(key);
          try {
            await overrideFn({
              data: {
                employeeId,
                date,
                codeId: newCodeId,
                leaveRequestId,
                reason,
              },
            });
            queryClient.invalidateQueries({ queryKey: ["requests"] });
          } catch (err) {
            patchEntriesCache(employeeId, date, previousCodeId, me?.userId);
            toast.error(
              `Failed to update attendance for ${name}: ${(err as Error).message}`,
            );
          }
        }, 5000),
      };

      pendingCellCommitsRef.current.set(key, commitItem);

      toast(`Attendance updated for ${name} (${date})`, {
        duration: 5000,
        action: {
          label: "Undo",
          onClick: () => {
            clearTimeout(commitItem.timeoutId);
            pendingCellCommitsRef.current.delete(key);
            patchEntriesCache(employeeId, date, previousCodeId, me?.userId);
            toast.info(`Undid attendance change for ${name}`);
          },
        },
      });
    },
    [
      cell,
      flushAllPendingCellCommits,
      queryClient,
      month,
      patchEntriesCache,
      me?.userId,
      overrideFn,
      cellReason,
    ],
  );
  function exitBulk() {
    setBulkMode(false);
    setSelected(new Set());
    setBulkProgress(null);
  }

  /** Apply one code (or clear) to every selected cell in a single batch server function call. */
  async function applyBulk(codeId: string | null) {
    const keys = Array.from(selected);
    const reason = bulkReason.trim();
    if (keys.length === 0 || !reason) return;
    setBulkProgress({ done: 0, total: keys.length });

    const queryKey = ["entries", month, "all"];
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<AttendanceEntry[]>(queryKey);

    // Optimistic update
    if (previous) {
      const updatedMap = new Map(
        previous.map((e) => [`${e.employee_id}|${e.date}`, e]),
      );
      for (const key of keys) {
        const [employeeId, date] = key.split("|") as [string, string];
        if (codeId === null) {
          updatedMap.delete(key);
        } else {
          const existing = updatedMap.get(key);
          if (existing) {
            updatedMap.set(key, {
              ...existing,
              code_id: codeId,
              approval_state: "approved",
              leave_request_id: null,
            });
          } else {
            updatedMap.set(key, {
              id: `opt-${employeeId}-${date}`,
              employee_id: employeeId,
              date,
              code_id: codeId,
              note: null,
              approval_state: "approved",
              leave_request_id: null,
              created_by: me?.userId ?? null,
            });
          }
        }
      }
      queryClient.setQueryData(queryKey, Array.from(updatedMap.values()));
    }

    const entriesToUpdate = keys.map((key) => {
      const [employeeId, date] = key.split("|") as [string, string];
      const existing = grid.get(employeeId)?.get(date) ?? null;
      return {
        employeeId,
        date,
        codeId,
        leaveRequestId: existing?.leaveRequestId ?? null,
      };
    });

    try {
      const CHUNK_SIZE = 50;
      setBulkProgress({ done: 0, total: entriesToUpdate.length });
      for (let i = 0; i < entriesToUpdate.length; i += CHUNK_SIZE) {
        const chunk = entriesToUpdate.slice(i, i + CHUNK_SIZE);
        await batchOverrideFn({ data: { entries: chunk, reason } });
        setBulkProgress({
          done: Math.min(i + chunk.length, entriesToUpdate.length),
          total: entriesToUpdate.length,
        });
      }
      toast.success(
        `Updated ${keys.length} ${keys.length === 1 ? "day" : "days"}`,
      );
      setSelected(new Set());
      setBulkProgress(null);
    } catch (e) {
      if (previous) {
        queryClient.setQueryData(queryKey, previous);
      }
      setBulkProgress(null);
      toastError(e, "Couldn't update those days. Please try again.");
    } finally {
      queryClient.invalidateQueries({ queryKey: ["requests"] });
    }
  }

  return {
    cell,
    setCell,
    pendingOverrideCode,
    setPendingOverrideCode,
    cellReason,
    setCellReason,
    bulkReason,
    setBulkReason,
    bulkMode,
    setBulkMode,
    selected,
    setSelected,
    bulkProgress,
    handleApplyCellEdit,
    exitBulk,
    applyBulk,
  };
}
