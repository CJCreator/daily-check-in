import { describe, expect, it } from "bun:test";

import { renderForm16 } from "@/lib/form16.server";
import { computePayslip, DEFAULT_RULE } from "@/lib/payroll";
import { calculateProjectedMonthlyTds } from "@/lib/tax";
import { loadRunTaxInputs } from "@/lib/tax-payroll.server";
import { handleUploadTaxProof } from "@/lib/tax.functions";
import {
  DEFAULT_DECLARATION,
  resolveTds,
  sumYtd,
} from "@/lib/tax-declarations";

/** Month ends of FY 2026-27, April first. */
const MONTH_ENDS = [
  "2026-04-30",
  "2026-05-31",
  "2026-06-30",
  "2026-07-31",
  "2026-08-31",
  "2026-09-30",
  "2026-10-31",
  "2026-11-30",
  "2026-12-31",
  "2027-01-31",
  "2027-02-28",
  "2027-03-31",
];

/**
 * Runs a full year through the TDS engine, one payslip per month, as the payroll run does.
 * Metro, basic is 50% of gross, HRA is 40% of basic, no professional tax, old regime, verified rent.
 */
function yearTds(monthlyGross: number[], annualRent: number) {
  const slips: any[] = [];
  for (let m = 0; m < 12; m++) {
    const declaration = {
      ...DEFAULT_DECLARATION,
      regime: "old" as const,
      annual_rent_paid: annualRent,
      annual_rent_paid_verified: annualRent,
      metro_city: true,
    };
    const tax = resolveTds({
      flatMonthlyTds: 0,
      declaration,
      ytd: sumYtd(slips),
      periodEnd: MONTH_ENDS[m]!,
      cutoffDate: "02-15",
    });
    slips.push(
      computePayslip({
        approvedCodes: Array(30).fill("P"),
        scopedDays: 30,
        fullPeriod: true,
        baseSalary: monthlyGross[m]!,
        rule: { ...DEFAULT_RULE, pt_amount: 0, pt_slabs: [] } as any,
        isPfEligible: false,
        isEsiEligible: false,
        codeTreatmentMap: { P: { treatment: "paid_working" } } as any,
        taxProfile: tax.taxProfile!,
      }),
    );
  }
  return slips.map((s) => Number(s.deduction_tds));
}

const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("TDS projection when pay changes during the year", () => {
  const flat = Array(12).fill(100000);
  const raised = flat.map((_, i) => (i >= 6 ? 150000 : 100000));
  const march50k = flat.map((x, i) => (i === 11 ? 50000 : x));

  it("flat pay gives the same TDS as before", () => {
    const tds = yearTds(flat, 360000);
    expect(total(tds)).toBe(98280);
  });

  it("a raise from October with rent 6,00,000 projects the rest of the year on the new basic and HRA", () => {
    const tds = yearTds(raised, 600000);
    expect(total(tds)).toBe(163800);
  });

  it("a raise from October with rent 3,60,000 projects the rest of the year on the new basic and HRA", () => {
    const tds = yearTds(raised, 360000);
    expect(total(tds)).toBe(168480);
  });

  it("a pay drop in March does not refund tax already deducted", () => {
    const tds = yearTds(march50k, 360000);
    // Expected: the 130 extra deducted by February is not refunded, so 89,960 + 130.
    expect(total(tds)).toBe(90090);
    expect(tds[11]).toBe(0);
  });

  it("without ytdBasic and ytdHra the projection still uses this month's figures x 12", () => {
    const result = calculateProjectedMonthlyTds({
      ytdGross: 300000,
      ytdTdsDeducted: 0,
      currentMonthGross: 150000,
      monthsCompleted: 6,
      regime: "old",
      declarations: { annual_rent_paid: 600000, metro_city: true } as any,
      basicWageMonthly: 75000,
      hraMonthly: 30000,
    });
    expect(result.monthlyTds).toBe(12220);
  });
});

const EMP = "11111111-1111-4111-8111-111111111111";

/** A minimal in-memory client: each table returns its rows, or null when not given. */
function memoryClient(rows: Record<string, unknown> = {}): any {
  const from = (name: string) => {
    const result = { data: rows[name] ?? null, error: null };
    const b: any = new Proxy(function () {}, {
      get: (_t, p) =>
        p === "then"
          ? (ok: any, ko: any) => Promise.resolve(result).then(ok, ko)
          : () => b,
    });
    return b;
  };
  return { from };
}

/** Every read of `table` fails; everything else works. */
function failing(client: any, table: string) {
  const bad: any = new Proxy(function () {}, {
    get: (_t, p) =>
      p === "then"
        ? (ok: any) =>
            ok({
              data: null,
              count: null,
              error: { code: "57014", message: "timeout" },
            })
        : () => bad,
  });
  return new Proxy(client, {
    get: (t, p) =>
      p === "from" ? (n: string) => (n === table ? bad : t.from(n)) : t[p],
  });
}

const proof = {
  financialYear: "2026-27",
  section: "section_80c",
  fileName: "receipt.pdf",
  fileUrl: `${EMP}/tax-proof-abc-receipt.pdf`,
  amount: 1000,
};

describe("tax reads that fail are reported, not treated as empty", () => {
  it("a failed declaration read stops a proof upload before anything is written", async () => {
    const writes: unknown[] = [];
    const client = memoryClient();
    const db = failing(client, "employee_tax_declarations");
    const wrapped = new Proxy(db, {
      get: (t, p) =>
        p === "from"
          ? (n: string) => {
              const b = t.from(n);
              return new Proxy(b, {
                get: (bt, bp) =>
                  bp === "insert" || bp === "update"
                    ? (v: unknown) => {
                        writes.push(v);
                        return bt[bp](v);
                      }
                    : bt[bp],
              });
            }
          : t[p],
    });
    await expect(
      handleUploadTaxProof(wrapped, EMP, proof, "2026-12-01"),
    ).rejects.toThrow("Could not load");
    expect(writes.length).toBe(0);
  });

  it("a failed company profile read stops the upload, not silently using the default cutoff", async () => {
    const db = failing(memoryClient(), "company_profile");
    await expect(
      handleUploadTaxProof(db, EMP, proof, "2026-12-01"),
    ).rejects.toThrow("Could not load");
  });

  it("a failed company profile read stops the run's tax inputs", async () => {
    const db = failing(memoryClient(), "company_profile");
    await expect(
      loadRunTaxInputs(db, { id: "run-1", period_end: "2026-04-30" }, [
        { id: EMP, name: "Asha" },
      ]),
    ).rejects.toThrow("Could not load");
  });

  it("a failed declaration read stops the Form 16 instead of printing the wrong regime", async () => {
    const client = memoryClient({
      payroll_runs: [{ id: "run-1" }],
      payslips: [
        {
          id: "slip-1",
          employee_id: EMP,
          payroll_run_id: "run-1",
          period_end: "2026-04-30",
          gross_pay: 100000,
          basic_wage: 50000,
          hra: 20000,
          deduction_pf: 0,
          deduction_esi: 0,
          deduction_pt: 0,
          deduction_tds: 0,
        },
      ],
    });
    await expect(
      renderForm16(
        failing(client, "employee_tax_declarations"),
        EMP,
        "2026-27",
      ),
    ).rejects.toThrow("Could not load");
  });
});
