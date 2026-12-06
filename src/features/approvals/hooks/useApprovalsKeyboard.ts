import { useEffect, useRef } from "react";

import type { RequestWithEvents } from "@/lib/data";

import {
  REJECTION_PRESET_REASONS,
  type RejectDialogTarget,
  type Setter,
  type WaitingItem,
} from "../helpers";

export type ApprovalsShortcutAction = "next" | "prev" | "approve" | "reject";

export interface ApprovalsShortcutEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  /** True when the keydown target is a text field, select or contenteditable. */
  targetIsTextEntry: boolean;
}

export interface ApprovalsShortcutContext {
  /** True while any dialog, sheet or other modal surface is open. */
  dialogOpen: boolean;
  rowCount: number;
  focusedIndex: number;
  /** True only after the user has explicitly focused or navigated to a row. */
  armed: boolean;
}

/**
 * Decides what an approvals keydown should do. Pure so the rules are unit
 * testable without a DOM.
 *
 * - Cmd/Ctrl/Alt chords are never intercepted (Ctrl+A, Ctrl+R stay native).
 * - A/R act only on an explicitly focused row, never on Shift chords or
 *   auto-repeat, and never while a dialog is open.
 * - J/K navigate and are inactive while a dialog is open.
 */
export function resolveApprovalsShortcut(
  e: ApprovalsShortcutEvent,
  ctx: ApprovalsShortcutContext,
): ApprovalsShortcutAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  if (e.targetIsTextEntry || ctx.dialogOpen) return null;

  if (e.key === "j" || e.key === "J") return "next";
  if (e.key === "k" || e.key === "K") return "prev";

  const isApprove = e.key === "a" || e.key === "A";
  const isReject = e.key === "r" || e.key === "R";
  if (!isApprove && !isReject) return null;
  if (e.shiftKey || e.repeat) return null;
  if (!ctx.armed) return null;
  if (
    ctx.rowCount <= 0 ||
    ctx.focusedIndex < 0 ||
    ctx.focusedIndex >= ctx.rowCount
  ) {
    return null;
  }
  return isApprove ? "approve" : "reject";
}

const ROW_SELECTOR = '[role="article"][id^="approval-"]';
const ROW_ID_PREFIX = "approval-";
const OPEN_DIALOG_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

interface UseApprovalsKeyboardInput {
  visibleWaiting: WaitingItem[];
  focusedIndex: number;
  setFocusedIndex: Setter<number>;
  rejectDialogTarget: RejectDialogTarget | null;
  approveAllDialogOpen: boolean;
  batchModalOpen: boolean;
  handleApproveWithDeferredUndo: (
    requestId: string,
    requestData: RequestWithEvents,
    isOverride?: boolean,
    approveComment?: string | null,
    convertToLwp?: boolean,
  ) => Promise<void>;
  nameById: Map<string, string>;
  setRejectDialogTarget: Setter<RejectDialogTarget | null>;
  setSelectedPresetReason: Setter<string>;
  setSingleRejectReason: Setter<string>;
}

export function useApprovalsKeyboard({
  visibleWaiting,
  focusedIndex,
  setFocusedIndex,
  rejectDialogTarget,
  approveAllDialogOpen,
  batchModalOpen,
  handleApproveWithDeferredUndo,
  nameById,
  setRejectDialogTarget,
  setSelectedPresetReason,
  setSingleRejectReason,
}: UseApprovalsKeyboardInput) {
  // Set once the user focuses a row or navigates with J/K. A/R stay inert
  // until then, so the default focus index never approves by accident.
  const armedRef = useRef(false);

  // Keyboard navigation & controls: J/K focus, A approve, R reject
  useEffect(() => {
    const armFromRow = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const row = target.closest<HTMLElement>(ROW_SELECTOR);
      if (!row) return;
      armedRef.current = true;
      const requestId = row.id.slice(ROW_ID_PREFIX.length);
      const index = visibleWaiting.findIndex(
        ({ request }) => request.id === requestId,
      );
      if (index >= 0) setFocusedIndex(index);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const dialogOpen =
        rejectDialogTarget !== null ||
        approveAllDialogOpen ||
        batchModalOpen ||
        document.querySelector(OPEN_DIALOG_SELECTOR) !== null;

      const action = resolveApprovalsShortcut(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          repeat: e.repeat,
          isComposing: e.isComposing,
          targetIsTextEntry:
            e.target instanceof HTMLInputElement ||
            e.target instanceof HTMLTextAreaElement ||
            e.target instanceof HTMLSelectElement ||
            Boolean((e.target as HTMLElement | null)?.isContentEditable),
        },
        {
          dialogOpen,
          rowCount: visibleWaiting.length,
          focusedIndex,
          armed: armedRef.current,
        },
      );
      if (!action) return;

      if (action === "next" || action === "prev") {
        armedRef.current = true;
        e.preventDefault();
        setFocusedIndex((prev) =>
          action === "next"
            ? Math.min(visibleWaiting.length - 1, prev + 1)
            : Math.max(0, prev - 1),
        );
        return;
      }

      const target = visibleWaiting[focusedIndex];
      if (!target) return;
      e.preventDefault();

      if (action === "approve") {
        handleApproveWithDeferredUndo(
          target.request.id,
          target.request,
          Boolean(target.isStepIn),
        );
        return;
      }

      setRejectDialogTarget({
        requestId: target.request.id,
        employeeName: nameById.get(target.request.employee_id) ?? "Employee",
        date: target.request.date,
        isOverride: Boolean(target.isStepIn),
      });
      setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
      setSingleRejectReason("");
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("focusin", armFromRow);
    window.addEventListener("click", armFromRow, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("focusin", armFromRow);
      window.removeEventListener("click", armFromRow, true);
    };
  }, [
    visibleWaiting,
    focusedIndex,
    rejectDialogTarget,
    approveAllDialogOpen,
    batchModalOpen,
    handleApproveWithDeferredUndo,
    nameById,
    setFocusedIndex,
    setRejectDialogTarget,
    setSelectedPresetReason,
    setSingleRejectReason,
  ]);
}
