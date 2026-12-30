import { describe, expect, test } from "bun:test";

import { duplicateRequestMessage } from "@/lib/leave-request-message";

describe("booking a day that already has a request", () => {
  test("says so first, and mentions the update only as a possibility", () => {
    const message = duplicateRequestMessage("first_half");
    expect(message).toStartWith("This day already has a request.");
    expect(message).toContain("If it is for the other half");
  });

  test("a full day needs no mention of the update", () => {
    expect(duplicateRequestMessage("full_day")).toBe(
      "This day already has a request.",
    );
  });
});
