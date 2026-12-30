import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { buildForm16, form16Lines, type Form16Input } from "@/lib/form16";
import {
  calculateAnnualIncomeTax,
  calculateProjectedMonthlyTds,
  taxTableWarning,
} from "@/lib/tax";
import { DEFAULT_DECLARATION } from "@/lib/tax-declarations";

const WARNING = "Tax rates for 2027-28 have not been added yet";

describe("a table for each tax year", () => {
  it("has 2025-26 and 2026-27", () => {
    expect(taxTableWarning("2025-26")).toBeNull();
    expect(taxTableWarning("2026-27")).toBeNull();
  });

  it("warns for a year with no table", () => {
    expect(taxTableWarning("2027-28")).toContain(WARNING);
    expect(taxTableWarning("2027-28")).toContain("2026-27 rates");
  });

  it("gives the same tax for 2025-26, 2026-27 and a year with no table", () => {
    for (const regime of ["new", "old"] as const) {
      for (const grossSalary of [600000, 1260000, 2400000, 5100000, 60000000]) {
        const tax = (financialYear?: string) =>
          calculateAnnualIncomeTax({ grossSalary, regime, financialYear })
            .totalAnnualTax;
        expect(tax("2025-26")).toBe(tax());
        expect(tax("2026-27")).toBe(tax());
        expect(tax("2027-28")).toBe(tax());
      }
    }
  });

  it("keeps the 2026-27 monthly TDS unchanged", () => {
    const projected = calculateProjectedMonthlyTds({
      ytdGross: 0,
      ytdTdsDeducted: 0,
      currentMonthGross: 200000,
      monthsCompleted: 0,
      regime: "new",
      currentDate: "2026-04-30",
    });
    expect(projected.annualTaxResult.totalAnnualTax).toBe(292500);
    expect(projected.monthlyTds).toBe(24375);
  });
});

function form16(financialYear: string) {
  const start = Number(financialYear.slice(0, 4));
  const input: Form16Input = {
    financialYear,
    employer: {
      legalName: "Acme",
      pan: "",
      tan: "",
      address: "",
      city: "",
      state: "",
      pincode: "",
      signatoryName: "",
      signatoryDesignation: "",
    },
    employee: { name: "Asha", pan: "", employeeCode: "E1" },
    regime: "new",
    declared: true,
    declarations: undefined,
    payslips: [
      {
        period_end: `${start}-04-30`,
        gross_pay: 100000,
        basic_wage: 50000,
        hra: 20000,
        deduction_pf: 0,
        deduction_esi: 0,
        deduction_pt: 0,
        deduction_tds: 0,
      },
    ],
  };
  return form16Lines(input, buildForm16(input), 0)
    .flatMap((l) => (l.kind === "text" ? [l.text] : []))
    .join(" ");
}

function screen(financialYear: string) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={DEFAULT_DECLARATION}
        readOnly={false}
        saving={false}
        onSave={() => {}}
        financialYear={financialYear}
      />
    </QueryClientProvider>,
  );
}

describe("HR is told when a year has no table", () => {
  it("on Form 16", () => {
    expect(form16("2027-28")).toContain("Tax rates for 2027-28");
    expect(form16("2026-27")).not.toContain("have not been added");
  });

  it("on the tax declaration screen", () => {
    expect(screen("2027-28")).toContain(WARNING);
    expect(screen("2026-27")).not.toContain("have not been added");
  });
});
