import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  notify,
  sendZohoCliqEvent,
  sendZohoCliqNotification,
} from "../../src/lib/notify.server";

const SENSITIVE = ["Rohan Joshi", "2026-09-18", "medical appointment"];
const WEBHOOK = "https://cliq.zoho.com/api/v2/channelsbyname/alerts";

function fakeDb() {
  return {
    from: () => ({
      insert: () => Promise.resolve({ error: null }),
    }),
  };
}

describe("S10: Zoho Cliq payloads never contain employee names, dates or free text", () => {
  let sentPayloads: { text: string; card?: { title: string } }[];
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    sentPayloads = [];
    process.env["ZOHO_CLIQ_WEBHOOK_URL"] = WEBHOOK;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      sentPayloads.push(JSON.parse(init!.body as string));
      return new Response(JSON.stringify({ status: "success" }), {
        status: 200,
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env["ZOHO_CLIQ_WEBHOOK_URL"];
  });

  function expectClean(payload: { text: string }) {
    for (const value of SENSITIVE) {
      expect(payload.text).not.toContain(value);
    }
  }

  it("approval_waiting sends the fixed generic approval text", async () => {
    await notify(fakeDb(), [
      {
        userId: "approver-1",
        type: "approval_waiting",
        entityType: "leave_request",
        entityId: "req-1",
        message: `Rohan Joshi applied for leave for 2026-09-18 — medical appointment.`,
      },
    ]);

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.text).toBe(
      "A request is waiting for your approval. Open CheckInDaily to review it.",
    );
    expect(sentPayloads[0]!.card?.title).toBe("Leave Approval Needed");
    expectClean(sentPayloads[0]!);
  });

  it("payroll_ready sends the fixed generic payroll text", async () => {
    await notify(fakeDb(), [
      {
        userId: "hr-1",
        type: "payroll_ready",
        entityType: "payroll_run",
        entityId: "run-1",
        message: `Payroll for Rohan Joshi on 2026-09-18 (medical appointment) is ready.`,
      },
    ]);

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.text).toBe(
      "A payroll run is ready for review. Open CheckInDaily to continue.",
    );
    expect(sentPayloads[0]!.card?.title).toBe("Payroll Ready");
    expectClean(sentPayloads[0]!);
  });

  it("announcement sends the fixed generic announcement text", async () => {
    await sendZohoCliqNotification(
      `📢 Company Announcement:\n*Rohan Joshi on 2026-09-18*\nmedical appointment`,
      "Company Announcement",
    );

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.text).toBe(
      "A new announcement has been posted. Open CheckInDaily to read it.",
    );
    expect(sentPayloads[0]!.card?.title).toBe("Company Announcement");
    expectClean(sentPayloads[0]!);
  });

  it("an unrecognised title falls back to generic text, never the caller's text", async () => {
    await sendZohoCliqNotification(
      "Rohan Joshi on 2026-09-18: medical appointment",
      "Some other title",
    );

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]!.text).toBe(
      "There is an update in CheckInDaily. Open CheckInDaily to review it.",
    );
    expectClean(sentPayloads[0]!);
  });
});

/**
 * A webhook that never answers and only settles when its abort signal fires.
 * AbortSignal.timeout's timer does not keep the event loop alive, and a bare pending
 * promise does not either, so on its own the test process stalls instead of waiting
 * for the abort. The ref'd keep-alive timer (cleared on abort) keeps the loop running
 * until the real 3 s timeout fires.
 */
function hangingFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const keepAlive = setTimeout(() => {}, 60_000);
    const signal = init?.signal;
    if (signal) {
      signal.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(signal.reason ?? new Error("aborted"));
      });
    }
  });
}

/**
 * A database for the failure audit. Without one, sendZohoCliqEvent falls back to the
 * service-role client, which logs a missing-env error of its own (or reaches the network).
 */
function auditDb() {
  return {
    from: () => ({
      insert: () => Promise.resolve({ error: null }),
    }),
  };
}

describe("SRV-41: Zoho Cliq webhook call is bounded by a timeout", () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const originalConsoleError = console.error;

  beforeEach(() => {
    process.env["ZOHO_CLIQ_WEBHOOK_URL"] = WEBHOOK;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    AbortSignal.timeout = originalTimeout;
    console.error = originalConsoleError;
    delete process.env["ZOHO_CLIQ_WEBHOOK_URL"];
  });

  it("passes AbortSignal.timeout(3000) as the webhook fetch signal", async () => {
    const requestedDelays: number[] = [];
    const createdSignals: AbortSignal[] = [];
    AbortSignal.timeout = ((ms: number) => {
      requestedDelays.push(ms);
      const signal = originalTimeout.call(AbortSignal, ms);
      createdSignals.push(signal);
      return signal;
    }) as typeof AbortSignal.timeout;

    const seenSignals: unknown[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      seenSignals.push(init!.signal);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const delivered = await sendZohoCliqEvent("generic", "Some title");

    expect(delivered).toBe(true);
    expect(requestedDelays).toEqual([3000]);
    expect(seenSignals).toHaveLength(1);
    expect(seenSignals[0]).toBe(createdSignals[0]);
  });

  it("a hanging webhook does not delay notify() beyond the timeout", async () => {
    globalThis.fetch = hangingFetch;
    console.error = () => {};

    const fakeDb = {
      from: () => ({
        insert: () => Promise.resolve({ error: null }),
      }),
    };

    const started = Date.now();
    await notify(fakeDb, [
      {
        userId: "hr-1",
        type: "payroll_ready",
        entityType: "payroll_run",
        entityId: "run-1",
        message: "Payroll is ready.",
      },
    ]);
    const elapsed = Date.now() - started;

    expect(elapsed).toBeGreaterThanOrEqual(2900);
    expect(elapsed).toBeLessThan(4500);
  }, 10_000);

  it("N hanging alerts delay notify() by about one timeout, not N timeouts", async () => {
    globalThis.fetch = hangingFetch;
    console.error = () => {};

    const fakeDb = {
      from: () => ({
        insert: () => Promise.resolve({ error: null }),
      }),
    };

    const alertCount = 4;
    const started = Date.now();
    await notify(
      fakeDb,
      Array.from({ length: alertCount }, (_, i) => ({
        userId: `approver-${i}`,
        type: "approval_waiting",
        entityType: "leave_request",
        entityId: `req-${i}`,
        message: "A request is waiting.",
      })),
    );
    const elapsed = Date.now() - started;

    // Sequential delivery would take about alertCount * 3000 ms (12 s here).
    expect(elapsed).toBeGreaterThanOrEqual(2900);
    expect(elapsed).toBeLessThan(2 * 3000);
  }, 10_000);

  it("a non-ok webhook response is logged with its HTTP status only", async () => {
    const secretBody = "SECRET-BODY-TEXT";
    globalThis.fetch = (async () =>
      new Response(secretBody, { status: 503 })) as typeof fetch;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };

    const delivered = await sendZohoCliqEvent(
      "generic",
      "Some title",
      auditDb(),
    );

    expect(delivered).toBe(false);
    expect(logged).toHaveLength(1);
    const line = logged[0]!.map(String).join(" ");
    expect(line).toContain("503");
    expect(line).not.toContain(secretBody);
    expect(line).not.toContain(WEBHOOK);
  });

  it("a thrown delivery error is logged as name and message only, never the error object or URL", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError(`Failed to parse URL from ${WEBHOOK}`);
    }) as typeof fetch;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };

    const delivered = await sendZohoCliqEvent(
      "generic",
      "Some title",
      auditDb(),
    );

    expect(delivered).toBe(false);
    expect(logged).toHaveLength(1);
    for (const arg of logged[0]!) {
      expect(typeof arg).not.toBe("object");
    }
    const line = logged[0]!.map(String).join(" ");
    expect(line).toContain("TypeError");
    expect(line).toContain("Failed to parse URL from");
    expect(line).not.toContain(WEBHOOK);
  });

  it("a timed-out webhook is reported as not delivered and logged, not treated as success", async () => {
    globalThis.fetch = hangingFetch;
    const logged: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };

    const delivered = await sendZohoCliqEvent(
      "approval_waiting",
      "Leave Approval Needed",
      auditDb(),
    );

    expect(delivered).toBe(false);
    expect(logged).toHaveLength(1);
    expect(String(logged[0]![0])).toContain(
      "Failed to deliver Zoho Cliq notification",
    );
  }, 10_000);
});

describe("one Zoho Cliq post for each event (item 68)", () => {
  const originalFetch = globalThis.fetch;
  let posts = 0;
  let saved: unknown[] = [];

  beforeEach(() => {
    posts = 0;
    saved = [];
    process.env["ZOHO_CLIQ_WEBHOOK_URL"] = WEBHOOK;
    globalThis.fetch = (async () => {
      posts += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env["ZOHO_CLIQ_WEBHOOK_URL"];
  });

  const db = {
    from: () => ({
      insert: (rows: unknown[]) => {
        saved.push(...rows);
        return Promise.resolve({ error: null });
      },
    }),
  };
  const waiting = (userId: string, entityId: string) => ({
    userId,
    type: "approval_waiting",
    entityType: "leave_request",
    entityId,
    message: `A leave request is waiting (${entityId}).`,
  });

  it("posts once however many approvers, and each still gets a notice", async () => {
    await notify(db, [
      waiting("a-1", "req-1"),
      waiting("a-2", "req-1"),
      waiting("a-3", "req-1"),
    ]);
    expect(posts).toBe(1);
    expect(saved).toHaveLength(3);
  });

  it("does not merge two different events", async () => {
    await notify(db, [waiting("a-1", "req-1"), waiting("a-1", "req-2")]);
    expect(posts).toBe(2);
  });
});
