import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const root = read("src/routes/__root.tsx");
const gate = read("src/components/HealthGate.tsx");
const boundary = read("src/components/ErrorBoundary.tsx");
const palette = read("src/components/CommandPalette.tsx");
const all = [root, boundary, gate, palette].join("\n");

describe("errors audit", () => {
  test("no raw palette colours or 11px text", () => {
    expect(all).not.toMatch(
      /(amber|red|rose|yellow|orange|emerald|green|sky|blue)-\d{2,3}/,
    );
    expect(all).not.toContain("text-[11px]");
  });
  test("one 'Go to Home' label, shared Button", () => {
    expect(root).toContain("Go to Home");
    expect(root).not.toContain("Go home");
    expect(root).not.toContain("Go to Dashboard");
    expect(root).not.toContain("<button");
  });
  test("health banner: plain copy, single live role", () => {
    expect(gate).not.toContain("aria-live");
    expect(gate).toContain('role="alert"');
    expect(gate).toContain("text-warning-text");
    expect(gate).not.toMatch(/probe\)?\.? *<|data intact/i);
  });
  test("palette: recents carry a path, sections not raw routes", () => {
    expect(palette).toContain("ACTION_PATHS");
    expect(palette).toContain("SECTION_LABELS");
    expect(palette).not.toMatch(/>\s*\{route\.path\}/);
    expect(palette).toContain("text-warning-text");
  });
});
