/** Under the "actual working days" day rate, a rehired person is paid for their working days only. */
import { describe, expect, it, mock } from "bun:test";

import { buildSnapshot } from "@/lib/payroll";
import {
  hrContext,
  markDays,
  payrollWorld,
  RUN,
} from "../fixtures/payroll-run-world";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => currentAdmin[p] }),
}));
const { calculatePayrollRunCore } = await import("@/lib/payroll.server");

// June 2026, five-day week: 22 working days, 16 of them from 9 June.
async function june(
  employee: Record<string, unknown>,
  opts: { from?: string; absent?: string; salaryChange?: boolean } = {},
) {
  const db = payrollWorld({ from: "2026-06-01", to: "2026-06-30", employee });
  (db.tables.payroll_runs[0] as any).rule_snapshot = buildSnapshot([
    { id: "s", team_id: null, pay_divisor_strategy: "actual_working_days" },
  ] as any);
  markDays(db, opts.from ?? "2026-06-09", "2026-06-30");
  if (opts.absent)
    db.tables.attendance_entries = db.tables.attendance_entries.filter(
      (e) => e.date !== opts.absent,
    );
  if (opts.salaryChange) {
    db.tables.employee_salary_history[0]!.effective_to = "2026-06-15";
    db.tables.employee_salary_history.push({
      id: "h-2",
      employee_id: "e1",
      base_salary: 66000,
      effective_from: "2026-06-16",
      effective_to: null,
    });
  }
  currentAdmin = db.createClient();
  await calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return db.tables.payslips[0]!;
}

const rehired = { service_start_date: "2026-06-09" };

describe("actual working days", () => {
  it("pays a rehired person 16 of 22 working days, not every day since", async () => {
    const slip = await june(rehired);
    expect(slip.gross_pay).toBe(43636.36);
    expect(slip.payable_days).toBe(16);
  });

  it("docks a working day they missed", async () => {
    const slip = await june(rehired, { absent: "2026-06-10" });
    expect(slip.gross_pay).toBe(40909.09);
  });

  it("does the same when the salary changes during the month", async () => {
    const slip = await june(rehired, { salaryChange: true });
    // 5 working days at 2,727.27 (9 to 15 June), then 11 at 3,000.
    expect(slip.gross_pay).toBe(46636.35);
  });

  it("leaves a full month, and for now a new joiner, as they were", async () => {
    expect((await june({}, { from: "2026-06-01" })).gross_pay).toBe(60000);
    expect((await june({ join_date: "2026-06-09" })).gross_pay).toBe(60000);
  });
});
