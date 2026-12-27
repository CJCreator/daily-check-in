import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { contrastRatio, contrastText } from "@/lib/attendance";

describe("contrastRatio (WCAG 2.x)", () => {
  it("is 21:1 for black on white and 1:1 for a colour on itself", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#3b82f6", "#3b82f6")).toBeCloseTo(1, 5);
  });

  it("returns null for anything that is not a 6-digit hex", () => {
    expect(contrastRatio("red", "#ffffff")).toBeNull();
    expect(contrastRatio("#fff", "#ffffff")).toBeNull();
  });
});

describe("contrastText", () => {
  it("picks the ink colour for the attendance blue, where white only reaches about 3.7:1", () => {
    // #3b82f6 (WFH in the seed data): white 3.68:1, ink ~4.9:1.
    expect(contrastText("#3b82f6")).toBe("#111827");
    expect(contrastRatio("#3b82f6", "#111827")!).toBeGreaterThan(4.5);
  });

  it("uses white on dark colours and ink on light-mid colours", () => {
    expect(contrastText("#1e3a8a")).toBe("#ffffff");
    expect(contrastText("#10b981")).toBe("#111827");
  });

  it("falls back to white for unparseable input", () => {
    expect(contrastText("not-a-colour")).toBe("#ffffff");
  });

  it("returns the better of the two for a colour that fails both (purple, #8b5cf6)", () => {
    // Neither text colour reaches 4.5:1 here. The app has to warn at save time; see DESIGN.md §9.
    const best = Math.max(
      contrastRatio("#8b5cf6", "#ffffff")!,
      contrastRatio("#8b5cf6", "#111827")!,
    );
    expect(best).toBeLessThan(4.5);
    // White (about 4.24:1) edges out the ink (about 4.19:1).
    expect(contrastText("#8b5cf6")).toBe("#ffffff");
  });
});

describe("default attendance code colours", () => {
  it("every colour in the company seed is readable with its text colour (WCAG AA 4.5:1)", () => {
    const seed = readFileSync("scripts/seed-company.ts", "utf8");
    const codes = [
      ...seed.matchAll(
        /short_code: "(\w+)",\s+label: "[^"]+",\s+color: "(#\w{6})"/g,
      ),
    ].map((m) => ({ code: m[1]!, color: m[2]! }));
    expect(codes.length).toBeGreaterThanOrEqual(9);

    const unreadable = codes.filter(
      (c) => contrastRatio(c.color, contrastText(c.color))! < 4.5,
    );
    expect(unreadable).toEqual([]);
  });
});
