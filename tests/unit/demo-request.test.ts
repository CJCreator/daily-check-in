import { describe, expect, test } from "bun:test";

import {
  DEMO_FORM_MESSAGES,
  formatDemoRequestNotification,
} from "../../src/lib/demo-request";
import {
  handleDemoRequest,
  hashDemoRequestIp,
  type DemoRequestInsert,
  type DemoRequestStore,
} from "../../src/lib/demo-request.server";

const validInput = {
  name: "  Priya Nair ",
  work_email: " priya@example.com ",
  company: " Acme Systems ",
  team_size: " 25-100 ",
  message: " Attendance leakage ",
  website: "",
};

function setup(options?: {
  recent?: number;
  countError?: boolean;
  notifyError?: boolean;
}) {
  const inserts: DemoRequestInsert[] = [];
  const notifications: string[] = [];
  const store: DemoRequestStore = {
    countRecent: async () => {
      if (options?.countError) throw new Error("count unavailable");
      return options?.recent ?? 0;
    },
    insert: async (row) => {
      inserts.push(row);
    },
  };

  return {
    inserts,
    notifications,
    deps: {
      ip: "203.0.113.5",
      store,
      hashIp: async () => "a".repeat(64),
      notify: async (text: string) => {
        if (options?.notifyError) throw new Error("cliq unavailable");
        notifications.push(text);
      },
      now: () => new Date("2026-10-21T12:00:00.000Z"),
    },
  };
}

describe("demo request handling", () => {
  test("hashes IPs deterministically with the configured salt", async () => {
    const first = await hashDemoRequestIp("203.0.113.5", "salt-a");
    const second = await hashDemoRequestIp("203.0.113.5", "salt-a");
    const other = await hashDemoRequestIp("203.0.113.5", "salt-b");

    expect(first).toHaveLength(64);
    expect(first).toBe(second);
    expect(first).not.toBe(other);
  });

  test("stores a trimmed row and sends a notification", async () => {
    const { deps, inserts, notifications } = setup();
    const result = await handleDemoRequest(validInput, deps);

    expect(result).toEqual({ ok: true, message: DEMO_FORM_MESSAGES.success });
    expect(inserts).toEqual([
      {
        name: "Priya Nair",
        work_email: "priya@example.com",
        company: "Acme Systems",
        team_size: "25-100",
        message: "Attendance leakage",
        source: "landing",
        ip_hash: "a".repeat(64),
      },
    ]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toContain("Name: Priya Nair");
    expect(notifications[0]).not.toContain("for Priya");
  });

  test("returns field errors without writing", async () => {
    const { deps, inserts, notifications } = setup();
    const result = await handleDemoRequest(
      {
        ...validInput,
        name: "A",
        work_email: "not-an-email",
      },
      deps,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors?.name).toContain("full name");
      expect(result.fieldErrors?.work_email).toContain("valid work email");
    }
    expect(inserts).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });

  test("silently accepts a filled honeypot", async () => {
    const { deps, inserts, notifications } = setup();
    const result = await handleDemoRequest(
      { ...validInput, website: "https://spam.example" },
      deps,
    );

    expect(result).toEqual({ ok: true, message: DEMO_FORM_MESSAGES.success });
    expect(inserts).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });

  test("rate limits after five recent requests", async () => {
    const { deps, inserts, notifications } = setup({ recent: 5 });
    const result = await handleDemoRequest(validInput, deps);

    expect(result).toEqual({
      ok: false,
      message: DEMO_FORM_MESSAGES.rateLimited,
    });
    expect(inserts).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });

  test("fails open when the rate-limit lookup errors", async () => {
    const { deps, inserts } = setup({ countError: true });
    const result = await handleDemoRequest(validInput, deps);

    expect(result.ok).toBe(true);
    expect(inserts).toHaveLength(1);
  });

  test("keeps the lead when the notification errors", async () => {
    const { deps, inserts } = setup({ notifyError: true });
    const result = await handleDemoRequest(validInput, deps);

    expect(result.ok).toBe(true);
    expect(inserts).toHaveLength(1);
  });

  test("formats notifications without the reserved for-name phrase", () => {
    const text = formatDemoRequestNotification({
      name: "Priya Nair",
      work_email: "priya@example.com",
      company: "Acme Systems",
      team_size: "",
      message: "",
      website: "",
    });

    expect(text).toContain("Name: Priya Nair");
    expect(text).not.toMatch(/for\s+Priya/i);
  });
});
