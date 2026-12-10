import { useEffect, useState } from "react";

/** Tells the Policies page whether a panel has unsaved changes. Clears when the panel goes away. */
export function useReportDirty(
  dirty: boolean,
  onDirtyChange?: (dirty: boolean) => void,
) {
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
}

/** True once a dialog draft differs from what it held when it opened. */
export function useDraftChanged(draft: unknown | null): boolean {
  const [initial, setInitial] = useState<string | null>(null);
  const current = draft === null ? null : JSON.stringify(draft);
  if (current === null && initial !== null) setInitial(null);
  else if (current !== null && initial === null) setInitial(current);
  return current !== null && initial !== null && current !== initial;
}
