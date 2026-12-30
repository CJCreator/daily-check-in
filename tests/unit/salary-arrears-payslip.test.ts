/**
 * Item 4: what was paid decides the arrears. A first revision splits the month like any other, a
 * later team or location move leaves earlier months alone, and overtime is never paid twice.
 */
import { describe, expect, test } from "bun:test";

import {
  planSalaryRevision,
  type ArrearsEngineInput,
  type SalaryRevisionPaidRun,
} from "../../src/lib/employee.functions";
import { DEFAULT_RULE } from "../../src/lib/payroll";

type Row = { effective_from: string; base_salary: number };
const month = (ym: string, length: number) =>
  Array.from({ length }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`);
const SEP = month("2026-09", 30);
const OCT = month("2026-10", 31);

/** The engine's inputs for a month as records stand today: every day worked but `unpaid`. */
function inputs(
  all: string[],
  unpaid: string[] = [],
  otHours = 0,
): ArrearsEngineInput {
  const worked = all.filter((d) => !unpaid.includes(d));
  return {
    rule: DEFAULT_RULE,
    approvedCodes: worked.map(() => "P"),
    datedAttendance: worked.map((date) => ({ date, code: "P" })),
    approvedOtHours: otHours,
    scopedDays: all.length,
    calendarDaysInPeriod: all.length,
    fullPeriod: true,
    scopedPeriod: { start: all[0]!, end: all.at(-1)! },
    periodStart: all[0]!,
    periodEnd: all.at(-1)!,
  };
}

function run(
  all: string[],
  engine: ArrearsEngineInput,
  paid: {
    unpaid?: number;
    base?: number;
    overtime?: number;
    raised?: number;
  } = {},
): SalaryRevisionPaidRun {
  const unpaid = paid.unpaid ?? 0;
  const overtime = paid.overtime ?? 0;
  return {
    id: all[0]!,
    status: "published",
    period_start: all[0]!,
    period_end: all.at(-1)!,
    engine,
    paid: {
      lossOfPayDays: unpaid,
      payableDays: all.length - unpaid,
      baseSalary: paid.base ?? 60000,
      overtime,
    },
    paidOvertime: overtime + (paid.raised ?? 0),
  };
}

function revise(args: {
  from: string;
  runs: SalaryRevisionPaidRun[];
  to?: number;
  current?: number;
  history?: Row[];
}) {
  const result = planSalaryRevision({
    employee: {
      name: "Test Person",
      joinDate: "2026-04-01",
      baseSalary: args.current ?? 60000,
      archived: false,
    },
    history: args.history ?? [],
    newBaseSalary: args.to ?? 70000,
    effectiveFrom: args.from,
    reason: "Annual increment",
    today: "2026-12-30",
    paidRuns: args.runs,
    oneTimeAvailable: true,
  });
  if (!result.ok) throw new Error(result.error);
  return result.plan.arrears.map((a) => ({
    overtime: a.overtime,
    signed: a.direction === "credit" ? a.amount : -a.amount,
  }));
}

const amounts = (lines: ReturnType<typeof revise>) =>
  lines.map((l) => l.signed);
const April = (base_salary: number): Row[] => [
  { effective_from: "2026-04-01", base_salary },
];

describe("a first revision pays the same as one with a history row", () => {
  for (const [name, all, current, to, from, expected] of [
    ["a raise from the 16th", SEP, 60000, 70000, "2026-09-16", [5000, 480.77]],
    ["a raise from 30 October", OCT, 100000, 110000, "2026-10-30", [645.16]],
    ["a cut from 30 September", SEP, 45000, 31500, "2026-09-30", [-450]],
  ] as const)
    test(name, () => {
      const hours = expected.length === 2 ? 10 : 0;
      const args = {
        from,
        current,
        to,
        runs: [
          run(all, inputs(all, [], hours), {
            base: current,
            overtime: hours ? 5769.23 : 0,
          }),
        ],
      };
      const never = amounts(revise(args));
      expect(never).toEqual(
        amounts(revise({ ...args, history: April(current) })),
      );
      expect(never).toEqual([...expected]);
    });
});

describe("records changed since the month was paid", () => {
  const saturdays = ["2026-09-05", "2026-09-12", "2026-09-19", "2026-09-26"];

  test("a move to a six-day team: paid in full stays paid in full", () => {
    expect(
      amounts(
        revise({
          from: "2026-09-01",
          runs: [
            run(SEP, inputs(SEP, saturdays)),
            run(OCT, inputs(OCT, ["2026-10-03", "2026-10-10"])),
          ],
        }),
      ),
    ).toEqual([10000, 10000]);
  });

  test("a move of location: the day that was unpaid stays unpaid", () => {
    expect(
      amounts(
        revise({
          from: "2026-09-01",
          runs: [run(SEP, inputs(SEP), { unpaid: 1 })],
        }),
      ),
    ).toEqual([9666.67]);
  });

  test("leave credited after the month was paid changes nothing", () => {
    expect(
      amounts(
        revise({
          from: "2026-09-01",
          runs: [run(SEP, inputs(SEP), { unpaid: 3 })],
        }),
      ),
    ).toEqual([9000]);
  });

  test("a move, after an earlier backdated raise into the same month", () => {
    const lines = revise({
      from: "2026-09-02",
      current: 65000,
      history: [
        ...April(60000),
        { effective_from: "2026-09-01", base_salary: 65000 },
      ],
      runs: [
        run(SEP, inputs(SEP, saturdays, 10), {
          overtime: 5769.23,
          raised: 480.77,
        }),
      ],
    });
    // 29 of 30 days at 5,000 more; overtime from 6,250.00 to 70,000 less one day at 65,000.
    expect(amounts(lines)).toEqual([4833.33, 464.74]);
  });

  test("a change inside the month spreads the unpaid days evenly", () => {
    // 10 unpaid days, payslip can't say which: 10,000 x 20/30 x 15/30.
    expect(
      amounts(
        revise({
          from: "2026-09-16",
          runs: [run(SEP, inputs(SEP), { unpaid: 10 })],
        }),
      ),
    ).toEqual([3333.33]);
  });

  test("overtime paid is scaled by salary, not by today's team rule", () => {
    expect(
      amounts(
        revise({
          from: "2026-09-01",
          runs: [run(SEP, inputs(SEP, saturdays, 10), { overtime: 5769.23 })],
        }),
      ),
    ).toEqual([10000, 961.54]);
  });
});

test("overtime arrears already raised count: the total never passes the highest rate", () => {
  const history: Row[] = [{ effective_from: "2024-04-01", base_salary: 60000 }];
  let raised = 0;
  for (const [from, to] of [
    ["2026-09-01", 70000],
    ["2026-09-02", 60000],
    ["2026-09-03", 70000],
  ] as const) {
    const lines = revise({
      from,
      to,
      current: history.at(-1)!.base_salary,
      history: [...history],
      runs: [run(SEP, inputs(SEP, [], 10), { overtime: 5769.23, raised })],
    });
    for (const l of lines.filter((l) => l.overtime)) raised += l.signed;
    history.push({ effective_from: from, base_salary: to });
  }
  expect(Math.round((5769.23 + raised) * 100) / 100).toBe(6730.77);
});
