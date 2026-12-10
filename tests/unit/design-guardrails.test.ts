import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Design guardrails: scans every .ts/.tsx file under src/ (except the generated
 * route tree) and fails on patterns the design system forbids.
 *
 * Rules:
 *  1. text-[11px]            -> use text-xs
 *  2. raw palette colours    -> use success / warning / info / destructive tokens
 *                               (or neutral tokens). Matches any prefix/variant,
 *                               e.g. bg-red-500, dark:text-amber-300/80.
 *  3. text-destructive       -> use text-destructive-text for text. A line that
 *                               also has bg-destructive is treated as a
 *                               destructive button/background and is allowed.
 *
 * ALLOWLIST: file (relative to repo root, forward slashes) -> { rules, reason }.
 * Only genuine exceptions (user-picked colours, charts) belong here. Rule ids:
 * "text-11px", "raw-palette", "destructive-text".
 * (bg-white behind the QR code in src/routes/mfa.tsx is not a palette colour,
 * so it needs no entry.)
 */
const ALLOWLIST: Record<string, { rules: string[]; reason: string }> = {};

const ROOT = join(import.meta.dir, "..", "..");
const SRC = join(ROOT, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && name !== "routeTree.gen.ts")
      out.push(p);
  }
  return out;
}

const PALETTE =
  /(?<![\w-])(?:[\w[\]:=-]+:)*(?:bg|text|border|ring|from|to|via|fill|stroke|divide|outline|shadow|decoration|accent|caret|placeholder)-(?:red|rose|pink|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia)-\d{2,3}(?:\/\d+)?/;
const DESTRUCTIVE_TEXT = /(?<![\w-])(?:[\w[\]:=-]+:)*text-destructive(?![-\w])/;
const DESTRUCTIVE_BG = /(?<![\w-])bg-destructive(?![-\w])/;

function isAllowed(file: string, rule: string): boolean {
  return ALLOWLIST[file]?.rules.includes(rule) ?? false;
}

function scan(): Record<string, string[]> {
  const found: Record<string, string[]> = {
    "text-11px": [],
    "raw-palette": [],
    "destructive-text": [],
  };
  for (const abs of walk(SRC)) {
    const file = relative(ROOT, abs).split("\\").join("/");
    const lines = readFileSync(abs, "utf8").split("\n");
    lines.forEach((line, i) => {
      const where = `${file}:${i + 1}  ${line.trim().slice(0, 100)}`;
      if (line.includes("text-[11px]") && !isAllowed(file, "text-11px")) {
        found["text-11px"]!.push(where);
      }
      if (PALETTE.test(line) && !isAllowed(file, "raw-palette")) {
        found["raw-palette"]!.push(where);
      }
      if (
        DESTRUCTIVE_TEXT.test(line) &&
        !DESTRUCTIVE_BG.test(line) &&
        !isAllowed(file, "destructive-text")
      ) {
        found["destructive-text"]!.push(where);
      }
    });
  }
  return found;
}

describe("design guardrails", () => {
  const found = scan();
  test("no text-[11px] (use text-xs)", () => {
    expect(found["text-11px"]).toEqual([]);
  });
  test("no raw Tailwind palette colours (use semantic tokens)", () => {
    expect(found["raw-palette"]).toEqual([]);
  });
  test("no text-destructive as text (use text-destructive-text)", () => {
    expect(found["destructive-text"]).toEqual([]);
  });
  test("allowlist entries point at real files", () => {
    for (const file of Object.keys(ALLOWLIST)) {
      expect(() => statSync(join(ROOT, file))).not.toThrow();
    }
  });
  test("detectors catch known-bad samples", () => {
    expect(PALETTE.test("dark:hover:bg-red-500/10")).toBe(true);
    expect(PALETTE.test("text-amber-700")).toBe(true);
    expect(PALETTE.test("bg-success/10")).toBe(false);
    expect(DESTRUCTIVE_TEXT.test("text-destructive")).toBe(true);
    expect(DESTRUCTIVE_TEXT.test("text-destructive-text")).toBe(false);
    expect(DESTRUCTIVE_TEXT.test("text-destructive-foreground")).toBe(false);
  });
});
