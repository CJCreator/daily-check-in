import { describe, expect, it } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeclarationForm } from "@/features/tax/components/DeclarationForm";
import { buildForm16, form16Lines, type Form16Input } from "@/lib/form16";
import { renderForm16 } from "@/lib/form16.server";
import { extractPdfText } from "@/lib/pdf.server";
import { calculateProjectedMonthlyTds, type TaxDeclarations } from "@/lib/tax";
import {
  DEFAULT_DECLARATION,
  EMPTY_YTD,
  resolveTds,
  type DeclarationFields,
} from "@/lib/tax-declarations";

const claim = (over: Partial<DeclarationFields>): DeclarationFields => ({
  ...DEFAULT_DECLARATION,
  regime: "old",
  section_80c: 150000,
  ...over,
});
const REFUSED = claim({ verification_status: "rejected" });

/** 1,00,000 a month, leaving on 31 December with no tax taken yet, as the settlement asks. */
const leaving = (
  declarations: Partial<TaxDeclarations>,
  over: { regime?: "old" | "new"; currentDate?: string } = {},
) =>
  calculateProjectedMonthlyTds({
    ytdGross: 800000,
    ytdTdsDeducted: 0,
    currentMonthGross: 100000,
    monthsCompleted: 11,
    regime: over.regime ?? "old",
    declarations,
    ytdPt: 1600,
    ptMonthly: 200,
    currentDate: over.currentDate ?? "2026-12-31",
    cutoffDate: "02-15",
  }).monthlyTds;

describe("HR's check counts straight away, before the proof cut-off", () => {
  it("takes a refused claim out of the final settlement", () => {
    expect(leaving(claim({}))).toBe(54226);
    expect(leaving(REFUSED)).toBe(85426);
  });

  it("uses what HR approved after a partial or full approval", () => {
    expect(
      leaving(
        claim({
          verification_status: "partially_verified",
          section_80c_verified: 100000,
        }),
      ),
    ).toBeGreaterThan(54226);
    expect(
      leaving(
        claim({
          verification_status: "verified",
          section_80c_verified: 150000,
        }),
      ),
    ).toBe(54226);
  });

  it("keeps claimed amounts while HR has never checked", () => {
    expect(leaving(claim({ verification_status: "pending" }))).toBe(54226);
  });

  it("changes nothing under the new regime", () => {
    expect(leaving(REFUSED, { regime: "new" })).toBe(
      leaving(claim({}), { regime: "new" }),
    );
  });

  it("changes nothing after the cut-off", () => {
    const after = { currentDate: "2027-02-28" };
    expect(leaving(REFUSED, after)).toBe(85426);
    expect(leaving(claim({}), after)).toBe(85426);
  });

  it("applies to a monthly payroll run", () => {
    const tds = (declaration: DeclarationFields) => {
      const profile = resolveTds({
        flatMonthlyTds: 0,
        declaration,
        ytd: { ...EMPTY_YTD },
        periodEnd: "2026-04-30",
        cutoffDate: "02-15",
      }).taxProfile!;
      return calculateProjectedMonthlyTds({
        ...profile,
        currentMonthGross: 100000,
      }).monthlyTds;
    };
    expect(tds(REFUSED)).toBeGreaterThan(tds(claim({})));
  });
});

const payslips = ["04", "05", "06", "07", "08", "09", "10", "11", "12"].map(
  (month) => ({
    period_end: `2026-${month}-28`,
    gross_pay: 100000,
    basic_wage: 50000,
    hra: 20000,
    deduction_pf: 0,
    deduction_esi: 0,
    deduction_pt: 200,
    deduction_tds: 0,
  }),
);

describe("HR's check on Form 16 before the cut-off", () => {
  it("shows only what HR approved, and says why", () => {
    const input: Form16Input = {
      financialYear: "2026-27",
      employer: {
        legalName: "Acme",
        pan: "",
        tan: "",
        address: "1 Road",
        city: "Pune",
        state: "MH",
        pincode: "411001",
        signatoryName: "",
        signatoryDesignation: "",
      },
      employee: { name: "Asha", pan: "", employeeCode: "E1" },
      regime: "old",
      declared: true,
      declarations: REFUSED,
      payslips,
    };
    const result = buildForm16(input);
    expect(result.chapterViaTotalOnly).toBe(true);
    const text = form16Lines(input, result, 1800)
      .map((l) => ("text" in l ? l.text : ""))
      .join("\n");
    expect(text).toContain("only the amounts HR approved");
    expect(text).not.toContain("cutoff");
  });

  it("reads the check from the saved row, with or without update 0179", async () => {
    const tables: Record<string, unknown[]> = {
      payroll_runs: [
        { id: "r1", status: "published", period_end: "2026-04-28" },
      ],
      payslips: [{ ...payslips[0], id: "p1", payroll_run_id: "r1" }],
      employees: [{ name: "Asha", pan: "", employee_code: "E1" }],
      // A row as it is before update 0179: no note column.
      employee_tax_declarations: [
        {
          ...DEFAULT_DECLARATION,
          employee_id: "e1",
          regime: "old",
          section_80c: 150000,
          verification_status: "rejected",
        },
      ],
    };
    const db = {
      from(table: string) {
        const rows = tables[table] ?? [];
        const chain: object = new Proxy(
          {},
          {
            get: (_, key) =>
              key === "maybeSingle"
                ? async () => ({ data: rows[0] ?? null, error: null })
                : key === "then"
                  ? (resolve: (v: unknown) => void) =>
                      resolve({ data: rows, error: null })
                  : () => chain,
          },
        );
        return chain;
      },
    };
    const { bytes } = await renderForm16(db as never, "e1", "2026-27");
    expect(extractPdfText(bytes)).toContain("only the amounts HR approved");
  });
});

const screen = (declaration: DeclarationFields, hr = false) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <DeclarationForm
        initial={declaration}
        readOnly={hr}
        isHr={hr}
        saving={false}
        onSave={() => {}}
        financialYear="2026-27"
        employeeId="emp-1"
      />
    </QueryClientProvider>,
  );
const deductions = (html: string) =>
  /Total deductions:<\/span><span[^>]*>₹(?:<!-- -->)?([\d,]+)/.exec(html)?.[1];

describe("HR's check on the declaration screen", () => {
  it("estimates tax from the approved amounts", () => {
    expect(deductions(screen(claim({})))).toBe("2,00,000");
    expect(deductions(screen(REFUSED))).toBe("50,000");
  });

  it("tells the employee and HR what stays in force after a change", () => {
    const changed = claim({
      verification_status: "rejected",
      changed_after_check: true,
    });
    for (const html of [screen(changed), screen(changed, true)]) {
      expect(html).toContain(
        "HR&#x27;s approved amounts stay in force for the whole form until HR checks again. New or larger claims do not count until then.",
      );
      expect(html).not.toContain("rejected");
    }
  });
});
