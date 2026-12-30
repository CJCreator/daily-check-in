import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { calculateAnnualIncomeTax } from "@/lib/tax";
import {
  DEFAULT_DECLARATION,
  type DeclarationFields,
} from "@/lib/tax-declarations";

const FOUR = "Delhi, Mumbai, Kolkata or Chennai";
const EIGHT =
  "Delhi, Mumbai, Kolkata, Chennai, Bengaluru, Hyderabad, Pune or Ahmedabad";
const HINT = "Bengaluru, Hyderabad, Pune and Ahmedabad now count";

function screen(
  financialYear: string,
  declaration: Partial<DeclarationFields> = {},
) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={{ ...DEFAULT_DECLARATION, regime: "old", ...declaration }}
        readOnly={false}
        saving={false}
        onSave={() => {}}
        financialYear={financialYear}
      />
    </QueryClientProvider>,
  );
}

describe("the metro tick follows the tax year", () => {
  it("names four cities for 2025-26", () => {
    expect(screen("2025-26")).toContain(`(${FOUR})`);
    expect(screen("2025-26")).not.toContain("Pune");
  });

  it("names eight cities for 2026-27 and later", () => {
    expect(screen("2026-27")).toContain(`(${EIGHT})`);
    expect(screen("2027-28")).toContain(`(${EIGHT})`);
  });

  it("points out the new cities when 2026-27 rent is claimed unticked", () => {
    const html = screen("2026-27", { annual_rent_paid: 360000 });
    expect(html).toContain(HINT);
    // The tick stays the employee's own.
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
  });

  it("stays quiet when ticked, without rent, or for 2025-26", () => {
    expect(
      screen("2026-27", { annual_rent_paid: 360000, metro_city: true }),
    ).not.toContain(HINT);
    expect(screen("2026-27")).not.toContain(HINT);
    expect(screen("2025-26", { annual_rent_paid: 360000 })).not.toContain(HINT);
  });
});

describe("the HRA exemption itself is unchanged", () => {
  for (const financialYear of ["2025-26", "2026-27"]) {
    for (const [metro_city, exempt] of [
      [false, 240000],
      [true, 300000],
    ] as const) {
      it(`${financialYear}, metro ${metro_city}`, () => {
        const result = calculateAnnualIncomeTax({
          financialYear,
          regime: "old",
          grossSalary: 1200000,
          annualBasicWage: 600000,
          annualHra: 300000,
          declarations: { annual_rent_paid: 360000, metro_city },
        });
        expect(result.hraExemption).toBe(exempt);
      });
    }
  }
});
