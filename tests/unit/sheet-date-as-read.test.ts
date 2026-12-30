/** Review F9: the upload review screen says which day each typed date was read as. */
import { expect, test } from "bun:test";

import { dateAsRead } from "../../src/lib/bulk-dates";

test("a date column says the day that was read", () => {
  expect(dateAsRead("join_date", "09/01/2026")).toBe("9 Jan 2026");
  expect(dateAsRead("effective_from", "2026-01-09")).toBe("9 Jan 2026");
});

test("other columns and unreadable dates say nothing", () => {
  expect(dateAsRead("name", "09/01/2026")).toBeNull();
  expect(dateAsRead("join_date", "soon")).toBeNull();
  expect(dateAsRead("join_date", "")).toBeNull();
});
