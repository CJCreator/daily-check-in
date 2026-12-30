import { describe, expect, test } from "bun:test";

import { allowAttempt, attemptRefusal } from "@/lib/attempt-limit.server";

function fakeDb(result: { data?: boolean; error?: { code: string } }) {
  const calls: Record<string, unknown>[] = [];
  const db = {
    rpc: async (_name: string, args: Record<string, unknown>) => {
      calls.push(args);
      return { data: result.data ?? null, error: result.error ?? null };
    },
  };
  return { db: db as never, calls };
}

const request = (ip: string) =>
  new Request("https://app.test/api/public/document-link", {
    method: "POST",
    headers: { "x-forwarded-for": `${ip}, 10.0.0.1` },
  });

const limit = { action: "document-link", max: 3, windowSeconds: 900 };

describe("attempt limits", () => {
  test("refuses once the database says the limit is reached", async () => {
    const { db } = fakeDb({ data: false });
    expect(await allowAttempt(db, request("1.2.3.4"), limit)).toBe(false);
  });

  test("counts per caller without storing the address", async () => {
    const { db, calls } = fakeDb({ data: true });
    await allowAttempt(db, request("1.2.3.4"), limit);
    await allowAttempt(db, request("5.6.7.8"), limit);
    expect(calls[0]!["_key"]).not.toBe(calls[1]!["_key"]);
    expect(String(calls[0]!["_key"])).not.toContain("1.2.3.4");
  });

  test("allows while update 0166 is not applied", async () => {
    const { db } = fakeDb({ error: { code: "PGRST202" } });
    expect(await allowAttempt(db, request("1.2.3.4"), limit)).toBe(true);
  });

  test("a failed count refuses and asks to try again, not that the link is used", async () => {
    const { db } = fakeDb({ error: { code: "57014" } });
    const refusal = await attemptRefusal(
      async () => db,
      request("1.2.3.4"),
      limit,
    );
    expect(refusal?.status).toBe(503);
    expect(refusal?.message).toContain("try again shortly");
  });

  test("over the limit and within it", async () => {
    const over = fakeDb({ data: false });
    const within = fakeDb({ data: true });
    expect(
      (await attemptRefusal(async () => over.db, request("1.2.3.4"), limit))
        ?.status,
    ).toBe(429);
    expect(
      await attemptRefusal(async () => within.db, request("1.2.3.4"), limit),
    ).toBeNull();
  });

  test("any other failure refuses", async () => {
    const { db } = fakeDb({ error: { code: "57014" } });
    await expect(allowAttempt(db, request("1.2.3.4"), limit)).rejects.toThrow();
  });
});
