import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { toastError } from "@/lib/friendly-error";

import type { AttendanceEntry } from "@/lib/attendance";
import {
  batchOverrideAttendanceEntries,
  overrideAttendanceEntry,
} from "@/lib/approvals.functions";

import { createCellEditLedger, createInFlightSaves } from "./cell-edit-ledger";
import {
  createUndoableCommit,
  restoreAllowedAfterSave,
} from "./undoable-commit";
import type { Cell } from "./types";

const CANNOT_UNDO_MESSAGE =
  "This change is already saved and can't be undone, because it replaced a leave request or a half-day. Edit the day again instead.";

/** Thrown by an undo that cannot put the old rows back, for example after leave requests were withdrawn. */
class CannotRestoreError extends Error {}

type UndoableCellEdit = ReturnType<typeof createUndoableCommit>;

function optimisticRow(
  employeeId: string,
  date: string,
  codeId: string,
  userId: string | null | undefined,
): AttendanceEntry {
  return {
    id: `opt-${employeeId}-${date}`,
    employee_id: employeeId,
    date,
    code_id: codeId,
    slot: "full_day",
    note: null,
    approval_state: "approved",
    leave_request_id: null,
    created_by: userId ?? null,
  };
}

/** Edit state and write paths for the report: single-cell undo queue and bulk edit. */
export function useReportEdits({
  month,
  me,
  grid,
}: {
  month: string;
  me: { userId?: string | null } | null | undefined;
  grid: Map<string, Map<string, Cell[]>>;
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

  const entriesKey = useMemo(() => ["entries", month, "all"], [month]);

  /** Replaces every cached row of one employee and day (both halves included) with `rows`. */
  const patchEntriesCache = useCallback(
    (empId: string, date: string, rows: AttendanceEntry[]) => {
      const previous =
        queryClient.getQueryData<AttendanceEntry[]>(entriesKey) ?? [];
      const others = previous.filter(
        (e) => !(e.employee_id === empId && e.date === date),
      );
      queryClient.setQueryData(entriesKey, [...others, ...rows]);
    },
    [entriesKey, queryClient],
  );

  const rowsForDay = useCallback(
    (empId: string, date: string) =>
      (queryClient.getQueryData<AttendanceEntry[]>(entriesKey) ?? []).filter(
        (e) => e.employee_id === empId && e.date === date,
      ),
    [entriesKey, queryClient],
  );

  // Saves not yet written, by employee and day. Flushing commits them all.
  const pendingCellCommitsRef = useRef<Map<string, UndoableCellEdit>>(
    new Map(),
  );
  // The latest edit per day. Only that edit's Undo may run.
  const latestCellEditRef = useRef(createCellEditLedger<UndoableCellEdit>());
  // Saves that have started, so a later edit of the day reads what they actually left.
  const inFlightSavesRef = useRef(createInFlightSaves());

  const flushAllPendingCellCommits = useCallback(async () => {
    const commits = Array.from(pendingCellCommitsRef.current.values());
    pendingCellCommitsRef.current.clear();
    for (const commit of commits) {
      await commit.commit();
    }
  }, []);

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

      // Save any earlier edit first, so only this one can still be undone.
      await flushAllPendingCellCommits();
      const dayKey = `${employeeId}|${date}`;
      await inFlightSavesRef.current.settled(dayKey);

      const previousRows = rowsForDay(employeeId, date);
      const previousRow =
        previousRows.length === 1 ? (previousRows[0] ?? null) : null;
      // Undo can only write the old state back when the day was one approved full-day row
      // (or empty) and nothing else was attached. The save may still withdraw leave requests,
      // so the restore re-checks that.
      const reversible =
        leaveRequestId === null &&
        (previousRows.length === 0 ||
          (previousRow !== null &&
            (previousRow.slot ?? "full_day") === "full_day" &&
            previousRow.approval_state === "approved" &&
            !previousRow.leave_request_id));
      const previousCodeId = previousRow?.code_id ?? null;
      const userId = me?.userId;

      // Optimistic patch: the day shows the new code at once.
      patchEntriesCache(
        employeeId,
        date,
        newCodeId === null
          ? []
          : [optimisticRow(employeeId, date, newCodeId, userId)],
      );

      let withdrawnRequests: number | undefined;

      const writeCell = async (): Promise<boolean> => {
        if (pendingCellCommitsRef.current.get(dayKey) === item) {
          pendingCellCommitsRef.current.delete(dayKey);
        }
        try {
          const result = (await overrideFn({
            data: {
              employeeId,
              date,
              codeId: newCodeId,
              leaveRequestId,
              reason,
            },
          })) as
            { withdrawnRequests?: number; warning?: string | null } | undefined;
          withdrawnRequests = result?.withdrawnRequests;
          if (result?.warning) toast.warning(result.warning);
          queryClient.invalidateQueries({ queryKey: ["requests"] });
          return true;
        } catch (err) {
          // A later edit of this day is already on screen, so only the latest edit may roll back.
          if (latestCellEditRef.current.isLatest(dayKey, item)) {
            patchEntriesCache(employeeId, date, previousRows);
          }
          toastError(err, `Couldn't update attendance for ${name}.`);
          return false;
        }
      };
      const save = () => {
        const run = writeCell();
        inFlightSavesRef.current.track(dayKey, run);
        return run;
      };

      const restore = reversible
        ? async () => {
            if (!restoreAllowedAfterSave(withdrawnRequests)) {
              throw new CannotRestoreError();
            }
            await overrideFn({
              data: {
                employeeId,
                date,
                codeId: previousCodeId,
                leaveRequestId: null,
                reason: `Undo: ${reason}`,
              },
            });
            patchEntriesCache(employeeId, date, previousRows);
          }
        : null;

      const item: UndoableCellEdit = createUndoableCommit({
        delayMs: 5000,
        save,
        restore,
      });
      pendingCellCommitsRef.current.set(dayKey, item);
      latestCellEditRef.current.record(dayKey, item);

      const undo = async () => {
        if (!latestCellEditRef.current.isLatest(dayKey, item)) {
          toast.info(
            "This day was changed again. Undo the later change first.",
          );
          return;
        }
        try {
          const outcome = await item.undo();
          if (outcome === "not_saved") return;
          if (outcome === "cannot_restore") {
            toast.error(CANNOT_UNDO_MESSAGE);
            return;
          }
          patchEntriesCache(employeeId, date, previousRows);
          toast.info(`Undid attendance change for ${name}`);
        } catch (err) {
          if (err instanceof CannotRestoreError) {
            toast.error(CANNOT_UNDO_MESSAGE);
            return;
          }
          toastError(err, "Couldn't undo the change.");
          queryClient.invalidateQueries({ queryKey: entriesKey });
        }
      };

      toast(`Attendance updated for ${name} (${date})`, {
        duration: 5000,
        action: {
          label: "Undo",
          onClick: () => {
            void undo();
          },
        },
      });
    },
    [
      cell,
      flushAllPendingCellCommits,
      rowsForDay,
      patchEntriesCache,
      me?.userId,
      overrideFn,
      queryClient,
      entriesKey,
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
    // The bulk edit replaces these days, so a pending single-cell Undo must not restore them.
    latestCellEditRef.current.forget(keys);

    // Save pending single-cell edits first, so the bulk write does not race them.
    await flushAllPendingCellCommits();
    // Single-cell saves already running on these days must finish before the bulk write.
    await Promise.all(keys.map((key) => inFlightSavesRef.current.settled(key)));

    await queryClient.cancelQueries({ queryKey: entriesKey });
    const previous = queryClient.getQueryData<AttendanceEntry[]>(entriesKey);

    // Optimistic update: drop the selected days (both halves) and add one full-day row each.
    // Everyone else's rows stay.
    if (previous) {
      const selectedKeys = new Set(keys);
      const kept = previous.filter(
        (e) => !selectedKeys.has(`${e.employee_id}|${e.date}`),
      );
      const added =
        codeId === null
          ? []
          : keys.map((key) => {
              const [employeeId, date] = key.split("|") as [string, string];
              return optimisticRow(employeeId, date, codeId, me?.userId);
            });
      queryClient.setQueryData(entriesKey, [...kept, ...added]);
    }

    const entriesToUpdate = keys.map((key) => {
      const [employeeId, date] = key.split("|") as [string, string];
      const leaveRequestId =
        grid
          .get(employeeId)
          ?.get(date)
          ?.find((c) => c.leaveRequestId)?.leaveRequestId ?? null;
      return { employeeId, date, codeId, leaveRequestId };
    });

    try {
      const CHUNK_SIZE = 50;
      setBulkProgress({ done: 0, total: entriesToUpdate.length });
      let bulkWarning: string | null = null;
      for (let i = 0; i < entriesToUpdate.length; i += CHUNK_SIZE) {
        const chunk = entriesToUpdate.slice(i, i + CHUNK_SIZE);
        const result = await batchOverrideFn({
          data: { entries: chunk, reason },
        });
        bulkWarning ??= result.warning;
        setBulkProgress({
          done: Math.min(i + chunk.length, entriesToUpdate.length),
          total: entriesToUpdate.length,
        });
      }
      toast.success(
        `Updated ${keys.length} ${keys.length === 1 ? "day" : "days"}`,
      );
      if (bulkWarning) toast.warning(bulkWarning);
      setSelected(new Set());
      setBulkProgress(null);
    } catch (e) {
      // Earlier chunks may already be saved, so reload the month instead of restoring `previous`.
      queryClient.invalidateQueries({ queryKey: entriesKey });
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
