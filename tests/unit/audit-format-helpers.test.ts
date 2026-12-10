import test from "node:test";
import assert from "node:assert/strict";

import {
  formatDayShortIst,
  formatInr,
  formatRelativeIst,
  plural,
} from "../../src/lib/format";
import { formatMoney } from "../../src/lib/payroll";
import { toUserMessage } from "../../src/lib/user-message";
import { friendlyError } from "../../src/lib/friendly-error";

const NOW = new Date("2026-12-09T10:00:00Z");
const strip = (s: string) => s.replace(/\s/g, "");

test("formatInr groups in lakhs and handles missing values", () => {
  assert.equal(strip(formatInr(123456)), "₹1,23,456");
  assert.equal(strip(formatInr(1234.5, { decimals: 2 })), "₹1,234.50");
  assert.equal(strip(formatInr(1000, { decimals: "auto" })), "₹1,000");
  assert.equal(strip(formatInr(1000.5, { decimals: "auto" })), "₹1,000.50");
  assert.equal(formatInr(null), "—");
  assert.equal(formatInr(undefined), "—");
  assert.equal(formatInr("abc"), "—");
  assert.equal(strip(formatInr(0)), "₹0");
});

test("formatMoney stays 2-decimal without the rupee sign", () => {
  assert.equal(formatMoney(1234.56), "1,234.56");
  assert.equal(formatMoney(0), "0.00");
});

test("formatDayShortIst adds the year only for other years", () => {
  assert.equal(formatDayShortIst("2026-12-09", NOW), "Wed 9 Dec");
  assert.equal(formatDayShortIst("2027-01-04", NOW), "Mon 4 Jan 2027");
  assert.equal(formatDayShortIst("nope", NOW), "");
});

test("formatRelativeIst switches to a date after 7 days", () => {
  const ago = (ms: number) => new Date(NOW.getTime() - ms);
  assert.equal(formatRelativeIst(ago(10_000), NOW), "just now");
  assert.equal(formatRelativeIst(ago(5 * 60_000), NOW), "5 min ago");
  assert.equal(formatRelativeIst(ago(3 * 3_600_000), NOW), "3 h ago");
  assert.equal(formatRelativeIst(ago(86_400_000), NOW), "1 day ago");
  assert.equal(formatRelativeIst(ago(3 * 86_400_000), NOW), "3 days ago");
  assert.equal(formatRelativeIst(ago(9 * 86_400_000), NOW), "30 Nov 2026");
  assert.equal(formatRelativeIst(null, NOW), "");
});

test("plural picks the right word", () => {
  assert.equal(plural(1, "account"), "1 account");
  assert.equal(plural(0, "account"), "0 accounts");
  assert.equal(plural(2, "person", "people"), "2 people");
  assert.equal(plural(12345, "account"), "12,345 accounts");
});

test("toUserMessage turns auth errors into plain English", () => {
  const m = (message: string, code?: string) =>
    toUserMessage({ message, code }, "f");
  assert.equal(
    m("Invalid login credentials"),
    "Email or password is not correct.",
  );
  assert.match(toUserMessage("Email not confirmed", "f"), /confirm your email/);
  assert.match(m("email rate limit exceeded"), /Too many tries/);
  assert.match(
    m("Password should be at least 8 characters."),
    /stronger password/,
  );
  assert.match(
    m("New password should be different from the old password."),
    /not used before/,
  );
  assert.match(m("Email link is invalid or has expired"), /expired/);
  assert.match(m("Token has expired or is invalid"), /expired/);
  assert.match(m("Invalid TOTP code entered"), /backup code/);
  assert.match(m("x", "over_request_rate_limit"), /Too many tries/);
});

test("other errors keep their old behaviour", () => {
  const m = (message: string) => toUserMessage({ message }, "f");
  assert.equal(m("Leave balance is too low"), "Leave balance is too low");
  assert.equal(m("duplicate key value violates unique constraint"), "f");
  assert.equal(m("Invalid refresh token"), "Invalid refresh token");
  assert.match(
    friendlyError(new Error("Invalid refresh token")).message,
    /session has expired/,
  );
  assert.equal(
    friendlyError({ message: "Invalid login credentials" }).message,
    "Email or password is not correct.",
  );
});
