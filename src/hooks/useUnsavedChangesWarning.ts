import { useEffect, useRef } from "react";
import { useRouter } from "@tanstack/react-router";

export const UNSAVED_CHANGES_MESSAGE =
  "You have unsaved changes. If you leave now, they will be lost.";

/**
 * Warns before the person leaves with unsaved changes: closing the tab or refreshing,
 * and moving to another page inside the app. Pass `dirty = false` once saved.
 */
export function useUnsavedChangesWarning(
  dirty: boolean,
  message: string = UNSAVED_CHANGES_MESSAGE,
): void {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const router = useRouter({ warn: false }) as
    | ReturnType<typeof useRouter>
    | undefined;

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (!dirty || !router?.history) return;
    // Returning true blocks the move.
    return router.history.block({
      blockerFn: () => dirtyRef.current && !window.confirm(message),
      enableBeforeUnload: false,
    });
  }, [dirty, router, message]);
}
