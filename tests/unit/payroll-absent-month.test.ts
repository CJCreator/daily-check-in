/**
 * Absent (or on Loss of Pay) on every working day, with no day worked and no paid leave: no salary,
 * week offs and holidays included (ADR 0031). January 2026 has 22 working days and 9 weekend days.
 */
import { describe, expect, it, mock } from "bun:test";

import { computePayslip, ruleFor, workingDatesInScope } from "@/lib/payroll";
import {
  hrContext,
  markDays,
  payrollWorld,
  RUN,
} from "../fixtures/payroll-run-world";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => (currentAdmin as any)[p] }),
}));

const payroll = await import("@/lib/payroll.server");

const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
const month = Array.from({ length: 31 }, (_, i) => day(i + 1));
const weekend = (date: string) =>
  [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

type Mark = [number, string, ("first_half" | "second_half")?];

/** A salary of 60,000 from `from` to 31 January: the given marks plus the unmarked weekends. */
function slip(
  marks: Mark[],
  extra: Partial<Parameters<typeof computePayslip>[0]> = {},
  from = 1,
) {
  const marked = new Set(marks.map(([d]) => day(d)));
  const dated = [
    ...marks.map(([d, code, slot]) => ({
      date: day(d),
      code,
      slot: slot ?? ("full_day" as const),
    })),
    ...month
      .filter((d) => d >= day(from) && weekend(d) && !marked.has(d))
      .map((date) => ({ date, code: "WO" })),
  ];
  return computePayslip({
    approvedCodes: dated.map((e) => e.code),
    datedAttendance: dated,
    workingDates: workingDatesInScope({
      periodDates: month,
      start: day(from),
      countUntil: day(31),
      holidayDates: new Set(),
      isWeekOff: weekend,
    }),
    scopedDays: 32 - from,
    calendarDaysInPeriod: 31,
    fullPeriod: from === 1,
    scopedPeriod: { start: day(from), end: day(31) },
    baseSalary: 60000,
    rule: ruleFor(null, null),
    leaveAvailableByCode: { CL: 2 },
    ...extra,
  });
}

const revision = [
  { startDate: day(1), endDate: day(14), baseSalary: 60000 },
  { startDate: day(15), endDate: day(31), baseSalary: 90000 },
];

describe("a month with no day worked and no paid leave", () => {
  it("pays nothing, week offs included", () => {
    const result = slip([]);
    expect(result.gross_pay).toBe(0);
    expect(result.payable_days).toBe(0);
    expect(result.loss_of_pay_days).toBe(31);
    expect(result.absent_every_working_day).toBe(true);
  });

  it("pays nothing when the only leave has run out", () => {
    const result = slip([[5, "CL"]], { leaveAvailableByCode: { CL: 0 } });
    expect(result.gross_pay).toBe(0);
  });

  it("pays nothing across a mid-month salary change", () => {
    const result = slip([], { salarySubPeriods: revision });
    expect(result.gross_pay).toBe(0);
    expect(result.sub_periods?.map((p) => p.grossPay)).toEqual([0, 0]);
  });
});

describe("one paid day brings the week offs back", () => {
  it.each<[string, Mark[], number]>([
    ["half a day worked", [[5, "P", "first_half"]], 19000],
    ["one day worked", [[5, "P"]], 20000],
    ["one day of paid leave", [[5, "CL"]], 20000],
    ["work on a week off", [[3, "P"]], 18000],
    ["a holiday HR marked on a working day", [[5, "PH"]], 20000],
  ])("%s", (_name, marks, gross) => {
    const result = slip(marks);
    expect(result.gross_pay).toBe(gross);
    expect(result.absent_every_working_day).toBeUndefined();
  });

  it("keeps the week offs after a salary change", () => {
    const result = slip([[5, "P"]], { salarySubPeriods: revision });
    expect(result.gross_pay).toBeGreaterThan(20000);
  });
});

describe("no working day while employed", () => {
  it("changes nothing for someone who joined on the last Saturday", () => {
    const result = slip([], {}, 31);
    expect(result.gross_pay).toBe(2000);
    expect(result.absent_every_working_day).toBeUndefined();
  });
});

describe("in a payroll run", () => {
  async function run(
    present: boolean,
    marks: (db: ReturnType<typeof payrollWorld>) => void = () => {},
  ) {
    const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
    if (present) markDays(db, "2026-01-05", "2026-01-05");
    marks(db);
    currentAdmin = db.createClient();
    await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
    return {
      slip: db.tables.payslips[0]!,
      notes: (
        db.tables.payroll_runs[0] as any
      ).items_requiring_attention.filter(
        (i: { kind: string }) => i.kind === "absent_no_pay",
      ),
    };
  }

  it("pays nothing and tells HR who and why", async () => {
    const { slip: payslip, notes } = await run(false);
    expect(payslip.gross_pay).toBe(0);
    expect(payslip.net_pay).toBe(0);
    expect(notes).toHaveLength(1);
    expect(notes[0].message).toContain("Asha");
    expect(notes[0].message).toContain("Asha: no attendance is marked");
  });

  it("says how many days are waiting for approval", async () => {
    const { slip: payslip, notes } = await run(false, (db) => {
      markDays(db, "2026-01-05", "2026-01-07");
      for (const e of db.tables.attendance_entries)
        e.approval_state = "applied";
    });
    expect(payslip.gross_pay).toBe(0);
    expect(notes[0].message).toContain(
      "Asha: 3 days of attendance are waiting for approval",
    );
  });

  it("says absent or Loss of Pay when days are marked that way", async () => {
    const { notes } = await run(false, (db) => {
      db.tables.attendance_codes.push({
        id: "c-a",
        short_code: "A",
        payroll_treatment: "unpaid_loss_of_pay",
        day_weight: 1,
      });
      markDays(db, "2026-01-05", "2026-01-05", "c-a");
    });
    expect(notes[0].message).toContain("on every working day");
  });

  it("says nothing once one day is worked", async () => {
    const { slip: payslip, notes } = await run(true);
    expect(Number(payslip.gross_pay)).toBeGreaterThan(0);
    expect(notes).toEqual([]);
  });
});
