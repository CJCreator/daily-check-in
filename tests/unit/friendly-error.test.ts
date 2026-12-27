import { describe, it, expect } from "bun:test";
import { friendlyError } from "@/lib/friendly-error";

describe("friendlyError", () => {
  it("keeps short human-written messages", () => {
    const r = friendlyError(new Error("Leave balance is too low"));
    expect(r.message).toBe("Leave balance is too low");
    expect(r.details).toBe("");
  });

  it("hides database text behind details", () => {
    const raw =
      'duplicate key value violates unique constraint "employees_email_key"';
    const r = friendlyError(new Error(raw));
    expect(r.message).toBe("That already exists.");
    expect(r.details).toBe(raw);
  });

  it("explains network failures", () => {
    const r = friendlyError(new TypeError("Failed to fetch"));
    expect(r.message).toContain("internet");
    expect(r.details).toBe("Failed to fetch");
  });

  it("maps expired sessions and permission errors", () => {
    expect(friendlyError(new Error("JWT expired")).message).toContain(
      "sign in",
    );
    expect(
      friendlyError(new Error("new row violates row-level security policy"))
        .message,
    ).toContain("permission");
  });

  it("asks the person to sign in again when the server refuses the session", () => {
    // Used to match the "invalid token" link rule and say "This link or code has expired".
    const r = friendlyError(new Error("Unauthorized: Invalid token"));
    expect(r.message).toBe("Your session has expired. Please sign in again.");
    // A real one-time link problem keeps its own wording.
    expect(
      friendlyError(new Error("Token has expired or is invalid")).message,
    ).toContain("link or code");
  });

  it("falls back for empty or technical input", () => {
    expect(friendlyError(undefined).message).toBe(
      "Something went wrong. Please try again.",
    );
    const r = friendlyError(
      new Error("TypeError: x is undefined"),
      "Could not save.",
    );
    expect(r.message).toBe("Could not save.");
    expect(r.details).toContain("undefined");
  });

  it("handles plain strings and objects", () => {
    expect(friendlyError("Name is required").message).toBe("Name is required");
    expect(friendlyError({ message: "Name is required" }).message).toBe(
      "Name is required",
    );
  });
});
