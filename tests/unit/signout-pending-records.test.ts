import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import {
  clearPendingRecords,
  countPendingRecords,
  createPendingStore,
} from "@/lib/pending-store";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("AUTH-16 sign-out keeps unuploaded attendance safe", () => {
  it("counts a user's pending records across stores, then clears them", () => {
    const a = createPendingStore<{ id: string }>("t-a", memoryStorage());
    const b = createPendingStore<{ id: string }>("t-b", memoryStorage());
    a.forUser("u1").put({ id: "1" });
    a.forUser("u1").put({ id: "2" });
    b.forUser("u1").put({ id: "3" });
    b.forUser("u2").put({ id: "4" });
    expect(countPendingRecords("u1")).toBe(3);
    expect(countPendingRecords("u2")).toBe(1);
    expect(countPendingRecords(null)).toBe(0);
    clearPendingRecords("u1");
    expect(countPendingRecords("u1")).toBe(0);
    expect(countPendingRecords("u2")).toBe(1);
    clearPendingRecords("u2");
  });

  it("the sign-out button checks pending records before anything is cleared", () => {
    const src = readFileSync("src/components/AppShell.tsx", "utf8");
    expect(src).toContain("onClick={requestSignOut}");
    const request = src.slice(src.indexOf("function requestSignOut()"));
    const check = request.indexOf("countPendingRecords(");
    const guard = request.indexOf("setPendingSignOutCount(count)");
    const signOut = request.indexOf("void signOut()");
    expect(check).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(check);
    expect(signOut).toBeGreaterThan(guard);
    // Clearing only happens inside signOut, which the dialog calls on confirm.
    expect(src).toContain("Sign out anyway");
    expect(src).toContain("Stay signed in");
    expect(src).toContain("Leave withdrawal still being sent");
    expect(src).not.toMatch(/attendance records? on this device/);
  });
});
