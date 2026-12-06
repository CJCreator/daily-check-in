/**
 * Wave 2, item 6: Professional Tax by work-location state.
 * PT slabs are attached to a state, each employee's PT follows their work location's state, and
 * the PT return is produced per state. Also pins what item 4 (statutory-calc-fixes) already did
 * for PT, so this item cannot undo it.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_RULE,
  buildSnapshot,
  computePayslip,
  matchPtSlab,
  ruleFor,
  salaryRuleFromRow,
  toParams,
  type RuleParams,
} from "@/lib/payroll";
import {
  INDIAN_STATES,
  buildPtReturnByState,
  canonicalState,
  computeProfessionalTax,
  findStateRule,
  parsePtStateRules,
  slabLabelFor,
  validatePtStateRules,
  type PtReturnEmployee,
  type PtSlab,
  type PtStateRules,
} from "@/lib/professional-tax";
import { calculateAnnualIncomeTax } from "@/lib/tax";

const FULL_MONTH = Array(30).fill("P");
const root = join(import.meta.dir, "..", "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");

const KA: PtSlab[] = [
  { min_gross: 0, max_gross: 24999, amount: 0 },
  {
    min_gross: 25000,
    max_gross: null,
    amount: 200,
    month_override: { month: 2, amount: 300 },
  },
];
const MH: PtSlab[] = [
  { min_gross: 0, max_gross: 7500, amount: 0 },
  { min_gross: 7501, max_gross: 10000, amount: 175 },
  {
    min_gross: 10001,
    max_gross: null,
    amount: 200,
    month_override: { month: 2, amount: 300 },
    gender_exemption: { gender: "female", max_gross: 25000 },
  },
];
const STATE_RULES: PtStateRules = {
  Karnataka: { no_pt: false, slabs: KA },
  Maharashtra: { no_pt: false, slabs: MH },
  Delhi: { no_pt: true, slabs: [] },
};
// Company default: flat ₹200 at ₹15,000 and above (DEFAULT_RULE).
const RULE: RuleParams = { ...DEFAULT_RULE, pt_state_rules: STATE_RULES };

function slip(args: {
  base: number;
  rule?: RuleParams;
  workLocation?: { state: string | null } | null;
  periodMonth?: number;
  gender?: string;
}) {
  return computePayslip({
    approvedCodes: FULL_MONTH,
    scopedDays: 30,
    baseSalary: args.base,
    rule: args.rule ?? RULE,
    fullPeriod: true,
    ...(args.workLocation !== undefined
      ? { workLocation: args.workLocation }
      : {}),
    ...(args.periodMonth !== undefined
      ? { periodMonth: args.periodMonth }
      : {}),
    ...(args.gender !== undefined ? { gender: args.gender } : {}),
  });
}

describe("state names", () => {
  it("reads free-text location states as standard names", () => {
    expect(canonicalState(" karnataka ")).toBe("Karnataka");
    expect(canonicalState("KA")).toBe("Karnataka");
    expect(canonicalState("New Delhi")).toBe("Delhi");
    expect(canonicalState("Orissa")).toBe("Odisha");
    expect(canonicalState("Jammu & Kashmir")).toBe("Jammu and Kashmir");
    expect(canonicalState("")).toBeNull();
    expect(canonicalState("   ")).toBeNull();
    expect(canonicalState(null)).toBeNull();
    expect(canonicalState("Atlantis")).toBe("Atlantis");
  });

  it("covers all 28 states and 8 union territories", () => {
    expect(INDIAN_STATES).toHaveLength(36);
    expect(new Set(INDIAN_STATES.map((s) => s.code)).size).toBe(36);
  });

  it("finds a state's rule whatever the spelling", () => {
    expect(findStateRule(STATE_RULES, "MH")?.slabs).toBe(MH);
    expect(
      findStateRule({ karnataka: { slabs: KA } }, "Karnataka")?.slabs,
    ).toBe(KA);
    expect(findStateRule(STATE_RULES, "Kerala")).toBeUndefined();
  });
});

describe("each employee's PT follows the state of their work location", () => {
  it("uses the work state's slabs", () => {
    // ₹20,000: Karnataka charges nothing below ₹25,000; Maharashtra charges ₹200.
    expect(
      slip({ base: 20000, workLocation: { state: "Karnataka" } }).deduction_pt,
    ).toBe(0);
    expect(
      slip({ base: 20000, workLocation: { state: "Maharashtra" } })
        .deduction_pt,
    ).toBe(200);
    expect(
      slip({ base: 9000, workLocation: { state: "MH" } }).deduction_pt,
    ).toBe(175);
    const ka = slip({ base: 30000, workLocation: { state: "karnataka" } });
    expect(ka.deduction_pt).toBe(200);
    expect(ka.pt_basis).toBe("state_slabs");
    expect(ka.pt_state).toBe("Karnataka");
    expect(ka.pt_needs_fixing_reason).toBeNull();
  });

  it("gives 0 in a state with no PT, and that is not an error", () => {
    const delhi = slip({ base: 90000, workLocation: { state: "New Delhi" } });
    expect(delhi.deduction_pt).toBe(0);
    expect(delhi.pt_basis).toBe("state_no_pt");
    expect(delhi.pt_needs_fixing_reason).toBeNull();
  });

  it("uses the company default and flags it when there is no work location", () => {
    const s = slip({ base: 20000, workLocation: null });
    expect(s.deduction_pt).toBe(200); // never a silent 0
    expect(s.pt_basis).toBe("default_no_location");
    expect(s.pt_needs_fixing_reason).toContain("No work location");
  });

  it("uses the company default and flags it when the location has no state", () => {
    const s = slip({ base: 20000, workLocation: { state: "  " } });
    expect(s.deduction_pt).toBe(200);
    expect(s.pt_basis).toBe("default_no_state");
    expect(s.pt_needs_fixing_reason).toContain("no state");
  });

  it("uses the company default and flags it when the state is not set up", () => {
    const s = slip({ base: 20000, workLocation: { state: "Kerala" } });
    expect(s.deduction_pt).toBe(200);
    expect(s.pt_basis).toBe("default_state_not_set_up");
    expect(s.pt_needs_fixing_reason).toContain("Kerala");
    // A state entry with no slabs and not marked "no PT" is not set up either.
    const empty = slip({
      base: 20000,
      rule: {
        ...DEFAULT_RULE,
        pt_state_rules: { Kerala: { no_pt: false, slabs: [] } },
      },
      workLocation: { state: "Kerala" },
    });
    expect(empty.deduction_pt).toBe(200);
    expect(empty.pt_basis).toBe("default_state_not_set_up");
  });

  it("the company default still uses the org's own slabs when it has them", () => {
    const rule: RuleParams = {
      ...DEFAULT_RULE,
      pt_slabs: [{ min_gross: 10000, max_gross: null, amount: 150 }],
      pt_state_rules: STATE_RULES,
    };
    expect(slip({ base: 20000, rule, workLocation: null }).deduction_pt).toBe(
      150,
    );
  });

  it("keeps today's behaviour for callers that do not pass a work location", () => {
    const s = slip({ base: 20000 });
    expect(s.deduction_pt).toBe(200);
    expect(s.pt_basis).toBeUndefined();
    expect("pt_state" in s).toBe(false);
  });

  it("keeps today's behaviour before migration 0125 (no state rules at all)", () => {
    const pre = slip({
      base: 20000,
      rule: DEFAULT_RULE,
      workLocation: { state: "Karnataka" },
    });
    expect(pre.deduction_pt).toBe(200);
    expect(pre.pt_basis).toBe("default_state_not_set_up");
    const preRow = salaryRuleFromRow({
      id: "r1",
      team_id: null,
      pt_amount: 200,
    });
    // Rules without state slabs keep exactly their old shape (no new key).
    expect("pt_state_rules" in preRow).toBe(false);
    expect("pt_state_rules" in buildSnapshot([preRow]).org).toBe(false);
    expect(toParams(DEFAULT_RULE)).toEqual(DEFAULT_RULE);
  });

  it("applies the state's February rate and gender exemption", () => {
    expect(
      slip({
        base: 30000,
        workLocation: { state: "Karnataka" },
        periodMonth: 2,
      }).deduction_pt,
    ).toBe(300);
    expect(
      slip({
        base: 30000,
        workLocation: { state: "Karnataka" },
        periodMonth: 3,
      }).deduction_pt,
    ).toBe(200);
    expect(
      slip({
        base: 20000,
        workLocation: { state: "Maharashtra" },
        gender: "Female",
      }).deduction_pt,
    ).toBe(0);
    expect(
      slip({
        base: 30000,
        workLocation: { state: "Maharashtra" },
        gender: "female",
      }).deduction_pt,
    ).toBe(200);
  });

  it("an HR override of PT still wins", () => {
    const s = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 30000,
      rule: RULE,
      fullPeriod: true,
      workLocation: { state: "Karnataka" },
      manualDeductions: { pt: 150 },
    });
    expect(s.deduction_pt).toBe(150);
  });
});

describe("state slabs live in salary rules and reach the run snapshot", () => {
  it("copies pt_state_rules from the org row into the snapshot, and teams inherit it", () => {
    const org = salaryRuleFromRow({
      id: "org",
      team_id: null,
      pt_state_rules: {
        Delhi: { no_pt: true, slabs: [] },
        Karnataka: { slabs: KA },
      },
    });
    const team = salaryRuleFromRow({
      id: "t",
      team_id: "team-1",
      pt_state_rules: null,
    });
    const snap = buildSnapshot([org, team]);
    expect(findStateRule(snap.org.pt_state_rules, "Delhi")?.no_pt).toBe(true);
    const teamRule = ruleFor(snap, "team-1");
    expect(findStateRule(teamRule.pt_state_rules, "Karnataka")?.slabs).toEqual(
      KA,
    );
    // A run snapshot stored as JSON reads back the same way.
    const stored = JSON.parse(JSON.stringify(snap));
    expect(toParams(stored.org).pt_state_rules?.["Karnataka"]?.slabs).toEqual(
      KA,
    );
  });

  it("ignores malformed values", () => {
    expect(parsePtStateRules(null)).toBeNull();
    expect(parsePtStateRules([])).toBeNull();
    expect(parsePtStateRules("x")).toBeNull();
    expect(parsePtStateRules({ Goa: "bad" })).toEqual({});
  });
});

describe("saving PT by state", () => {
  it("accepts slabs, no-PT states and standardises names", () => {
    const out = validatePtStateRules({
      ka: {
        slabs: [
          {
            min_gross: 25000,
            max_gross: "",
            amount: 200,
            month_override: { month: 2, amount: 300 },
          },
        ],
      },
      "New Delhi": { no_pt: true },
    });
    expect(Object.keys(out).sort()).toEqual(["Delhi", "Karnataka"]);
    expect(out["Karnataka"]?.slabs?.[0]).toEqual({
      min_gross: 25000,
      max_gross: null,
      amount: 200,
      month_override: { month: 2, amount: 300 },
    });
    expect(out["Delhi"]).toEqual({ no_pt: true, slabs: [] });
  });

  it("refuses bad input with plain-English messages", () => {
    expect(() => validatePtStateRules({ Atlantis: { no_pt: true } })).toThrow(
      "not an Indian state",
    );
    expect(() => validatePtStateRules({ Goa: { slabs: [] } })).toThrow(
      "Add at least one PT slab for Goa",
    );
    expect(() =>
      validatePtStateRules({
        Goa: { slabs: [{ min_gross: 0, max_gross: null, amount: 3000 }] },
      }),
    ).toThrow("between ₹0 and ₹2,500");
    expect(() =>
      validatePtStateRules({ KA: { no_pt: true }, Karnataka: { no_pt: true } }),
    ).toThrow("listed twice");
    expect(() =>
      validatePtStateRules({
        Goa: {
          slabs: [
            {
              min_gross: 0,
              max_gross: null,
              amount: 200,
              month_override: { month: 13, amount: 1 },
            },
          ],
        },
      }),
    ).toThrow("1 to 12");
  });
});

describe("PT return is produced per state", () => {
  const employees = new Map<string, PtReturnEmployee>([
    ["e1", { name: "Asha", location: { state: "Karnataka" } }],
    ["e2", { name: "Bala", location: { state: "KA" } }],
    ["e3", { name: "Chitra", location: { state: "Maharashtra" } }],
    ["e4", { name: "Dev", location: { state: "Delhi" } }],
    ["e5", { name: "Esha", location: null }],
    ["e6", { name: "Farid", location: { state: "" } }],
    ["e7", { name: "Gita", location: { state: "Kerala" } }],
    ["e8", { name: "Hari", location: { state: "Karnataka" } }],
  ]);
  const payslips = [
    { employee_id: "e1", gross_pay: 30000, deduction_pt: 300 },
    { employee_id: "e2", gross_pay: 40000, deduction_pt: 300 },
    { employee_id: "e8", gross_pay: 20000, deduction_pt: 0 },
    { employee_id: "e3", gross_pay: 9000, deduction_pt: 175 },
    { employee_id: "e4", gross_pay: 90000, deduction_pt: 0 },
    { employee_id: "e5", gross_pay: 20000, deduction_pt: 200 },
    { employee_id: "e6", gross_pay: 20000, deduction_pt: 200 },
    { employee_id: "e7", gross_pay: 20000, deduction_pt: 200 },
  ];
  const result = buildPtReturnByState({
    monthStr: "2026-02",
    payslips,
    employees,
    ptStateRules: STATE_RULES,
  });

  it("makes one file per state that charges PT", () => {
    expect(result.files.map((f) => f.state)).toEqual([
      "Karnataka",
      "Maharashtra",
    ]);
    const ka = result.files[0]!;
    expect(ka.filename).toBe("pt_return_karnataka_2026-02.csv");
    expect(ka.employeeCount).toBe(3);
    expect(ka.totalPt).toBe(600);
    expect(ka.content).toContain(
      "Karnataka,2026-02,Below PT threshold or exempt,1,0.00,0.00",
    );
    expect(ka.content).toContain("(special month rate)");
    expect(ka.content.split("\r\n").at(-1)).toBe("TOTAL,,,3,,600.00");
    const mh = result.files[1]!;
    expect(mh.content).toContain("Gross ₹7,501 to ₹10,000");
    expect(mh.totalPt).toBe(175);
  });

  it("has no hard-coded Karnataka labels", () => {
    for (const f of result.files) {
      if (f.state !== "Karnataka") expect(f.content).not.toContain("Karnataka");
      expect(f.content).not.toContain("Form 5");
      expect(f.content).not.toContain("15,000");
    }
    const exportFn = read("src", "lib", "payroll-reports.functions.ts");
    const hook = read(
      "src",
      "features",
      "payroll",
      "hooks",
      "usePayrollExports.ts",
    );
    expect(exportFn.toLowerCase()).not.toContain("karnataka");
    expect(hook.toLowerCase()).not.toContain("karnataka");
  });

  it("lists people whose state is missing or not set up, and makes no return for no-PT states", () => {
    expect(result.noPtStates).toEqual(["Delhi"]);
    expect(result.needsFixing.map((r) => r.name)).toEqual([
      "Esha",
      "Farid",
      "Gita",
    ]);
    expect(result.needsFixing.map((r) => r.ptCharged)).toEqual([200, 200, 200]);
    expect(result.needsFixingFile?.filename).toBe(
      "pt_needs_work_state_2026-02.csv",
    );
    expect(result.needsFixingFile?.content).toContain(
      "Gita,2026-02,20000.00,200.00,No PT slabs set up for Kerala. Company default PT was used.",
    );
    expect(result.needsFixingFile?.content).toContain("No work location set");
  });

  it("has no needs-fixing file when everyone is set up", () => {
    const clean = buildPtReturnByState({
      monthStr: "2026-03",
      payslips: [{ employee_id: "e1", gross_pay: 30000, deduction_pt: 200 }],
      employees,
      ptStateRules: STATE_RULES,
    });
    expect(clean.needsFixingFile).toBeNull();
    expect(clean.files).toHaveLength(1);
  });

  it("treats everyone as needing a state before migration 0125", () => {
    const pre = buildPtReturnByState({
      monthStr: "2026-03",
      payslips: [{ employee_id: "e1", gross_pay: 30000, deduction_pt: 200 }],
      employees,
      ptStateRules: null,
    });
    expect(pre.files).toHaveLength(0);
    expect(pre.needsFixing).toHaveLength(1);
  });

  it("labels slabs from the state's own table", () => {
    expect(slabLabelFor(KA, 200)).toBe("Gross ₹25,000 and above");
    expect(slabLabelFor(KA, 300)).toBe(
      "Gross ₹25,000 and above (special month rate)",
    );
    expect(slabLabelFor(KA, 0)).toBe("Below PT threshold or exempt");
    expect(slabLabelFor(null, 250)).toBe("PT charged ₹250");
  });

  it("guards CSV cells against formulas", () => {
    const evil = buildPtReturnByState({
      monthStr: "2026-03",
      payslips: [
        {
          employee_id: "x",
          employee_name: "=HYPERLINK(1)",
          gross_pay: 1,
          deduction_pt: 0,
        },
      ],
      employees: new Map(),
      ptStateRules: STATE_RULES,
    });
    expect(evil.needsFixingFile?.content).toContain("'=HYPERLINK(1)");
  });
});

describe("migration 0125", () => {
  const sql = read("drizzle", "migrations", "0125_pt_by_state.sql");
  it("adds the column safely and keeps it org-wide", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS pt_state_rules jsonb");
    expect(sql).toContain("team_id IS NULL OR pt_state_rules IS NULL");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).not.toMatch(/CREATE TABLE/i);
  });
});

describe("item 4 (statutory-calc-fixes) still holds", () => {
  it("PT reduces taxable income under the old regime only (section 16(iii))", () => {
    const base = {
      grossSalary: 1500000,
      annualBasicWage: 750000,
      annualHra: 0,
    };
    const oldNo = calculateAnnualIncomeTax({ ...base, regime: "old" });
    const oldPt = calculateAnnualIncomeTax({
      ...base,
      regime: "old",
      professionalTax: 2400,
    });
    expect(oldNo.netTaxableIncome - oldPt.netTaxableIncome).toBe(2400);
    const newNo = calculateAnnualIncomeTax({ ...base, regime: "new" });
    const newPt = calculateAnnualIncomeTax({
      ...base,
      regime: "new",
      professionalTax: 2400,
    });
    expect(newPt.netTaxableIncome).toBe(newNo.netTaxableIncome);
  });

  it("the state's PT feeds the old-regime TDS projection", () => {
    const common = {
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 125000,
      rule: RULE,
      fullPeriod: true,
      taxProfile: {
        regime: "old" as const,
        ytdGross: 0,
        ytdTdsDeducted: 0,
        monthsCompleted: 0,
        ytdPt: 0,
      },
    };
    const delhi = computePayslip({
      ...common,
      workLocation: { state: "Delhi" },
    });
    const ka = computePayslip({
      ...common,
      workLocation: { state: "Karnataka" },
    });
    expect(delhi.deduction_pt).toBe(0);
    expect(ka.deduction_pt).toBe(200);
    // Less taxable income in Karnataka (₹200 x 12 PT), so less TDS.
    expect(ka.deduction_tds).toBeLessThan(delhi.deduction_tds);
  });

  it("no gap for paise between slabs, in state slabs too", () => {
    expect(matchPtSlab(MH, 10000.5)?.amount).toBe(175);
    expect(matchPtSlab(MH, 7500.5)?.amount).toBe(0);
    expect(
      computeProfessionalTax({
        gross: 10000.5,
        ptSlabs: null,
        ptAmount: 200,
        ptThresholdGross: 15000,
        ptStateRules: STATE_RULES,
        workLocation: { state: "Maharashtra" },
      }).amount,
    ).toBe(175);
  });

  it("the February rate follows the run's period-end month", () => {
    const server = read("src", "lib", "payroll.server.ts");
    expect(server).toContain(
      "const periodMonth = parseInt(run.period_end.slice(5, 7), 10);",
    );
    // A period 26 Jan to 25 Feb is the February wage month.
    const s = computePayslip({
      approvedCodes: FULL_MONTH,
      scopedDays: 30,
      baseSalary: 30000,
      rule: RULE,
      fullPeriod: true,
      workLocation: { state: "Karnataka" },
      periodMonth: 2,
      scopedPeriod: { start: "2026-01-26", end: "2026-02-25" },
    });
    expect(s.deduction_pt).toBe(300);
  });
});
