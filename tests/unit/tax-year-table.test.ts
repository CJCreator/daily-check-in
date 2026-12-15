import { describe, expect, it } from "bun:test";
import {
  SECTION_87A_LIMITS,
  STANDARD_DEDUCTION,
  TAX_TABLES,
  calculateAnnualIncomeTax,
  getTaxTable,
} from "@/lib/tax";
import { loadRunTaxInputs } from "@/lib/tax-payroll.server";

function fakeDb() {
  const query = {
    select: () => query,
    upsert: () => query,
    eq: () => query,
    in: () => query,
    gte: () => query,
    lt: () => query,
    lte: () => query,
    order: () => query,
    range: () => query,
    maybeSingle: async () => ({ data: null, error: null }),
    then(resolve: (value: { data: unknown[]; error: null }) => void) {
      resolve({ data: [], error: null });
    },
  };
  return {
    from() {
      return query;
    },
  };
}

describe("per-year tax tables", () => {
  it("keeps 2025-26 as the only configured entry and preserves shared constants", () => {
    expect(Object.keys(TAX_TABLES)).toEqual(["2025-26"]);
    expect(STANDARD_DEDUCTION).toEqual({ new: 75000, old: 50000 });
    expect(SECTION_87A_LIMITS).toEqual({
      new: { maxTaxable: 1200000, maxRebate: 60000 },
      old: { maxTaxable: 500000, maxRebate: 12500 },
    });
  });

  it("returns the 2025-26 table with exact: true for 2025-26", () => {
    const result = getTaxTable("2025-26");
    expect(result.exact).toBe(true);
    expect(result.table).toBe(TAX_TABLES["2025-26"]!);
  });

  it("falls back to the 2025-26 table with exact: false for 2026-27", () => {
    const result = getTaxTable("2026-27");
    expect(result.exact).toBe(false);
    expect(result.table).toBe(TAX_TABLES["2025-26"]!);
  });

  it("rejects non-financial-year inputs", () => {
    for (const bad of ["2025-27", "2025-2026", "2025", "abc", ""]) {
      expect(() => getTaxTable(bad)).toThrow("Invalid financial year.");
    }
  });

  it("uses the fallback table identically in annual tax calculation and rejects invalid FY", () => {
    const exact = calculateAnnualIncomeTax({
      grossSalary: 1500000,
      regime: "new",
      financialYear: "2025-26",
    });
    const fallback = calculateAnnualIncomeTax({
      grossSalary: 1500000,
      regime: "new",
      financialYear: "2026-27",
    });
    expect(fallback).toEqual(exact);
    expect(() =>
      calculateAnnualIncomeTax({
        grossSalary: 1500000,
        regime: "new",
        financialYear: "2025-27",
      }),
    ).toThrow("Invalid financial year.");
  });
});

describe("loadRunTaxInputs taxTableFallback flag", () => {
  const employees = [{ id: "emp-1", name: "Asha", monthly_tds: 0 }];

  it("sets taxTableFallback to false for 2025-26 payroll runs", async () => {
    const inputs = await loadRunTaxInputs(
      fakeDb(),
      { id: "run-25", period_end: "2026-03-31" },
      employees,
    );
    expect(inputs.financialYear).toBe("2025-26");
    expect(inputs.taxTableFallback).toBe(false);
  });

  it("sets taxTableFallback to true for 2026-27 payroll runs", async () => {
    const inputs = await loadRunTaxInputs(
      fakeDb(),
      { id: "run-26", period_end: "2026-10-31" },
      employees,
    );
    expect(inputs.financialYear).toBe("2026-27");
    expect(inputs.taxTableFallback).toBe(true);
  });
});
