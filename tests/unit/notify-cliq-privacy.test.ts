import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { notify, sendZohoCliqNotification } from "../../src/lib/notify.server";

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
    globalThis.fetch = (async (_url: any, init: any) => {
      sentPayloads.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ status: "success" }), {
        status: 200,
      });
    }) as any;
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
