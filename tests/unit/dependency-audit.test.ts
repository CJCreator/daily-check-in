import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const ci = readFileSync(".github/workflows/ci.yml", "utf8");

/** The text of one job, up to the next job at the same indent. */
const job = (name: string) =>
  ci
    .replace(/\r/g, "")
    .split(`\n  ${name}:\n`)[1]
    ?.split(/\n {2}[\w-]+:\n/)[0] ?? "";

describe("CI stops on serious dependency notices (item 56)", () => {
  test("a notice shows red on its own without stopping the other checks", () => {
    expect(job("dependency-notices")).toContain("bun audit");
    expect(job("check")).not.toContain("bun audit");
    expect(job("ci-passed")).not.toContain("dependency-notices");
  });

  test("runs the audit at high and above", () => {
    expect(ci).toContain("bun audit --audit-level=high");
  });

  test("every allowed notice has a date and a reason beside it", () => {
    const allowed = [...ci.matchAll(/--ignore=(GHSA-[\w-]+)/g)].map(
      (m) => m[1],
    );
    for (const id of allowed) {
      expect(ci).toMatch(
        new RegExp(
          `# ${id} \\| added \\d{4}-\\d{2}-\\d{2} \\| review by \\d{4}-\\d{2}-\\d{2} \\| \\S`,
        ),
      );
    }
  });
});
