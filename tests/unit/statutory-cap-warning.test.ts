import { describe, expect, it } from "bun:test";

import {
  finalizeBlockedReason,
  statutoryCapWarning,
} from "@/features/payroll/helpers";
import { DEFAULT_RULE, computePayslip } from "@/lib/payroll";

const FULL_MONTH = Array(30).fill("P");

describe("PY-04 statutory deduction capping warning", () => {
  it("lists capped statutory components when pay is below deductions", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 10000,
      rule: DEFAULT_RULE,
      manualDeductions: { tds: 9800, other: 3000 },
    });

    expect(slip.gross_pay).toBe(10000);
    expect(slip.deduction_pf).toBe(600);
    expect(slip.deduction_esi).toBe(75);
    expect(slip.deduction_pt).toBe(0);
    expect(slip.deduction_tds).toBe(9325);
    expect(slip.deduction_other).toBe(0);
    expect(slip.net_pay).toBe(0);
    expect(slip.statutoryCapped).toEqual(["TDS"]);
  });

  it("lists every reduced statutory component in order when very low pay caps multiple components", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 500,
      rule: DEFAULT_RULE,
      manualDeductions: { pf: 600, esi: 75, pt: 200, tds: 100 },
    });

    expect(slip.gross_pay).toBe(500);
    expect(slip.deduction_pf).toBe(500);
    expect(slip.deduction_esi).toBe(0);
    expect(slip.deduction_pt).toBe(0);
    expect(slip.deduction_tds).toBe(0);
    expect(slip.statutoryCapped).toEqual(["PF", "ESI", "PT", "TDS"]);
  });

  it("returns an empty list when pay is above deductions", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 30000,
      rule: DEFAULT_RULE,
      manualDeductions: { tds: 1000, other: 500 },
    });

    expect(slip.deduction_tds).toBe(1000);
    expect(slip.deduction_other).toBe(500);
    expect(slip.statutoryCapped).toEqual([]);
  });

  it("returns an empty list when only non-statutory other deductions are capped", () => {
    const slip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 10000,
      rule: DEFAULT_RULE,
      manualDeductions: { other: 12000 },
    });

    expect(slip.deduction_pf).toBe(600);
    expect(slip.deduction_esi).toBe(75);
    expect(slip.deduction_other).toBe(9325);
    expect(slip.statutoryCapped).toEqual([]);
  });

  it("formats a plain-English warning without blocking finalize", () => {
    const cappedSlip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 10000,
      rule: DEFAULT_RULE,
      manualDeductions: { tds: 9800, other: 3000 },
    });
    const normalSlip = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 30000,
      rule: DEFAULT_RULE,
      manualDeductions: { tds: 1000, other: 500 },
    });

    const warning = statutoryCapWarning([
      { employee_name: "Asha", statutoryCapped: cappedSlip.statutoryCapped },
      { employee_name: "Ravi", statutoryCapped: normalSlip.statutoryCapped },
    ]);
    expect(warning).toBe(
      "Statutory deductions were reduced to avoid negative net pay: Asha (TDS).",
    );
    expect(
      statutoryCapWarning([
        { employee_name: "Ravi", statutoryCapped: normalSlip.statutoryCapped },
        { employee_name: "Meena" },
      ]),
    ).toBeNull();
    expect(finalizeBlockedReason({ needs_recalc: false }, 2, false)).toBeNull();
  });
});
