/** Runs `load` once and keeps the result; a failure is forgotten, so the next call tries again. */
export function retryable<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  async function attempt(): Promise<T> {
    let loaded = false;
    try {
      const value = await load();
      loaded = true;
      return value;
    } finally {
      if (!loaded) pending = undefined;
    }
  }
  return () => (pending ??= attempt());
}
