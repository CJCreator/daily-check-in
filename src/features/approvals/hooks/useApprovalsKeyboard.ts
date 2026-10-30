import { useEffect } from "react";

import {
  REJECTION_PRESET_REASONS,
  type RejectDialogTarget,
  type Setter,
  type WaitingItem,
} from "../helpers";

interface UseApprovalsKeyboardInput {
  visibleWaiting: WaitingItem[];
  focusedIndex: number;
  setFocusedIndex: Setter<number>;
  rejectDialogTarget: RejectDialogTarget | null;
  approveAllDialogOpen: boolean;
  batchModalOpen: boolean;
  handleApproveWithDeferredUndo: (
    requestId: string,
    requestData: any,
    isOverride?: boolean,
    approveComment?: string | null,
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
  // Keyboard navigation & controls: J/K focus, A approve, R reject
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }
      if (
        rejectDialogTarget !== null ||
        approveAllDialogOpen ||
        batchModalOpen
      ) {
        return;
      }

      if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        setFocusedIndex((prev) =>
          Math.min(visibleWaiting.length - 1, prev + 1),
        );
      } else if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === "a" || e.key === "A") {
        if (
          visibleWaiting.length > 0 &&
          focusedIndex >= 0 &&
          focusedIndex < visibleWaiting.length
        ) {
          e.preventDefault();
          const target = visibleWaiting[focusedIndex];
          if (!target) return;
          handleApproveWithDeferredUndo(
            target.request.id,
            target.request,
            Boolean(target.isStepIn),
          );
        }
      } else if (e.key === "r" || e.key === "R") {
        if (
          visibleWaiting.length > 0 &&
          focusedIndex >= 0 &&
          focusedIndex < visibleWaiting.length
        ) {
          e.preventDefault();
          const target = visibleWaiting[focusedIndex];
          if (!target) return;
          setRejectDialogTarget({
            requestId: target.request.id,
            employeeName:
              nameById.get(target.request.employee_id) ?? "Employee",
            date: target.request.date,
            isOverride: Boolean(target.isStepIn),
          });
          setSelectedPresetReason(REJECTION_PRESET_REASONS[0]);
          setSingleRejectReason("");
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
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
