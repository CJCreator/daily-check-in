import { expect, it } from "bun:test";

import { createAuthChangeFilter } from "@/lib/auth-refresh";

it("reloads only when the signed-in person really changes", () => {
  const changed = createAuthChangeFilter();
  // supabase-js may send SIGNED_IN before INITIAL_SESSION on load, and repeats it on tab focus.
  expect(changed("SIGNED_IN", "a")).toBe(false);
  expect(changed("INITIAL_SESSION", "a")).toBe(false);
  expect(changed("SIGNED_IN", "a")).toBe(false);
  expect(changed("TOKEN_REFRESHED", "a")).toBe(false);
  expect(changed("SIGNED_IN", "b")).toBe(true);
  expect(changed("USER_UPDATED", "b")).toBe(true);
  expect(changed("SIGNED_OUT", null)).toBe(true);
  expect(changed("SIGNED_IN", "b")).toBe(true);
});

it("reloads when another tab signed in as someone else, whichever event says so first", () => {
  const changed = createAuthChangeFilter();
  expect(changed("INITIAL_SESSION", "a")).toBe(false);
  expect(changed("TOKEN_REFRESHED", "b")).toBe(true);
  expect(changed("SIGNED_IN", "b")).toBe(false);
});

it("a first sign-in from the sign-in page counts", () => {
  const changed = createAuthChangeFilter();
  expect(changed("INITIAL_SESSION", null)).toBe(false);
  expect(changed("SIGNED_IN", "a")).toBe(true);
});
