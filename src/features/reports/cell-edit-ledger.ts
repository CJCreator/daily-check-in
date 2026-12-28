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
