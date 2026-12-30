import { describe, expect, it } from "bun:test";

import { buildForm16, form16Lines, type Form16Input } from "@/lib/form16";
import type { TaxDeclarations } from "@/lib/tax";

function form16(declarations: Partial<TaxDeclarations>) {
  const input: Form16Input = {
    financialYear: "2026-27",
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
    regime: "old",
    declared: true,
    declarations: { regime: "old", ...declarations },
    payslips: [
      {
        period_end: "2026-12-31",
        gross_pay: 100000,
        basic_wage: 50000,
        hra: 20000,
        deduction_pf: 0,
        deduction_esi: 0,
        deduction_pt: 200,
        deduction_tds: 0,
      },
    ],
  };
  return form16Lines(input, buildForm16(input), 200)
    .map((l) => ("text" in l ? l.text : ""))
    .join("\n");
}

describe("Form 16 when HR approves an amount under another section", () => {
  // 25,000 of medical insurance claimed under 80C; HR approved it under 80D.
  const moved: Partial<TaxDeclarations> = {
    section_80c: 25000,
    section_80c_verified: 0,
    section_80d: 0,
    section_80d_verified: 25000,
    verification_status: "partially_verified",
  };

  it("does not print the refused section", () => {
    const text = form16(moved);
    expect(text).not.toMatch(/Section 80C\.+ ₹ 25,000/);
    expect(text).toMatch(/Chapter VI-A allowed \(verified\)\.+ ₹ 25,000/);
  });

  it("does not print a refused home loan that another box made up for", () => {
    const text = form16({
      section_24b: 25000,
      section_24b_verified: 0,
      section_80c_verified: 25000,
      verification_status: "partially_verified",
    });
    expect(text).not.toContain("home loan interest");
  });
});
