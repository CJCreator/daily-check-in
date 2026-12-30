import { describe, expect, it } from "bun:test";

import { buildForm16, form16Lines, type Form16Input } from "@/lib/form16";
import { buildPdf } from "@/lib/pdf.server";
import type { TaxDeclarations } from "@/lib/tax";

const payslips = Array.from({ length: 12 }, (_, i) => {
  const month = ((i + 3) % 12) + 1;
  const year = month >= 4 ? 2026 : 2027;
  return {
    period_end: `${year}-${String(month).padStart(2, "0")}-28`,
    gross_pay: 100000,
    basic_wage: 50000,
    hra: 20000,
    deduction_pf: 0,
    deduction_esi: 0,
    deduction_pt: 200,
    deduction_tds: 0,
  };
});

function printed(
  declarations: Partial<TaxDeclarations>,
  extra: Partial<Form16Input> = {},
) {
  const input: Form16Input = {
    financialYear: "2026-27",
    employer: {
      legalName: "Acme",
      pan: "ABCDE1234F",
      tan: "ABCD12345E",
      address: "1 Road",
      city: "Pune",
      state: "MH",
      pincode: "411001",
      signatoryName: "",
      signatoryDesignation: "",
    },
    employee: { name: "Asha", pan: "ABCDE1234F", employeeCode: "E1" },
    regime: "old",
    declared: true,
    declarations: { regime: "old", ...declarations },
    // April to December: before the proof cutoff, so declared amounts count.
    payslips: payslips.slice(0, 9),
    ...extra,
  };
  const lines = form16Lines(input, buildForm16(input), 2400).flatMap((l) =>
    l.kind === "text" ? [l.text] : [],
  );
  const amount = (label: string) => {
    const line = lines.find((t) => t.startsWith(label));
    return line ? Number(line.split("₹")[1]!.replace(/[,\s]/g, "")) : 0;
  };
  return { lines, amount };
}

/** Income chargeable, less every deduction line below it, is the taxable income printed. */
function expectFiguresToAddUp({ amount }: ReturnType<typeof printed>) {
  const chapterVia =
    amount("Total Chapter VI-A") + amount("Chapter VI-A allowed");
  expect(
    amount("Income chargeable under salaries") -
      chapterVia -
      amount("Less: home loan interest") -
      amount("Less: other exemptions"),
  ).toBe(amount("Total taxable income"));
}

describe("old-regime Form 16 figures add up", () => {
  it("prints home loan interest and other exemptions", () => {
    const form = printed({
      section_80c: 150000,
      section_24b: 180000,
      other_exemptions: 10000,
    });
    expect(form.amount("Less: home loan interest, section 24(b)")).toBe(180000);
    expectFiguresToAddUp(form);
  });

  it("adds up when the home loan is the only deduction, capped at 2,00,000", () => {
    const form = printed({ section_24b: 250000 });
    expect(form.amount("Less: home loan interest")).toBe(200000);
    expectFiguresToAddUp(form);
  });

  it("does not count the home loan twice in the verified total", () => {
    const form = printed(
      {
        section_80c: 150000,
        section_24b: 180000,
        section_24b_verified: 90000,
      },
      { payslips },
    );
    expect(form.amount("Chapter VI-A allowed")).toBe(0);
    expect(form.amount("Less: home loan interest")).toBe(90000);
    expectFiguresToAddUp(form);
  });

  it("prints the approved home loan and other exemptions apart from Chapter VI-A", () => {
    const form = printed(
      {
        section_80c: 150000,
        section_80c_verified: 100000,
        section_24b: 250000,
        section_24b_verified: 250000,
        other_exemptions: 10000,
        other_exemptions_verified: 4000,
      },
      { payslips },
    );
    expect(form.amount("Chapter VI-A allowed")).toBe(100000);
    expect(form.amount("Less: home loan interest")).toBe(200000);
    expect(form.amount("Less: other exemptions")).toBe(4000);
    expectFiguresToAddUp(form);
  });

  it("keeps a full year with a logo and a home loan inside the page", () => {
    const { lines } = printed(
      { section_24b: 200000, section_24b_verified: 200000 },
      { payslips },
    );
    const pdf = buildPdf([
      // What a 36 pt logo takes up.
      { kind: "gap", height: 50 },
      ...lines.map((text) => ({ kind: "text" as const, text })),
    ]);
    const heights = [
      ...Buffer.from(pdf)
        .toString("latin1")
        .matchAll(/([\d.-]+) Td/g),
    ].map((m) => Number(m[1]));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(56);
  });

  it("prints no such line under the new regime", () => {
    const form = printed({ section_24b: 180000 }, { regime: "new" });
    expect(form.lines.join("\n")).not.toContain("home loan");
    expectFiguresToAddUp(form);
  });
});
