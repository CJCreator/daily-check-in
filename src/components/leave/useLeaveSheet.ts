import { useCallback, useSyncExternalStore } from "react";

/** Optional prefill when opening the leave sheet (e.g. a future day clicked on Attendance). */
export type OpenLeaveSheetOptions = {
  /** ISO date (YYYY-MM-DD). */
  startDate?: string;
  /** ISO date (YYYY-MM-DD). Defaults to startDate. */
  endDate?: string;
  /** Pre-selected leave code id. */
  codeId?: string;
  /** Called after a request was submitted successfully. */
  onSuccess?: () => void;
};

export type LeaveSheetState = { open: boolean } & OpenLeaveSheetOptions;

let state: LeaveSheetState = { open: false };
const listeners = new Set<() => void>();

function set(next: LeaveSheetState) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openLeaveSheet(options: OpenLeaveSheetOptions = {}) {
  set({ ...options, open: true });
}

export function closeLeaveSheet() {
  set({ ...state, open: false });
}

/** Used by the single `LeaveSheetHost` mounted in AppShell. */
export function useLeaveSheetState(): LeaveSheetState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}

/**
 * The one way to start a leave application. Works from any component rendered inside the
 * authenticated app (the sheet itself is mounted once, in AppShell).
 *
 *   const { openLeaveSheet } = useLeaveSheet();
 *   <Button onClick={() => openLeaveSheet()}>Apply for leave</Button>
 *   openLeaveSheet({ startDate: "2026-11-03" }); // optional prefill
 */
export function useLeaveSheet() {
  const open = useCallback((options?: OpenLeaveSheetOptions) => {
    openLeaveSheet(options);
  }, []);
  return { openLeaveSheet: open };
}
