import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(
  join(process.cwd(), "src/components/leave/LeaveRequestSheet.tsx"),
  "utf8",
);

describe("LeaveRequestSheet half-day day count (DAY-01)", () => {
  it("shows the effective requested days in the Requested tile", () => {
    expect(source).toContain("{effectiveRequestedDays}d");
    expect(source).not.toContain("{validation.workingDays}d");
  });

  it("feeds the same effective value to the projection", () => {
    expect(source).toContain(
      "calculateProjectedBalance(codeBalance, effectiveRequestedDays)",
    );
  });

  it("reads validation.workingDays only to build the effective value", () => {
    const uses = source.match(/validation\.workingDays\b(?!\s*&&)/g) ?? [];
    expect(uses.length).toBe(1);
  });
});
