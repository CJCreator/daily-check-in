import { describe, expect, test } from "bun:test";

import {
  flagAccessDenied,
  rememberReturnPath,
  safeReturnPath,
  takeAccessDeniedNotice,
  takeReturnPath,
} from "@/lib/session-return";

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("safeReturnPath", () => {
  test("keeps in-app paths with query and hash", () => {
    expect(safeReturnPath("/payroll-runs")).toBe("/payroll-runs");
    expect(safeReturnPath("/approvals?tab=leave#top")).toBe(
      "/approvals?tab=leave#top",
    );
  });
  test("drops anything that could leave the site", () => {
    for (const bad of [
      "https://evil.example/x",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "/ok\nHost: x",
      "",
      null,
      undefined,
      42,
    ]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });
  test("never returns to sign-in pages or the bare root", () => {
    expect(safeReturnPath("/auth")).toBeNull();
    expect(safeReturnPath("/mfa")).toBeNull();
    expect(safeReturnPath("/")).toBeNull();
  });
});

describe("remembered return path", () => {
  test("is read once and cleared", () => {
    const s = fakeStorage();
    rememberReturnPath("/my-payslips", s);
    expect(takeReturnPath(s)).toBe("/my-payslips");
    expect(takeReturnPath(s)).toBeNull();
  });
  test("an unsafe path is never stored", () => {
    const s = fakeStorage();
    rememberReturnPath("//evil.example", s);
    expect(takeReturnPath(s)).toBeNull();
  });
  test("a tampered stored value is rejected on read", () => {
    const s = fakeStorage();
    s.setItem("checkin.return-to", "https://evil.example");
    expect(takeReturnPath(s)).toBeNull();
  });
});

describe("access notice", () => {
  test("shows once", () => {
    const s = fakeStorage();
    expect(takeAccessDeniedNotice(s)).toBe(false);
    flagAccessDenied(s);
    expect(takeAccessDeniedNotice(s)).toBe(true);
    expect(takeAccessDeniedNotice(s)).toBe(false);
  });
});
