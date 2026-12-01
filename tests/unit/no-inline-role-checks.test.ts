/**
 * WP 3.3: application code asks named helpers or permissions, not role lists. The only files that
 * may contain `roles.includes` or `roles.some` are the helper modules themselves.
 */
import { setDefaultTimeout } from "bun:test";

import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

const SRC = path.resolve(__dirname, "../../src");
const ALLOWED = new Set(["lib/roles.ts", "lib/permissions.ts"]);
const PATTERN = /roles\.(includes|some)\b/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe("no inline role checks", () => {
  it("scans the source tree (not vacuous)", () => {
    expect(sourceFiles(SRC).length).toBeGreaterThan(100);
  });

  it("roles.includes and roles.some appear only in roles.ts and permissions.ts", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const rel = path.relative(SRC, file).split(path.sep).join("/");
      if (ALLOWED.has(rel)) continue;
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, i) => {
        if (PATTERN.test(line))
          offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
