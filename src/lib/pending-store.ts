type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface PendingStore<T extends { id: string }> {
  list(): T[];
  put(item: T): void;
  remove(id: string): void;
}

interface PendingStoreRoot<T extends { id: string }> extends PendingStore<T> {
  /**
   * The store for one user's records. Without a user id it neither reads nor
   * writes, so a record can never replay for someone else.
   */
  forUser(userId: string | null | undefined): PendingStore<T>;
  /** Removes one user's records from storage. No-op without a user id. */
  clear(userId: string | null | undefined): void;
}

const NO_USER_STORE: PendingStore<never> = {
  list: () => [],
  put: () => undefined,
  remove: () => undefined,
};

// Every store created here, so sign-out can clear one user's records from all of them.
const clearers = new Set<(userId: string) => void>();

// Same idea for counting, so sign-out can warn before records are deleted.
const counters = new Set<(userId: string) => number>();

/** How many records this user still has waiting to upload, across every store. */
export function countPendingRecords(userId: string | null | undefined): number {
  if (!userId) return 0;
  let total = 0;
  for (const count of counters) total += count(userId);
  return total;
}

/** Removes the signed-out user's pending records from every store. */
export function clearPendingRecords(userId: string | null | undefined): void {
  if (!userId) return;
  for (const clear of clearers) clear(userId);
}

/**
 * Durable record of a commit that the screen already shows as done but the
 * server has not yet confirmed. Written when the commit is deferred, removed
 * only once the server has answered, so a page close inside the undo window
 * leaves a record to replay on the next load. Storage failures are non-fatal:
 * the page still works, it just cannot survive a close.
 *
 * Records are kept under `${key}:${userId}`, so use `forUser(userId)` for
 * anything the app stores. The unscoped methods on the root act on `key`
 * directly and must not be used for user data.
 *
 * `storage` defaults to `window.localStorage`; pass `null` to disable it.
 */
export function createPendingStore<T extends { id: string }>(
  key: string,
  storage?: KeyValueStorage | null,
): PendingStoreRoot<T> {
  const resolve = (): KeyValueStorage | null => {
    if (storage !== undefined) return storage;
    try {
      return typeof window === "undefined" ? null : window.localStorage;
    } catch {
      return null;
    }
  };

  const read = (storageKey: string): T[] => {
    try {
      const raw = resolve()?.getItem(storageKey);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (entry): entry is T => !!entry && typeof (entry as T).id === "string",
      );
    } catch {
      return [];
    }
  };

  const write = (storageKey: string, items: T[]) => {
    try {
      const target = resolve();
      if (!target) return;
      if (items.length === 0) target.removeItem(storageKey);
      else target.setItem(storageKey, JSON.stringify(items));
    } catch {
      /* storage unavailable (private mode, quota): best effort only */
    }
  };

  const storeAt = (storageKey: string): PendingStore<T> => ({
    list: () => read(storageKey),
    put: (item) =>
      write(storageKey, [
        ...read(storageKey).filter((e) => e.id !== item.id),
        item,
      ]),
    remove: (id) =>
      write(
        storageKey,
        read(storageKey).filter((e) => e.id !== id),
      ),
  });

  const scopedKey = (userId: string) => `${key}:${userId}`;

  const root: PendingStoreRoot<T> = {
    ...storeAt(key),
    forUser: (userId) =>
      userId ? storeAt(scopedKey(userId)) : (NO_USER_STORE as PendingStore<T>),
    clear: (userId) => {
      if (userId) write(scopedKey(userId), []);
    },
  };

  clearers.add((userId) => root.clear(userId));
  counters.add((userId) => read(scopedKey(userId)).length);
  return root;
}
