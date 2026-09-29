/**
 * Audit R6 / N11: outbound email had no retry, so one transient failure (a reset connection, a 503
 * from the mail provider) was final. The test that claimed otherwise, in external-integrations.test.ts,
 * exercised a retry loop it defined itself, not the application. These test the real helper.
 */
import { describe, expect, it } from "bun:test";
import { isTransientAuthError, retryTransient } from "@/lib/retry";

const noSleep = async () => {};

describe("retryTransient", () => {
  it("returns a first-time success without retrying", async () => {
    let calls = 0;
    const res = await retryTransient(
      async () => {
        calls++;
        return { data: "ok", error: null };
      },
      { isTransient: () => true, sleep: noSleep },
    );
    expect(res.data).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries a transient failure and returns the eventual success", async () => {
    let calls = 0;
    const res = await retryTransient(
      async () => {
        calls++;
        return calls < 3
          ? { data: null, error: { status: 503, message: "unavailable" } }
          : { data: "ok", error: null };
      },
      { isTransient: isTransientAuthError, sleep: noSleep },
    );
    expect(res.error).toBeNull();
    expect(res.data).toBe("ok");
    expect(calls).toBe(3);
  });

  it("gives up after the attempt limit and returns the last error, not a thrown one", async () => {
    let calls = 0;
    const res = await retryTransient(
      async () => {
        calls++;
        return { data: null, error: { status: 500, message: `boom ${calls}` } };
      },
      { attempts: 3, isTransient: isTransientAuthError, sleep: noSleep },
    );
    expect(calls).toBe(3);
    expect(res.error?.message).toBe("boom 3");
  });

  it("does not retry an error that will not go away", async () => {
    let calls = 0;
    const res = await retryTransient(
      async () => {
        calls++;
        return { data: null, error: { status: 422, message: "invalid email" } };
      },
      { isTransient: isTransientAuthError, sleep: noSleep },
    );
    expect(calls).toBe(1);
    expect(res.error?.message).toBe("invalid email");
  });

  it("waits longer between each attempt (exponential backoff)", async () => {
    const waits: number[] = [];
    await retryTransient(
      async () => ({ data: null, error: { status: 503, message: "x" } }),
      {
        attempts: 4,
        baseDelayMs: 100,
        isTransient: isTransientAuthError,
        sleep: async (ms) => {
          waits.push(ms);
        },
      },
    );
    expect(waits).toEqual([100, 200, 400]); // no wait after the last attempt
  });

  it("treats a thrown network error as transient and rethrows once attempts run out", async () => {
    let calls = 0;
    await expect(
      retryTransient(
        async () => {
          calls++;
          throw Object.assign(new Error("fetch failed"), {
            name: "AuthRetryableFetchError",
          });
        },
        { attempts: 2, isTransient: isTransientAuthError, sleep: noSleep },
      ),
    ).rejects.toThrow("fetch failed");
    expect(calls).toBe(2);
  });

  it("does not retry a thrown error that is not transient", async () => {
    let calls = 0;
    await expect(
      retryTransient(
        async () => {
          calls++;
          throw new Error("programming mistake");
        },
        { isTransient: isTransientAuthError, sleep: noSleep },
      ),
    ).rejects.toThrow("programming mistake");
    expect(calls).toBe(1);
  });
});

describe("isTransientAuthError", () => {
  it.each([
    [{ status: 429 }, true],
    [{ status: 500 }, true],
    [{ status: 502 }, true],
    [{ status: 503 }, true],
    [{ status: 504 }, true],
    [{ name: "AuthRetryableFetchError", status: 0 }, true],
    [{ status: 0 }, true],
    [{ status: 400 }, false],
    [{ status: 401 }, false],
    [{ status: 403 }, false],
    [{ status: 404 }, false],
    [{ status: 422 }, false],
    [{}, false],
    [null, false],
    [undefined, false],
  ])("%j -> %p", (error, expected) => {
    expect(isTransientAuthError(error as any)).toBe(expected);
  });
});
