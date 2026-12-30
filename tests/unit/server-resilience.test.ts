import { describe, expect, test } from "bun:test";

import { retryable } from "@/lib/retryable";
import server from "@/server";

describe("a failure in the server's outer layer", () => {
  test("a failed load is not remembered", async () => {
    let calls = 0;
    const load = retryable(async () => {
      if (++calls === 1) throw new Error("first load failed");
      return "loaded";
    });
    await expect(load()).rejects.toThrow("first load failed");
    expect(await load()).toBe("loaded");
    expect(await load()).toBe("loaded");
    expect(calls).toBe(2);
  });

  test("a request that cannot take the nonce is still answered, without the policy", async () => {
    const request = {
      url: "http://localhost/",
      method: "GET",
      headers: {
        set() {
          throw new TypeError("immutable headers");
        },
      },
    } as unknown as Request;
    const response = await server.fetch(request, {}, {});
    expect(response.headers.get("Content-Security-Policy")).toBeNull();
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  });
});
