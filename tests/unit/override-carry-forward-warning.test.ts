import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The override functions return the carry-forward warning instead of throwing it: a throw
// after the override is saved made the client roll back a change that was stored.
const source = readFileSync(
  join(import.meta.dir, "../../src/lib/approvals.functions.ts"),
  "utf8",
);

function functionBody(name: string): string {
  const start = source.indexOf(`export const ${name} = createServerFn`);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = source.indexOf("export const ", start + 1);
  return source.slice(start, next === -1 ? undefined : next);
}

describe("override functions return the carry-forward warning", () => {
  for (const name of [
    "overrideAttendanceEntry",
    "batchOverrideAttendanceEntries",
  ]) {
    test(`${name} does not throw the warning after saving`, () => {
      expect(functionBody(name)).not.toContain("throw new Error(warning)");
    });

    test(`${name} returns a warning on every success path`, () => {
      const body = functionBody(name);
      const returns =
        body.match(/return \{\s*ok: true as const[\s\S]*?\};/g) ?? [];
      expect(returns.length).toBeGreaterThan(0);
      for (const ret of returns) {
        expect(ret).toContain("warning");
      }
    });
  }
});
