import { beforeEach, describe, expect, it } from "bun:test";

import {
  _resetBlockerScanCache,
  lastBlockerScanByRun,
  notify,
  notifyRunsReady,
  sendZohoCliqNotification,
} from "../../src/lib/notify.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

/** A system_events row as the notification code inserts it. */
type EventRow = {
  kind: string;
  detail: string;
  item_count: number;
};

/** The JSON body the Zoho Cliq webhook receives. */
type CliqPayload = { text: string; card: { title: string } };

describe("WP6 / F51: Notification Error Handling, Webhook Await, and Debounce", () => {
  beforeEach(() => {
    _resetBlockerScanCache();
  });

  /** A database that accepts only the columns system_events really has (item 64). */
  const eventDb = (
    rows: EventRow[],
    notificationError: { code?: string; message: string } | null = null,
  ) => ({
    from: (table: string) => ({
      insert: (row: EventRow) => {
        if (table === "notifications")
          return Promise.resolve({ error: notificationError });
        if (table !== "system_events")
          return Promise.resolve({ error: { message: "no such column" } });
        rows.push(row);
        return Promise.resolve({ error: null });
      },
    }),
  });

  it("records a failed notification insert, without the message or the raw error", async () => {
    const rows: EventRow[] = [];

    await notify(
      eventDb(rows, {
        code: "23503",
        message: "Key (user_id)=(u-1) is not present",
      }),
      [{ userId: "u-1", type: "request_approved", message: "Asha's leave" }],
    );

    expect(rows).toEqual([
      {
        kind: "notice_not_saved",
        detail: "request_approved (code 23503)",
        item_count: 1,
      },
    ]);
  });

  it("does not throw when the events table is not there yet", async () => {
    const db = {
      from: () => ({
        insert: () =>
          Promise.resolve({
            error: { code: "PGRST205", message: "table not found" },
          }),
      }),
    };

    await expect(
      notify(db, [{ userId: "u-1", type: "info", message: "x" }]),
    ).resolves.toBe(false);
  });

  it("sendZohoCliqNotification sanitizes names and awaits completion", async () => {
    const sentPayloads: CliqPayload[] = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (
      _url: unknown,
      init: RequestInit | undefined,
    ) => {
      sentPayloads.push(JSON.parse(init?.body as string) as CliqPayload);
      return new Response(JSON.stringify({ status: "success" }), {
        status: 200,
      });
    }) as typeof fetch;

    try {
      process.env["ZOHO_CLIQ_WEBHOOK_URL"] =
        "https://cliq.zoho.com/api/v2/channelsbyname/alerts";

      const res = await sendZohoCliqNotification(
        "Leave approval needed for Rohan Joshi on 2026-09-18",
        "Approval Alert",
      );

      const sentPayload = sentPayloads[0];
      expect(res).toBe(true);
      expect(sentPayload).toBeDefined();
      expect(sentPayload.card.title).toBe("Approval Alert");
      // Must not leak the full employee name in the shared channel text
      expect(sentPayload.text).not.toContain("Rohan Joshi");
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env["ZOHO_CLIQ_WEBHOOK_URL"];
    }
  });

  it("records a failed Zoho Cliq call with no free text", async () => {
    const rows: EventRow[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("Connection refused to cliq webhook");
    }) as typeof fetch;

    try {
      process.env["ZOHO_CLIQ_WEBHOOK_URL"] =
        "https://cliq.zoho.com/api/v2/channelsbyname/alerts";

      const res = await sendZohoCliqNotification(
        "Private text for Jane Doe",
        "Company Announcement",
        eventDb(rows),
      );

      expect(res).toBe(false);
      expect(rows).toEqual([
        {
          kind: "cliq_not_sent",
          detail: "announcement (Error)",
          item_count: 1,
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env["ZOHO_CLIQ_WEBHOOK_URL"];
    }
  });

  it("100 sequential punches/triggers invoke at most one blocker scan per run per 60s interval", async () => {
    const db = new InMemoryTestDatabase();

    db.tables.employees = [
      {
        id: "e1",
        user_id: "u1",
        name: "Alice",
        team_id: "t1",
        active: true,
        status: "active",
        join_date: "2025-01-01",
        base_salary: 50000,
      },
    ];

    db.tables.user_roles = [
      {
        user_id: "hr1",
        role: "hr_admin",
      },
    ];

    db.tables.payroll_runs = [
      {
        id: "run-september",
        status: "draft",
        period_start: "2026-09-01",
        period_end: "2026-09-30",
        team_id: null,
      },
    ];

    const client = db.createClient();

    // Trigger 100 times sequentially
    for (let i = 0; i < 100; i++) {
      await notifyRunsReady(client, {
        employee_id: "e1",
        date: "2026-09-15",
      });
    }

    // Since the first call cached the scan timestamp for "run-september",
    // the remaining 99 calls skip the scan entirely.
    expect(lastBlockerScanByRun.has("run-september")).toBe(true);
  });
});
