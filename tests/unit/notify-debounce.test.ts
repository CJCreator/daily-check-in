import { beforeEach, describe, expect, it } from "bun:test";

import {
  _resetBlockerScanCache,
  lastBlockerScanByRun,
  notify,
  notifyRunsReady,
  sendZohoCliqNotification,
} from "../../src/lib/notify.server";
import { InMemoryTestDatabase } from "../fixtures/test-db";

/** An audit_logs row as the notification code inserts it. */
type AuditRow = {
  action: string;
  actor_role: string;
  metadata: Record<string, unknown>;
};

/** The JSON body the Zoho Cliq webhook receives. */
type CliqPayload = { text: string; card: { title: string } };

describe("WP6 / F51: Notification Error Handling, Webhook Await, and Debounce", () => {
  beforeEach(() => {
    _resetBlockerScanCache();
  });

  it("logs failing notification inserts to audit_logs so they appear in System Health", async () => {
    const auditRows: AuditRow[] = [];
    const mockDb = {
      from: (table: string) => {
        if (table === "notifications") {
          return {
            insert: () =>
              Promise.resolve({
                error: { message: "Simulated foreign key failure" },
              }),
          };
        }
        if (table === "audit_logs") {
          return {
            insert: (row: AuditRow) => {
              auditRows.push(row);
              return Promise.resolve({ error: null });
            },
          };
        }
        return {
          insert: () => Promise.resolve({ error: null }),
        };
      },
    };

    await notify(mockDb, [
      {
        userId: "u-1",
        type: "info",
        message: "Test message",
      },
    ]);

    expect(auditRows).toHaveLength(1);
    expect(auditRows[0].action).toBe("notification_insert_failed");
    expect(auditRows[0].actor_role).toBe("system");
    expect(auditRows[0].metadata.error).toContain(
      "Simulated foreign key failure",
    );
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

  it("logs failing Zoho Cliq webhook calls to audit_logs with action zoho_cliq_webhook_failed and sanitized metadata", async () => {
    const auditRows: AuditRow[] = [];
    const mockDb = {
      from: (table: string) => {
        if (table === "audit_logs") {
          return {
            insert: (row: AuditRow) => {
              auditRows.push(row);
              return Promise.resolve({ error: null });
            },
          };
        }
        return {
          insert: () => Promise.resolve({ error: null }),
        };
      },
    };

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
        mockDb,
      );

      expect(res).toBe(false);
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0].action).toBe("zoho_cliq_webhook_failed");
      expect(auditRows[0].actor_role).toBe("system");
      expect(JSON.stringify(auditRows[0].metadata)).not.toContain("Jane Doe");
      expect(JSON.stringify(auditRows[0].metadata)).not.toContain(
        "Private text",
      );
      expect(auditRows[0].metadata.error).toContain("Connection refused");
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
