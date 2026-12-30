/** Under the "actual working days" day rate, a joiner or rehired person is paid for their working days only. */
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
  opts: {
    from?: string;
    absent?: string;
    salaryChange?: boolean;
    year?: number;
    holidays?: string[];
    rules?: null;
  } = {},
) {
  const year = opts.year ?? 2026;
  const db = payrollWorld({
    from: `${year}-06-01`,
    to: `${year}-06-30`,
    employee,
  });
  if (opts.rules !== null)
    (db.tables.payroll_runs[0] as any).rule_snapshot = buildSnapshot([
      { id: "s", team_id: null, pay_divisor_strategy: "actual_working_days" },
    ] as any);
  for (const date of opts.holidays ?? [])
    db.tables.company_holidays.push({
      date,
      location_id: null,
      is_optional: false,
    });
  markDays(db, opts.from ?? "2026-06-09", `${year}-06-30`);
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

  it("pays a new joiner for working days since joining", async () => {
    const slip = await june({ join_date: "2026-06-09" });
    expect(slip.gross_pay).toBe(43636.36);
    expect(slip.payable_days).toBe(16);
  });

  it("leaves a full month as it was", async () => {
    expect((await june({}, { from: "2026-06-01" })).gross_pay).toBe(60000);
    const first = await june(
      { join_date: "2026-06-01" },
      { from: "2026-06-01" },
    );
    expect(first.gross_pay).toBe(60000);
  });

  // 1 June 2025 is a Sunday; 2 June 2026 follows a holiday on Monday the 1st.
  it.each<[string, number, string[]]>([
    ["a week off", 2025, []],
    ["a holiday", 2026, ["2026-06-01"]],
  ])(
    "pays the full salary to someone joining on the 2nd after %s",
    async (_why, year, holidays) => {
      const from = `${year}-06-02`;
      const slip = await june({ join_date: from }, { year, from, holidays });
      expect(slip.gross_pay).toBe(60000);
    },
  );

  it("keeps salary / 30 for a joiner under the default day rate", async () => {
    const slip = await june({ join_date: "2026-06-09" }, { rules: null });
    expect(slip.gross_pay).toBe(44000);
  });
});
