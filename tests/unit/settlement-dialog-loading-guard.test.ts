/**
 * EMP-01: the settlement dialog must never read or act on a missing or stale calculation.
 * Source-text checks, in the house style.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("settlement dialog loading guard", () => {
  const dialog = read("src/features/offboarding/SettlementDialog.tsx");
  const hook = read("src/features/offboarding/useOffboarding.ts");
  const footer = dialog.slice(dialog.indexOf("<DialogFooter>"));

  it("the footer never reads activeCalculation without a null check", () => {
    expect(footer.length).toBeGreaterThan(0);
    expect(footer).not.toContain("activeCalculation.");
    expect(footer).toContain("activeCalculation?.prepared_by_user_id");
  });

  it("Save Draft and Prepare/Confirm are disabled while loading or empty", () => {
    const matches = footer.match(/calcLoading \|\| !activeCalculation/g) ?? [];
    expect(matches.length).toBe(2);
  });

  it("openSettlementInspector clears the old calculation before computing", () => {
    const body = hook.slice(hook.indexOf("const openSettlementInspector"));
    const clear = body.indexOf("setActiveCalculation(null)");
    const open = body.indexOf("setSettlementModalOpen(true)");
    const compute = body.indexOf("computeDraft(");
    expect(clear).toBeGreaterThan(-1);
    expect(clear).toBeLessThan(open);
    expect(clear).toBeLessThan(compute);
  });
});
