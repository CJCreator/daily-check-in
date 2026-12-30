/**
 * Bounded retry for calls to services that fail briefly and then recover (the mail provider behind
 * Supabase Auth, for instance). A failure that will not go away, such as a rejected address, is
 * returned at once rather than repeated.
 */

/**
 * Whether an error from Supabase Auth is worth retrying: rate limiting, a server error, or the
 * network failing before any response (status 0, or the client's own retryable-fetch error).
 */
export function isTransientAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ("name" in error && error.name === "AuthRetryableFetchError") return true;
  if (!("status" in error)) return false;
  const status = error.status;
  if (typeof status !== "number") return false;
  return status === 0 || status === 429 || status >= 500;
}

export class ConnectionError extends Error {
  override name = "ConnectionError";
  constructor() {
    super("Could not reach CheckInDaily. Check your internet connection.");
  }
}

type RetryOptions = {
  attempts?: number;
  baseDelayMs?: number;
  isTransient: (error: unknown) => boolean;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Runs `fn` until it succeeds, fails with something that is not transient, or the attempts run
 * out. For Supabase-style calls that resolve `{ data, error }`, the last result is returned so the
 * caller reports the real error; a thrown error that is transient is retried and, after the last
 * attempt, rethrown.
 */
export async function retryTransient<T extends { error?: unknown }>(
  fn: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const {
    attempts = 3,
    baseDelayMs = 500,
    isTransient,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = options;

  let delay = baseDelayMs;
  for (let attempt = 1; ; attempt++) {
    let result: T;
    try {
      result = await fn();
    } catch (err) {
      if (attempt >= attempts || !isTransient(err)) throw err;
      await sleep(delay);
      delay *= 2;
      continue;
    }
    if (!result.error || attempt >= attempts || !isTransient(result.error)) {
      return result;
    }
    await sleep(delay);
    delay *= 2;
  }
}
