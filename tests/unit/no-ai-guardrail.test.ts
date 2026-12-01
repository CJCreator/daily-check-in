import { setDefaultTimeout } from "bun:test";

import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

const ROOT = process.cwd();

const FORBIDDEN = [
  "@typesafe-ai",
  "typesafe.server",
  "TYPESAFE_API_KEY",
  "assessLeaveRiskBatch",
  "assessCoverageSeveritiesBatch",
  "triageBlockers",
  "Automated 1-Click",
  "Automated Schedule Advice",
  "Bulk automated sign-off",
  "Automated timeout sweep",
  "Run Sweep Now",
  "Suggested: ",
  "Quick Presets",
  "Sparkles",
];

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
  ".json",
  ".html",
  ".md",
]);

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else if (
      entry.isFile() &&
      TEXT_EXTENSIONS.has(path.extname(entry.name))
    ) {
      files.push(full);
    }
  }
  return files;
}

const scanTargets = [
  ...walk(path.join(ROOT, "src")),
  path.join(ROOT, "package.json"),
];

describe("No-AI guardrail", () => {
  it("contains no removed AI-automation strings in src/ or package.json", () => {
    const hits: string[] = [];
    for (const file of scanTargets) {
      const content = fs.readFileSync(file, "utf8");
      for (const needle of FORBIDDEN) {
        if (content.includes(needle)) {
          hits.push(`${path.relative(ROOT, file)} contains "${needle}"`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
