/**
 * Owner decisions, 2026-12-09:
 * - An idle (automatic) sign-out keeps unsent attendance; only a manual sign-out may clear it,
 *   and the idle popup's "Sign out" button goes through the same warning as the header button.
 * - EMP-01 follow-up: a slow settlement reply for an earlier employee is ignored.
 * Source-text checks, in the house style.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("idle sign-out keeps pending leave withdrawals", () => {
  const shell = read("src/components/AppShell.tsx");

  it("signOut clears pending records only when not told to keep them", () => {
    expect(shell).toMatch(
      /async function signOut\(options\?: \{ keepPendingRecords\?: boolean \}\)/,
    );
    expect(shell).toMatch(
      /if \(!options\?\.keepPendingRecords\) \{\s*clearPendingRecords\(/,
    );
  });

  it("the idle timeout keeps pending records", () => {
    expect(shell).toContain("signOutRef.current({ keepPendingRecords: true })");
    expect(shell).not.toMatch(/signOutRef\.current\(\)/);
  });

  it("the idle popup's Sign out button uses the warning path", () => {
    const popup = shell.slice(shell.indexOf("Session inactivity warning"));
    expect(popup).toContain("requestSignOut()");
  });
});

describe("settlement reply for an earlier employee is ignored", () => {
  const hook = read("src/features/offboarding/useOffboarding.ts");
  const fn = hook.slice(
    hook.indexOf("const openSettlementInspector"),
    hook.indexOf("const teamName = "),
  );

  it("each open takes a new request number", () => {
    expect(fn).toContain("const requestId = ++settlementRequestRef.current;");
  });

  it("stale replies and errors are dropped before touching state", () => {
    const afterCompute = fn.slice(fn.indexOf("await computeDraft("));
    expect(afterCompute.indexOf("if (isStale()) return;")).toBeLessThan(
      afterCompute.indexOf("setActiveCalculation(calc)"),
    );
    const catchBlock = fn.slice(fn.indexOf("} catch (e) {"));
    expect(catchBlock.trimStart().split("\n")[1]).toContain(
      "if (isStale()) return;",
    );
    expect(fn).toContain("if (!isStale()) setCalcLoading(false);");
  });
});
