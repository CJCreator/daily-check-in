import { describe, expect, it } from "bun:test";

import { buildForm16 } from "@/lib/form16";
import { computePayslip, DEFAULT_RULE } from "@/lib/payroll";
import { computeInputFingerprint } from "@/lib/payroll-run";
import { calculateAnnualIncomeTax } from "@/lib/tax";
import {
  DEFAULT_DECLARATION,
  assessmentYearOf,
  financialYearBounds,
  financialYearOf,
  fiscalMonthIndex,
  isFinancialYear,
  normalizeDeclaration,
  resolveTds,
  sumYtd,
  taxInputFingerprint,
  type DeclarationFields,
  type YtdTotals,
} from "@/lib/tax-declarations";

const FULL_MONTH = Array(30).fill("P");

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

function payslipFor(params: {
  baseSalary: number;
  flat?: number;
  declaration: DeclarationFields | null;
  ytd: YtdTotals;
  periodEnd: string;
  manualTds?: number;
}) {
  const resolved = resolveTds({
    flatMonthlyTds: params.flat ?? 0,
    declaration: params.declaration,
    ytd: params.ytd,
    periodEnd: params.periodEnd,
  });
  return {
    resolved,
    payslip: computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      fullPeriod: true,
      baseSalary: params.baseSalary,
      rule: DEFAULT_RULE,
      monthlyTds: resolved.monthlyTds,
      ...(resolved.taxProfile ? { taxProfile: resolved.taxProfile } : {}),
      ...(params.manualTds !== undefined
        ? { manualDeductions: { tds: params.manualTds } }
        : {}),
    }),
  };
}

const NEW: DeclarationFields = { ...DEFAULT_DECLARATION, regime: "new" };
const OLD_WITH_DEDUCTIONS: DeclarationFields = {
  ...DEFAULT_DECLARATION,
  regime: "old",
  section_80c: 150000,
  section_80d: 25000,
  section_80ccd_1b: 50000,
};
const noYtd = (): YtdTotals => sumYtd([]);

/** Runs twelve months, feeding each month's payslip into the next month's year-to-date. */
function simulateYear(
  baseSalary: number,
  declarationFor: (monthIndex: number) => DeclarationFields | null,
  firstMonth = 0,
) {
  const slips: {
    gross_pay: number;
    basic_wage: number;
    hra: number;
    deduction_pf: number;
    deduction_esi: number;
    deduction_pt: number;
    deduction_tds: number;
  }[] = [];
  const tds: number[] = [];
  for (let m = firstMonth; m < 12; m++) {
    const { payslip } = payslipFor({
      baseSalary,
      declaration: declarationFor(m),
      ytd: sumYtd(slips),
      periodEnd: MONTH_ENDS[m]!,
    });
    slips.push({
      gross_pay: payslip.gross_pay,
      basic_wage: payslip.basic_wage,
      hra: payslip.hra,
      deduction_pf: payslip.deduction_pf,
      deduction_esi: payslip.deduction_esi,
      deduction_pt: payslip.deduction_pt,
      deduction_tds: payslip.deduction_tds,
    });
    tds.push(payslip.deduction_tds);
  }
  return { slips, tds, totalTds: tds.reduce((a, b) => a + b, 0) };
}

describe("financial year helpers", () => {
  it("names the financial year from the date", () => {
    expect(financialYearOf("2026-04-01")).toBe("2026-27");
    expect(financialYearOf("2027-03-31")).toBe("2026-27");
    expect(financialYearOf("2026-03-31")).toBe("2025-26");
    expect(financialYearOf("2099-12-01")).toBe("2099-00");
  });

  it("knows its bounds, assessment year and month position", () => {
    expect(financialYearBounds("2026-27")).toEqual({
      start: "2026-04-01",
      end: "2027-03-31",
    });
    expect(assessmentYearOf("2026-27")).toBe("2027-28");
    expect(fiscalMonthIndex("2026-04-15")).toBe(0);
    expect(fiscalMonthIndex("2026-12-31")).toBe(8);
    expect(fiscalMonthIndex("2027-03-01")).toBe(11);
  });

  it("rejects a year whose second half does not follow the first", () => {
    expect(isFinancialYear("2026-27")).toBe(true);
    expect(isFinancialYear("2026-28")).toBe(false);
    expect(isFinancialYear("2026")).toBe(false);
    expect(() => financialYearBounds("2026-28")).toThrow();
  });
});

describe("normalizeDeclaration", () => {
  it("accepts a valid old-regime declaration and rounds amounts", () => {
    const d = normalizeDeclaration({
      regime: "old",
      section_80c: "150000",
      section_80d: 25000.456,
      landlord_pan: " abcde1234f ",
      annual_rent_paid: 120000,
      metro_city: true,
    });
    expect(d.regime).toBe("old");
    expect(d.section_80c).toBe(150000);
    expect(d.section_80d).toBe(25000.46);
    expect(d.landlord_pan).toBe("ABCDE1234F");
    expect(d.metro_city).toBe(true);
  });

  it("refuses amounts above the legal limit, negatives and a bad regime", () => {
    expect(() =>
      normalizeDeclaration({ regime: "old", section_80c: 150001 }),
    ).toThrow(/Section 80C/);
    expect(() =>
      normalizeDeclaration({ regime: "old", section_80e: -1 }),
    ).toThrow(/zero or more/);
    expect(() => normalizeDeclaration({ regime: "other" })).toThrow(/regime/);
  });

  it("needs the landlord PAN when rent is over 1,00,000 and checks its format", () => {
    expect(() =>
      normalizeDeclaration({ regime: "old", annual_rent_paid: 100001 }),
    ).toThrow(/landlord PAN/);
    expect(() =>
      normalizeDeclaration({
        regime: "old",
        annual_rent_paid: 50000,
        landlord_pan: "12345",
      }),
    ).toThrow(/ABCDE1234F/);
    expect(
      normalizeDeclaration({ regime: "old", annual_rent_paid: 100000 })
        .landlord_pan,
    ).toBeNull();
  });
});

describe("TDS source and precedence", () => {
  it("uses a flat monthly TDS from HR as an override and ignores the declaration", () => {
    const r = resolveTds({
      flatMonthlyTds: 3000,
      declaration: OLD_WITH_DEDUCTIONS,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    expect(r.source).toBe("hr_override");
    expect(r.monthlyTds).toBe(3000);
    expect(r.taxProfile).toBeUndefined();
  });

  it("treats a zero flat TDS as not set, so the declaration decides", () => {
    const r = resolveTds({
      flatMonthlyTds: 0,
      declaration: OLD_WITH_DEDUCTIONS,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    expect(r.source).toBe("declaration");
    expect(r.taxProfile?.regime).toBe("old");
    expect(r.monthlyTds).toBe(0);
  });

  it("assumes the new regime when nothing is declared and says so in the source", () => {
    const r = resolveTds({
      flatMonthlyTds: 0,
      declaration: null,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    expect(r.source).toBe("default_new_regime");
    expect(r.taxProfile?.regime).toBe("new");
  });

  it("ranks a per-payslip TDS edit above the flat override and the declaration", () => {
    const flat = payslipFor({
      baseSalary: 125000,
      flat: 3000,
      declaration: NEW,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    expect(flat.payslip.deduction_tds).toBe(3000);

    const edited = payslipFor({
      baseSalary: 125000,
      flat: 3000,
      declaration: NEW,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
      manualTds: 777,
    });
    expect(edited.payslip.deduction_tds).toBe(777);
  });
});

describe("TDS from declarations", () => {
  it("differs from a flat-TDS run for the same employee", () => {
    const declared = payslipFor({
      baseSalary: 125000,
      declaration: NEW,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    const flat = payslipFor({
      baseSalary: 125000,
      flat: 5000,
      declaration: NEW,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    expect(declared.payslip.deduction_tds).toBe(8125);
    expect(flat.payslip.deduction_tds).toBe(5000);
    expect(declared.payslip.net_pay).not.toBe(flat.payslip.net_pay);
  });

  it("gives different TDS under the old and new regimes", () => {
    const base = {
      baseSalary: 125000,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    };
    const newRegime = payslipFor({ ...base, declaration: NEW });
    const oldRegime = payslipFor({
      ...base,
      declaration: OLD_WITH_DEDUCTIONS,
    });
    expect(newRegime.payslip.deduction_tds).toBe(8125);
    expect(oldRegime.payslip.deduction_tds).not.toBe(8125);
    // Old regime on 15L with 2.25L of deductions: slabs of the old regime plus 4% cess.
    const expectedAnnual = calculateAnnualIncomeTax({
      grossSalary: 1500000,
      regime: "old",
      declarations: OLD_WITH_DEDUCTIONS,
      annualBasicWage: 750000,
      annualHra: 0,
    }).totalAnnualTax;
    expect(oldRegime.payslip.deduction_tds).toBe(
      Math.round(expectedAnnual / 12),
    );
  });

  it("charges nothing under the new regime when annual income stays within the rebate", () => {
    const r = payslipFor({
      baseSalary: 60000,
      declaration: NEW,
      ytd: noYtd(),
      periodEnd: "2026-04-30",
    });
    expect(r.payslip.deduction_tds).toBe(0);
  });

  it("takes the whole annual tax over twelve months, exactly", () => {
    const year = simulateYear(125000, () => NEW);
    expect(year.tds[0]).toBe(8125);
    expect(year.totalTds).toBe(97500);
  });

  it("projects a mid-year joiner over the months they will work", () => {
    // Joins in October: six months left, no year-to-date.
    const joiner = payslipFor({
      baseSalary: 250000,
      declaration: NEW,
      ytd: noYtd(),
      periodEnd: "2026-10-31",
    });
    // 250000 * 6 = 15L projected. New regime tax on 15L is 97500, over six months.
    expect(joiner.resolved.taxProfile?.monthsCompleted).toBe(6);
    expect(joiner.payslip.deduction_tds).toBe(Math.round(97500 / 6));

    const year = simulateYear(250000, () => NEW, 6);
    expect(year.tds.length).toBe(6);
    expect(year.totalTds).toBe(97500);
  });

  it("recomputes the remaining months when the declaration changes mid-year", () => {
    // New regime April to September, then the employee switches to the old regime with deductions.
    const year = simulateYear(125000, (m) =>
      m < 6 ? NEW : OLD_WITH_DEDUCTIONS,
    );
    const aprilTds = year.tds[0]!;
    const octoberTds = year.tds[6]!;
    expect(aprilTds).toBe(8125);
    expect(octoberTds).not.toBe(aprilTds);

    // The year closes at the annual tax of the final declaration, less what was already deducted.
    const finalAnnual = calculateAnnualIncomeTax({
      grossSalary: 1500000,
      regime: "old",
      declarations: OLD_WITH_DEDUCTIONS,
      annualBasicWage: 750000,
      annualHra: 0,
    }).totalAnnualTax;
    const deductedBefore = year.tds.slice(0, 6).reduce((a, b) => a + b, 0);
    if (deductedBefore <= finalAnnual) {
      expect(year.totalTds).toBe(finalAnnual);
    } else {
      // Over-deducted earlier: nothing more is taken.
      expect(year.tds.slice(6).every((t) => t === 0)).toBe(true);
    }
  });

  it("changes next month's TDS after a declaration edit, not the months already deducted", () => {
    const before = simulateYear(125000, () => NEW);
    const after = simulateYear(125000, (m) =>
      m < 3 ? NEW : OLD_WITH_DEDUCTIONS,
    );
    expect(after.tds.slice(0, 3)).toEqual(before.tds.slice(0, 3));
    expect(after.tds[3]).not.toBe(before.tds[3]);
  });
});

describe("year-to-date sums", () => {
  it("adds one payslip per month", () => {
    const t = sumYtd([
      {
        gross_pay: "100000.50",
        basic_wage: 50000,
        hra: 20000,
        deduction_pf: 1800,
        deduction_esi: 0,
        deduction_pt: 200,
        deduction_tds: 5000.25,
      },
      {
        gross_pay: 100000,
        basic_wage: 50000,
        hra: null,
        deduction_pf: 1800,
        deduction_esi: 0,
        deduction_pt: 200,
        deduction_tds: 5000,
      },
    ]);
    expect(t.monthsProcessed).toBe(2);
    expect(t.gross).toBe(200000.5);
    expect(t.hra).toBe(20000);
    expect(t.tds).toBe(10000.25);
  });
});

describe("run fingerprint with tax inputs", () => {
  const entries: never[] = [];
  const employees = [{ id: "e1", base_salary: 1 }];

  it("is unchanged when no tax fingerprint is given", async () => {
    const a = await computeInputFingerprint(entries, employees, []);
    const b = await computeInputFingerprint(entries, employees, [], [], [], "");
    expect(a).toBe(b);
  });

  it("changes when a declaration or year-to-date total changes", async () => {
    const fp = (updatedAt: string, ytdTds: number) =>
      taxInputFingerprint([
        {
          employeeId: "e1",
          source: "declaration",
          regime: "new",
          declarationUpdatedAt: updatedAt,
          ytdGross: 0,
          ytdTds,
          months: 0,
        },
      ]);
    const a = await computeInputFingerprint(
      entries,
      employees,
      [],
      [],
      [],
      fp("t1", 0),
    );
    const b = await computeInputFingerprint(
      entries,
      employees,
      [],
      [],
      [],
      fp("t2", 0),
    );
    const c = await computeInputFingerprint(
      entries,
      employees,
      [],
      [],
      [],
      fp("t1", 100),
    );
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("Form 16 figures", () => {
  const employer = {
    legalName: "Acme",
    pan: "ABCDE1234F",
    tan: "ABCD12345E",
    address: "1 Road",
    city: "Pune",
    state: "MH",
    pincode: "411001",
    signatoryName: "A",
    signatoryDesignation: "Director",
  };

  it("sums the published months and flags a part year as provisional", () => {
    const year = simulateYear(125000, () => NEW);
    const payslips = year.slips
      .slice(0, 11)
      .map((s, i) => ({ ...s, period_end: MONTH_ENDS[i]! }));
    const result = buildForm16({
      financialYear: "2026-27",
      employer,
      employee: { name: "Asha", pan: "VWXYZ9876A", employeeCode: "E1" },
      regime: "new",
      declared: false,
      declarations: undefined,
      payslips: payslips.reverse(),
    });
    expect(result.monthsPaid).toBe(11);
    expect(result.provisional).toBe(true);
    expect(result.months[0]!.month).toBe("2026-04");
    expect(result.document.partB.totalTaxDeductedAtSource).toBe(
      year.tds.slice(0, 11).reduce((a, b) => a + b, 0),
    );
  });

  it("closes a full year with the tax deducted equal to the tax payable", () => {
    const year = simulateYear(125000, () => NEW);
    const payslips = year.slips.map((s, i) => ({
      ...s,
      period_end: MONTH_ENDS[i]!,
    }));
    const result = buildForm16({
      financialYear: "2026-27",
      employer,
      employee: { name: "Asha", pan: "VWXYZ9876A", employeeCode: "E1" },
      regime: "new",
      declared: true,
      declarations: NEW,
      payslips,
    });
    expect(result.provisional).toBe(false);
    expect(result.document.partA.employee.assessmentYear).toBe("2027-28");
    expect(result.document.partB.netTaxPayable).toBe(97500);
    expect(result.document.partB.totalTaxDeductedAtSource).toBe(97500);
    expect(result.balanceTax).toBe(0);
  });
});
