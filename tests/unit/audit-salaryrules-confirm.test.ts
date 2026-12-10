import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { statutoryChanges } from "../../src/features/salary-rules/statutory-changes";
import { DEFAULT_RULE, toParams } from "../../src/lib/payroll";

const read = (p: string) => readFileSync(p, "utf8");
const route = read("src/routes/_authenticated/salary-rules.tsx");
const fields = read("src/features/salary-rules/RuleFields.tsx");
const pt = read("src/features/salary-rules/PtStateRulesSection.tsx");

describe("PAY-26 statutory change summary", () => {
  const saved = toParams(undefined, DEFAULT_RULE);

  test("no change gives no entries", () => {
    expect(statutoryChanges(saved, { ...saved })).toEqual([]);
  });

  test("lists each changed PF and ESI value old to new", () => {
    const out = statutoryChanges(saved, {
      ...saved,
      pf_rate_percentage: saved.pf_rate_percentage + 1,
      esi_wage_ceiling: 30000,
    });
    expect(out.map((c) => c.label)).toEqual(["PF rate", "ESI gross threshold"]);
    expect(out[1]!.to).toBe("₹30,000");
  });

  test("route confirms org statutory changes before saving", () => {
    expect(route).toContain("statutoryChanges(resolvedOrgRule, value)");
    expect(route).toContain("apply to payroll runs created from now on");
  });
});

describe("PAY-27 and PAY-28 wording and labels", () => {
  test("no jargon or title case", () => {
    expect(fields).not.toContain("Pay Divisor Strategy");
    expect(route).not.toContain('Salary Rules"');
    expect(fields).toContain("Days used to work out daily pay");
  });

  test("pt slab inputs have labels", () => {
    expect(fields).toContain("-slab-${idx}-min");
    expect(pt).toContain("fieldId(state, idx,");
    expect(pt).not.toMatch(/<span>Gross from/);
  });
});
