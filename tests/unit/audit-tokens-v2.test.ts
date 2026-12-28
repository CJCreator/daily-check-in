import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");

describe("v2 design tokens", () => {
  const css = read("src/styles.css");
  it("defines status tokens in light and dark and maps them for Tailwind", () => {
    for (const t of ["success", "warning", "info"]) {
      expect(css).toContain(`--color-${t}: var(--${t});`);
      expect(css).toContain(`--color-${t}-text: var(--${t}-text);`);
      expect(css.match(new RegExp(`--${t}-text: oklch`, "g"))?.length).toBe(2);
    }
    expect(css).toContain("--success-text: oklch(0.432 0.095 166.913)");
    expect(css).toContain("--success-text: oklch(0.905 0.093 164.15)");
  });
  it("uses the v2 input border values and keeps border", () => {
    expect(css).toContain("--input: oklch(0.63 0.015 262)");
    expect(css).toContain("--input: oklch(0.56 0.02 262)");
    expect(css).toContain("--border: oklch(0.91 0.01 250)");
  });
  it("inputs use a 2px focus ring and an invalid style", () => {
    for (const f of ["input", "textarea", "select"]) {
      const src = read(`src/components/ui/${f}.tsx`);
      expect(src).toContain("focus-visible:ring-2");
      expect(src).not.toContain("ring-1");
      expect(src).toContain("aria-invalid:border-destructive");
    }
  });
  it("badge uses focus-visible", () => {
    const src = read("src/components/ui/badge.tsx");
    expect(src).toContain("focus-visible:ring-2");
    expect(src).not.toMatch(/\bfocus:ring/);
  });
  it("StatusChip and ShiftStatusBadge use tokens only", () => {
    for (const f of [
      "src/components/StatusChip.tsx",
      "src/components/ui/shift-status-badge.tsx",
    ]) {
      const src = read(f);
      expect(src).not.toMatch(
        /\b(amber|emerald|sky|rose|red|green|yellow|orange|blue)-\d{2,3}/,
      );
      expect(src).not.toContain("text-[11px]");
    }
    const chip = read("src/components/StatusChip.tsx");
    expect(chip).toContain("text-success-text");
    expect(chip).toContain("text-destructive-text");
  });
});
