/**
 * Items 4 and R2: backdated arrears equal what the pay engine would pay with the new salary, less
 * what it paid. Every expected figure is worked out with the real engine, or by hand.
 */
import { describe, expect, it } from "bun:test";

import { planSalaryRevision } from "../../src/lib/employee.functions";
import {
  computePayslip,
  DEFAULT_RULE,
  resolveSalarySubPeriods,
} from "../../src/lib/payroll";

type Row = { effective_from: string; base_salary: number };
const SEP = { start: "2026-09-01", end: "2026-09-30" };
const OCT = { start: "2026-10-01", end: "2026-10-31" };
type Month = typeof SEP;

function days(from: string, to: string) {
  const out: string[] = [];
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d.toISOString().slice(0, 10) <= to;
    d.setUTCDate(d.getUTCDate() + 1)
  )
    out.push(d.toISOString().slice(0, 10));
  return out;
}

/** The engine's inputs for a month worked every day but `absent`. */
function inputs(month: Month, absent: string[] = [], otHours = 0) {
  const all = days(month.start, month.end);
  const worked = all.filter((d) => !absent.includes(d));
  return {
    rule: DEFAULT_RULE,
    approvedCodes: worked.map(() => "P"),
    datedAttendance: worked.map((date) => ({ date, code: "P" })),
    approvedOtHours: otHours,
    scopedDays: all.length,
    calendarDaysInPeriod: all.length,
    fullPeriod: true,
    scopedPeriod: { start: month.start, end: month.end },
    periodStart: month.start,
    periodEnd: month.end,
  };
}

function engine(month: Month, history: Row[], absent: string[], otHours = 0) {
  return computePayslip({
    ...inputs(month, absent, otHours),
    baseSalary: history.at(-1)!.base_salary,
    salarySubPeriods: resolveSalarySubPeriods({
      periodStart: month.start,
      periodEnd: month.end,
      defaultBaseSalary: history[0]!.base_salary,
      salaryHistory: history,
    }),
  });
}

const APRIL_60K: Row[] = [{ effective_from: "2026-04-01", base_salary: 60000 }];

function revise(args: {
  effectiveFrom: string;
  to?: number;
  before?: Row[];
  absent?: string[];
  otHours?: number;
  /** Overtime the month's payslip holds, when not what the old history gives. */
  paidOvertime?: number;
  months?: Month[];
  joinDate?: string;
}) {
  const before = args.before ?? APRIL_60K;
  const months = args.months ?? [SEP];
  const plan = planSalaryRevision({
    employee: {
      name: "Test Person",
      joinDate: args.joinDate ?? "2026-04-01",
      baseSalary: before.at(-1)!.base_salary,
      archived: false,
    },
    history: before,
    newBaseSalary: args.to ?? 70000,
    effectiveFrom: args.effectiveFrom,
    reason: "Annual increment",
    today: "2026-11-10",
    paidRuns: months.map((m) => ({
      id: m.start,
      status: "published",
      period_start: m.start,
      period_end: m.end,
      engine: inputs(m, args.absent, args.otHours),
      paidOvertime:
        args.paidOvertime ??
        engine(m, before, args.absent ?? [], args.otHours).overtime_allowance,
    })),
    oneTimeAvailable: true,
  });
  if (!plan.ok) throw new Error(plan.error);
  return plan.plan.arrears;
}

const total = (lines: { amount: number; direction: string }[]) =>
  Math.round(
    lines.reduce(
      (sum, l) => sum + (l.direction === "credit" ? l.amount : -l.amount),
      0,
    ) * 100,
  ) / 100;

/** What the engine says is still owed for September. */
function owed(effectiveFrom: string, absent: string[], before = APRIL_60K) {
  const after = [
    ...before,
    { effective_from: effectiveFrom, base_salary: 70000 },
  ];
  return (
    Math.round(
      (engine(SEP, after, absent).gross_pay -
        engine(SEP, before, absent).gross_pay) *
        100,
    ) / 100
  );
}

describe("item 4: arrears match the pay engine", () => {
  const before10 = days("2026-09-01", "2026-09-10");
  const after10 = days("2026-09-16", "2026-09-25");

  for (const [name, effectiveFrom, absent] of [
    ["raise from the 1st, 10 unpaid days", "2026-09-01", before10],
    ["raise from the 16th, unpaid days before it", "2026-09-16", before10],
    ["raise from the 16th, unpaid days after it", "2026-09-16", after10],
    ["rehired on the 16th", "2026-09-16", days("2026-09-01", "2026-09-15")],
  ] as const)
    it(name, () => {
      expect(total(revise({ effectiveFrom, absent: [...absent] }))).toBeCloseTo(
        owed(effectiveFrom, [...absent]),
        1,
      );
    });

  it("a second raise inside a month that already had one", () => {
    const before = [
      { effective_from: "2026-04-01", base_salary: 40000 },
      { effective_from: "2026-09-16", base_salary: 60000 },
    ];
    expect(total(revise({ effectiveFrom: "2026-09-21", before }))).toBeCloseTo(
      owed("2026-09-21", [], before),
      1,
    );
  });

  it("a month paid nothing raises no arrears", () => {
    expect(
      revise({
        effectiveFrom: "2026-09-01",
        absent: days(SEP.start, SEP.end),
      }),
    ).toEqual([]);
  });

  it("a cut recovers salary for each paid month", () => {
    const lines = revise({
      effectiveFrom: "2026-09-01",
      to: 50000,
      months: [SEP, OCT],
    });
    expect(lines.map((l) => [l.direction, l.amount])).toEqual([
      ["deduction", 10000],
      ["deduction", 10000],
    ]);
  });
});

describe("R2: overtime already paid", () => {
  const lines = (l: ReturnType<typeof revise>) =>
    l.map((a) => [a.overtime, a.direction, a.amount]);

  it("a raise tops it up, shown on its own line", () => {
    const l = revise({ effectiveFrom: "2026-09-01", otHours: 10 });
    expect(lines(l)).toEqual([
      [false, "credit", 10000],
      [true, "credit", 961.54],
    ]);
    expect(l[1]!.reason).toStartWith("Salary arrears on overtime for ");
  });

  it("a cut leaves it alone", () => {
    expect(
      lines(revise({ effectiveFrom: "2026-09-01", to: 50000, otHours: 10 })),
    ).toEqual([[false, "deduction", 10000]]);
  });

  it("a second backdated raise pays only its own step", () => {
    // The payslip still shows 60,000 overtime; the first raise topped it up to 70,000.
    const l = revise({
      effectiveFrom: "2026-09-01",
      to: 80000,
      before: [
        ...APRIL_60K,
        { effective_from: "2026-08-01", base_salary: 70000 },
      ],
      otHours: 10,
      paidOvertime: 5769.23,
    });
    const top = l.filter((a) => a.overtime).map((a) => a.amount);
    expect(top).toEqual([961.54]);
  });

  it("a raise after a cut never pays overtime already paid at the higher rate", () => {
    const l = revise({
      effectiveFrom: "2026-09-02",
      to: 65000,
      before: [
        { effective_from: "2026-04-01", base_salary: 70000 },
        { effective_from: "2026-09-01", base_salary: 60000 },
      ],
      otHours: 10,
      paidOvertime: 6730.77,
    });
    expect(l.filter((a) => a.overtime)).toEqual([]);
  });
});
