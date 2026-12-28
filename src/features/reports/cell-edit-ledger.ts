/**
 * Which saved-or-pending edit each day belongs to. Only the latest edit of a day may undo it,
 * and a bulk edit takes the days it rewrites away from their single-cell edits.
 */
export function createCellEditLedger<T>() {
  const latest = new Map<string, T>();
  return {
    record(dayKey: string, edit: T) {
      latest.set(dayKey, edit);
    },
    isLatest(dayKey: string, edit: T): boolean {
      return latest.get(dayKey) === edit;
    },
    forget(dayKeys: Iterable<string>) {
      for (const key of dayKeys) latest.delete(key);
    },
  };
}

/**
 * Saves that have started but not finished, by day. A new edit of a day waits for these, so it
 * reads the stored rows the earlier save actually left, not its optimistic guess.
 */
export function createInFlightSaves() {
  const runs = new Map<string, Promise<unknown>>();
  return {
    track(dayKey: string, run: Promise<unknown>) {
      runs.set(dayKey, run);
      const clear = () => {
        if (runs.get(dayKey) === run) runs.delete(dayKey);
      };
      void run.then(clear, clear);
    },
    async settled(dayKey: string): Promise<void> {
      const run = runs.get(dayKey);
      if (run) await run.catch(() => undefined);
    },
  };
}
