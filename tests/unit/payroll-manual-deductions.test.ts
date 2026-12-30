/**
 * A deduction HR typed in stays what HR asked for. A month with too little pay takes what it can,
 * and a later recalculation with the pay restored takes the full amount again.
 */
import { afterAll, describe, expect, it, mock } from "bun:test";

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

const realPdf = { ...(await import("@/lib/pdf.server")) };
let printed: { text?: string }[] = [];
mock.module("@/lib/pdf.server", () => ({
  ...realPdf,
  buildPdf: async (lines: { text?: string }[]) => {
    printed = lines;
    return new Uint8Array();
  },
}));
afterAll(() => {
  mock.module("@/lib/pdf.server", () => realPdf);
});

const payroll = await import("@/lib/payroll.server");

const LOAN = { id: "loan", name: "Loan recovery", amount: 5000 };

function world() {
  const db = payrollWorld({ from: "2026-04-01", to: "2026-04-30" });
  markDays(db, "2026-04-01", "2026-04-30");
  db.tables.attendance_codes.push({
    id: "c-a",
    short_code: "A",
    payroll_treatment: "unpaid_loss_of_pay",
    day_weight: 1,
  });
  currentAdmin = db.createClient();
  return db;
}

type Db = ReturnType<typeof world>;

const slipOf = (db: Db) =>
  db.tables.payslips.find((p) => p.employee_id === "e1")!;

const calculate = (db: Db) =>
  payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));

/** Attendance says one day worked: 2,000 of pay. */
const breakAttendance = (db: Db) => {
  db.tables.attendance_entries = [];
  markDays(db, "2026-04-01", "2026-04-01");
  markDays(db, "2026-04-02", "2026-04-30", "c-a");
};

const restoreAttendance = (db: Db) => {
  db.tables.attendance_entries = [];
  markDays(db, "2026-04-01", "2026-04-30");
};

const loanLine = () =>
  printed.find((l) => l.text?.startsWith("Loan recovery"))?.text;

async function render(db: Db) {
  await payroll.renderPayslipPdf(
    slipOf(db) as any,
    null,
    null,
    undefined as any,
  );
}

describe("a deduction reduced by low pay comes back when the pay does", () => {
  it("takes what fits, prints that, then takes it all again", async () => {
    const db = world();
    await calculate(db);
    await payroll.setPayslipDeductionCore(
      { payslipId: slipOf(db).id, itemizedDeductions: [LOAN] },
      hrContext(db),
    );

    breakAttendance(db);
    await calculate(db);
    expect(slipOf(db).gross_pay).toBe(2000);
    expect(slipOf(db).deduction_other).toBe(2000);
    await render(db);
    expect(loanLine()).toContain("2,000.00");

    restoreAttendance(db);
    await calculate(db);
    expect(slipOf(db).deduction_other).toBe(5000);
    await render(db);
    expect(loanLine()).toContain("5,000.00");
  });

  it("remembers a typed TDS figure through a month with no pay", async () => {
    const db = world();
    await calculate(db);
    await payroll.setPayslipDeductionCore(
      { payslipId: slipOf(db).id, tds: 3000 },
      hrContext(db),
    );

    breakAttendance(db);
    await calculate(db);
    expect(slipOf(db).deduction_tds).toBe(2000);

    restoreAttendance(db);
    await calculate(db);
    expect(slipOf(db).deduction_tds).toBe(3000);
  });

  it("recovers an itemised amount a payslip saved before this change still lists", async () => {
    const db = world();
    await calculate(db);
    // Saved in a month with no pay: nothing could be taken.
    Object.assign(slipOf(db), {
      gross_pay: 0,
      total_deductions: 0,
      deduction_other: 0,
      manual_deductions: { other: true, itemized_deductions: [LOAN] },
    });

    await calculate(db);
    expect(slipOf(db).deduction_other).toBe(5000);
  });
});
