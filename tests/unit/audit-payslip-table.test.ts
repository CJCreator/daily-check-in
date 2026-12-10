import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import { parseDeductionDraft } from "@/features/payroll/components/PayslipTable";

const src = readFileSync(
  "src/features/payroll/components/PayslipTable.tsx",
  "utf8",
);

describe("PayslipTable audit fixes", () => {
  it("PAY-07: header cells have scope and the table has a caption", () => {
    expect(src).toContain("<caption");
    expect(src).not.toMatch(/<th\s+className/);
    expect(src).toContain('<th scope="col"');
  });

  it("PAY-08: deduction input is labelled, shared, and validated", () => {
    expect(src).not.toContain("<input");
    expect(src).toContain("aria-label={`Deductions for ");
    expect(src).toContain("aria-invalid");
    expect(parseDeductionDraft("")).toEqual({
      ok: false,
      error: "Enter an amount, or 0 for none.",
    });
    expect(parseDeductionDraft("  ").ok).toBe(false);
    expect(parseDeductionDraft("-5").ok).toBe(false);
    expect(parseDeductionDraft("0")).toEqual({ ok: true, value: 0 });
    expect(parseDeductionDraft("12.5")).toEqual({ ok: true, value: 12.5 });
  });

  it("PAY-09: icon buttons are named and use the shared size", () => {
    expect(src).toContain("aria-label={`Itemize deductions for ");
    expect(src).toContain("aria-label={`View itemized deductions for ");
    expect(src).not.toContain("h-6 w-6");
    expect(src).not.toContain("h-7 w-7");
  });

  it("uses text-xs and no raw ISO dates in tooltips", () => {
    expect(src).not.toContain("text-[11px]");
    expect(src).toContain("formatDayShortIst(sp.startDate)");
  });
});
