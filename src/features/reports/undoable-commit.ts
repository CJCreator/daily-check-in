/** What pressing Undo achieved. Only "cancelled" and "restored" mean the old value is back. */
export type UndoOutcome =
  "cancelled" | "restored" | "not_saved" | "cannot_restore";

/**
 * An edit that is saved after `delayMs`, or earlier through `commit()`.
 * `undo()` stops it when saving has not started. Otherwise it waits for the save to
 * finish and writes the old value back with `restore`. Pass null when that is not
 * possible (for example, the edit cancelled a leave request).
 * `save` resolves false when it failed and must not reject. A failed `restore` rejects.
 */
export function createUndoableCommit({
  delayMs,
  save,
  restore,
}: {
  delayMs: number;
  save: () => Promise<boolean>;
  restore: (() => Promise<void>) | null;
}) {
  let saving: Promise<boolean> | null = null;
  let cancelled = false;
  let undoing: Promise<UndoOutcome> | null = null;
  const timer = setTimeout(() => void commit(), delayMs);

  function commit(): Promise<boolean> {
    clearTimeout(timer);
    if (cancelled) return Promise.resolve(false);
    saving ??= save();
    return saving;
  }

  async function runUndo(): Promise<UndoOutcome> {
    if (!saving) {
      cancelled = true;
      clearTimeout(timer);
      return "cancelled";
    }
    if (!(await saving)) return "not_saved";
    if (!restore) return "cannot_restore";
    await restore();
    return "restored";
  }

  return { commit, undo: () => (undoing ??= runUndo()) };
}

/**
 * Undo after a save may write the old value back only when the save is known to have withdrawn
 * no leave requests. A missing count means the server did not say, so it is not safe.
 */
export function restoreAllowedAfterSave(
  withdrawnRequests: number | undefined,
): boolean {
  return withdrawnRequests === 0;
}
