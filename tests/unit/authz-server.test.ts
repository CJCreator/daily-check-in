import { describe, expect, test } from "bun:test";
import { grantedFrom } from "../../src/lib/authz.server";

describe("grantedFrom", () => {
  test("is true only for an explicit true from the database", () => {
    expect(grantedFrom(true, null)).toBe(true);
    expect(grantedFrom(false, null)).toBe(false);
    expect(grantedFrom(null, null)).toBe(false);
    expect(grantedFrom("true", null)).toBe(false);
  });

  test("throws on a database error instead of treating it as allowed", () => {
    // REM-035: the raw database text is logged on the server and replaced with a fixed message.
    expect(() => grantedFrom(true, { message: "permission denied" })).toThrow(
      "Could not granted from.",
    );
  });
});
