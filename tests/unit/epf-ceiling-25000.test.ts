/**
 * W2-7: EPF and EPS wage ceiling ₹25,000 from 17 September 2026 (S.O. 5109(E)).
 */
import { describe, expect, it } from "bun:test";
import {
  EPF_CEILING_2026_EFFECTIVE,
  epfWageCeilingFor,
  followsStatutoryCeiling,
  pfCoverageMandatory,
  resolvePfWageCeiling,
} from "@/lib/epf-ceiling";
import {
  DEFAULT_RULE,
  buildSnapshot,
  computePayslip,
  ruleFor,
  type RuleParams,
} from "@/lib/payroll";
import { generatePayrollRunSummary } from "@/lib/payroll-reports";
import {
  buildEcrWorkingPaper,
  type StatutoryEmployee,
} from "@/lib/payroll-reports.functions";

const AUG = { periodStart: "2026-08-01", periodEnd: "2026-08-31" };
const SEP = { periodStart: "2026-09-01", periodEnd: "2026-09-30" };
const OCT = { periodStart: "2026-10-01", periodEnd: "2026-10-31" };

/** A rule as a run created today sees it: from a fresh snapshot, so the ceiling follows the date. */
function liveRule(overrides: Partial<RuleParams> = {}): RuleParams {
  const snap = buildSnapshot([
    {
      id: "org",
      team_id: null,
      ...overrides,
    } as Parameters<typeof buildSnapshot>[0][number],
  ]);
  return ruleFor(snap, null);
}

/** Basic is 50% of base, so base 80,000 gives a basic wage of 40,000 (above both ceilings). */
function slip(
  rule: RuleParams,
  extra: Record<string, unknown> = {},
  baseSalary = 80000,
) {
  return computePayslip({
    approvedCodes: Array(30).fill("P"),
    scopedDays: 30,
    baseSalary,
    rule,
    fullPeriod: true,
    isPfEligible: true,
    pfCapped: true,
    isEsiEligible: false,
    ...extra,
  });
}

describe("statutory EPF wage ceiling by date", () => {
  it("is ₹15,000 before 17 September 2026", () => {
    expect(epfWageCeilingFor(AUG.periodStart, AUG.periodEnd)).toBe(15000);
    expect(epfWageCeilingFor("2026-09-16")).toBe(15000);
    expect(epfWageCeilingFor("2026-09-01", "2026-09-16")).toBe(15000);
  });

  it("is ₹25,000 from 17 September 2026", () => {
    expect(EPF_CEILING_2026_EFFECTIVE).toBe("2026-09-17");
    expect(epfWageCeilingFor("2026-09-17")).toBe(25000);
    expect(epfWageCeilingFor(OCT.periodStart, OCT.periodEnd)).toBe(25000);
    expect(epfWageCeilingFor("2027-04-01", "2027-04-30")).toBe(25000);
  });

  it("weights September 2026 by calendar days: 16 days old, 14 days new", () => {
    // 15,000 x 16/30 + 25,000 x 14/30 = 8,000 + 11,666.67
    expect(epfWageCeilingFor(SEP.periodStart, SEP.periodEnd)).toBe(19666.67);
    // A cutoff period 26 Aug - 25 Sep: 22 days old, 9 days new, of 31.
    expect(epfWageCeilingFor("2026-08-26", "2026-09-25")).toBe(
      Math.round(((15000 * 22 + 25000 * 9) / 31) * 100) / 100,
    );
  });

  it("treats 15,000, 25,000 and not set as 'follow the law'", () => {
    expect(followsStatutoryCeiling(15000)).toBe(true);
    expect(followsStatutoryCeiling(25000)).toBe(true);
    expect(followsStatutoryCeiling(null)).toBe(true);
    expect(followsStatutoryCeiling(0)).toBe(false);
    expect(followsStatutoryCeiling(30000)).toBe(false);
  });

  it("makes PF compulsory up to the ceiling for the period", () => {
    expect(
      pfCoverageMandatory({
        monthlyPfWage: 20000,
        periodStart: AUG.periodStart,
        periodEnd: AUG.periodEnd,
      }),
    ).toBe(false);
    expect(
      pfCoverageMandatory({
        monthlyPfWage: 20000,
        periodStart: OCT.periodStart,
        periodEnd: OCT.periodEnd,
      }),
    ).toBe(true);
    expect(
      pfCoverageMandatory({
        monthlyPfWage: 25001,
        periodStart: OCT.periodStart,
        periodEnd: OCT.periodEnd,
      }),
    ).toBe(false);
  });
});

describe("payslip PF", () => {
  it("before the date: 12% of ₹15,000", () => {
    expect(slip(liveRule(), AUG).deduction_pf).toBe(1800);
  });

  it("after the date: 12% of ₹25,000", () => {
    expect(slip(liveRule(), OCT).deduction_pf).toBe(3000);
  });

  it("September 2026: 12% of the day-weighted ceiling", () => {
    expect(slip(liveRule(), SEP).deduction_pf).toBe(2360); // 12% of 19,666.67
  });

  it("takes the period from salary sub-periods or the wage month when no dates are passed", () => {
    expect(
      slip(liveRule(), {
        salarySubPeriods: [
          {
            startDate: OCT.periodStart,
            endDate: OCT.periodEnd,
            baseSalary: 80000,
          },
        ],
      }).deduction_pf,
    ).toBe(3000);
    expect(
      slip(liveRule(), { periodYear: 2026, periodMonth: 10 }).deduction_pf,
    ).toBe(3000);
    expect(
      slip(liveRule(), { periodYear: 2026, periodMonth: 8 }).deduction_pf,
    ).toBe(1800);
  });

  it("is unchanged below the ceiling", () => {
    // base 40,000 -> basic 20,000: 1,800 before the date (capped), 2,400 after (full basic).
    expect(slip(liveRule(), AUG, 40000).deduction_pf).toBe(1800);
    expect(slip(liveRule(), OCT, 40000).deduction_pf).toBe(2400);
  });

  it("honours a ceiling HR set deliberately, and 0 as PF on full basic", () => {
    expect(slip(liveRule({ pf_wage_ceiling: 30000 }), OCT).deduction_pf).toBe(
      3600,
    );
    expect(slip(liveRule({ pf_wage_ceiling: 0 }), OCT).deduction_pf).toBe(4800);
  });

  it("an employee on uncapped PF pays on full basic", () => {
    expect(slip(liveRule(), { ...OCT, pfCapped: false }).deduction_pf).toBe(
      4800,
    );
  });

  it("runs created before this change keep their frozen ₹15,000 ceiling", () => {
    // An old snapshot has no pfCeilingByDate, so ruleFor leaves the flag off.
    const oldSnapshot = { org: { ...DEFAULT_RULE }, teams: {} };
    const frozen = ruleFor(oldSnapshot, null);
    expect(frozen.pf_ceiling_by_date).toBeUndefined();
    expect(slip(frozen, OCT).deduction_pf).toBe(1800);
    expect(slip(DEFAULT_RULE, OCT).deduction_pf).toBe(1800);
  });

  it("new snapshots carry the date marker for team rules too", () => {
    const snap = buildSnapshot([
      { id: "org", team_id: null } as Parameters<
        typeof buildSnapshot
      >[0][number],
      { id: "t", team_id: "team-1", basic_percentage: 50 } as Parameters<
        typeof buildSnapshot
      >[0][number],
    ]);
    expect(snap.pfCeilingByDate).toBe(true);
    expect(ruleFor(snap, "team-1").pf_ceiling_by_date).toBe(true);
  });
});

describe("ECR working paper EPS and EDLI cap", () => {
  const employees = new Map<string, StatutoryEmployee>([
    [
      "e1",
      {
        id: "e1",
        name: "Asha",
        uan: "100000000001",
        is_pf_eligible: true,
        pf_capped: true,
      },
    ],
    [
      "e2",
      {
        id: "e2",
        name: "Meena",
        uan: "100000000002",
        is_pf_eligible: true,
        pf_capped: false,
      },
    ],
  ]);
  const rows = (pfAsha: number, pfMeena: number) => [
    {
      id: "a",
      employee_id: "e1",
      gross_pay: 80000,
      basic_wage: 40000,
      deduction_pf: pfAsha,
      loss_of_pay_days: 0,
    },
    {
      id: "b",
      employee_id: "e2",
      gross_pay: 80000,
      basic_wage: 40000,
      deduction_pf: pfMeena,
      loss_of_pay_days: 0,
    },
  ];

  it("caps EPS and EDLI at ₹25,000 after the date, even on uncapped PF", () => {
    const { records } = buildEcrWorkingPaper({
      payslips: rows(3000, 4800),
      employees,
      pfWageCeilingFor: () => 15000,
      daysInMonth: 31,
      ...OCT,
      pfCeilingByDate: true,
    });
    const [asha, meena] = records;
    expect(asha!.epfWages).toBe(25000);
    expect(asha!.epsWages).toBe(25000);
    expect(asha!.edliWages).toBe(25000);
    expect(asha!.epsShare).toBe(2083); // 8.33% of 25,000 = 2,082.50
    expect(asha!.erShare).toBe(3000 - 2083);
    expect(meena!.epfWages).toBe(40000);
    expect(meena!.epsWages).toBe(25000);
  });

  it("caps EPS at ₹15,000 before the date and at the day-weighted ceiling in September 2026", () => {
    const aug = buildEcrWorkingPaper({
      payslips: rows(1800, 4800),
      employees,
      pfWageCeilingFor: () => 15000,
      daysInMonth: 31,
      ...AUG,
      pfCeilingByDate: true,
    }).records;
    expect(aug[0]!.epsWages).toBe(15000);
    expect(aug[1]!.epsWages).toBe(15000);
    const sep = buildEcrWorkingPaper({
      payslips: rows(2360, 4800),
      employees,
      pfWageCeilingFor: () => 15000,
      daysInMonth: 30,
      ...SEP,
      pfCeilingByDate: true,
    }).records;
    expect(sep[0]!.epfWages).toBe(19667);
    expect(sep[0]!.epsWages).toBe(19667);
  });

  it("caps EPS by law when the configured ceiling is 0 (PF on full basic)", () => {
    const { records } = buildEcrWorkingPaper({
      payslips: rows(4800, 4800),
      employees,
      pfWageCeilingFor: () => 0,
      daysInMonth: 31,
      ...OCT,
      pfCeilingByDate: true,
    });
    expect(records[0]!.epfWages).toBe(40000);
    expect(records[0]!.epsWages).toBe(25000);
    expect(records[0]!.edliWages).toBe(25000);
    // Same on a run from before the change: the payslip is frozen, the EPS cap is the law.
    const frozen = buildEcrWorkingPaper({
      payslips: rows(4800, 4800),
      employees,
      pfWageCeilingFor: () => 0,
      daysInMonth: 31,
      ...AUG,
    }).records;
    expect(frozen[0]!.epfWages).toBe(40000);
    expect(frozen[0]!.epsWages).toBe(15000);
  });

  it("a company ceiling above the law is honoured for EPF, not for EPS", () => {
    const { records } = buildEcrWorkingPaper({
      payslips: rows(3600, 4800),
      employees,
      pfWageCeilingFor: () => 30000,
      daysInMonth: 31,
      ...OCT,
      pfCeilingByDate: true,
    });
    expect(records[0]!.epfWages).toBe(30000);
    expect(records[0]!.epsWages).toBe(25000);
  });

  it("a run finalised at ₹15,000 after the date keeps ₹15,000 (no date marker)", () => {
    const { records } = buildEcrWorkingPaper({
      payslips: rows(1800, 4800),
      employees,
      pfWageCeilingFor: () => 15000,
      daysInMonth: 31,
      ...OCT,
    });
    expect(records[0]!.epfWages).toBe(15000);
    expect(records[0]!.epsWages).toBe(15000);
    expect(records[0]!.eeShare).toBe(1800);
  });

  it("resolves the ceilings in one place", () => {
    expect(
      resolvePfWageCeiling({ configured: 15000, byDate: true, ...OCT }),
    ).toEqual({ epf: 25000, eps: 25000 });
    expect(
      resolvePfWageCeiling({ configured: 0, byDate: true, ...OCT }),
    ).toEqual({ epf: Infinity, eps: 25000 });
    expect(
      resolvePfWageCeiling({ configured: 15000, byDate: false, ...OCT }),
    ).toEqual({ epf: 15000, eps: 15000 });
    expect(resolvePfWageCeiling({ configured: 15000, byDate: true })).toEqual({
      epf: 15000,
      eps: 15000,
    });
  });
});

describe("cost to company", () => {
  it("employer PF follows the stored deduction, so it moves to 12% of ₹25,000 after the date", () => {
    const oct = slip(liveRule(), OCT);
    const report = generatePayrollRunSummary({
      payrollRunId: "r",
      periodStart: OCT.periodStart,
      periodEnd: OCT.periodEnd,
      status: "draft",
      payslips: [
        {
          gross_pay: oct.gross_pay,
          basic_wage: oct.basic_wage,
          hra: oct.hra,
          net_pay: oct.net_pay,
          deduction_pf: oct.deduction_pf,
          deduction_esi: 0,
          deduction_pt: 0,
          deduction_tds: 0,
          deduction_other: 0,
        },
      ],
    });
    expect(report.totalEmployerPf).toBe(3000);

    const aug = slip(liveRule(), AUG);
    const augReport = generatePayrollRunSummary({
      payrollRunId: "r",
      periodStart: AUG.periodStart,
      periodEnd: AUG.periodEnd,
      status: "draft",
      payslips: [
        {
          gross_pay: aug.gross_pay,
          basic_wage: aug.basic_wage,
          hra: aug.hra,
          net_pay: aug.net_pay,
          deduction_pf: aug.deduction_pf,
          deduction_esi: 0,
          deduction_pt: 0,
          deduction_tds: 0,
          deduction_other: 0,
        },
      ],
    });
    expect(augReport.totalEmployerPf).toBe(1800);
  });
});
