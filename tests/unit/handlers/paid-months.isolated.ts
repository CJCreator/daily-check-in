/** Item 4: what the server reads about a paid month before it works out arrears. */
import { beforeEach, expect, test } from "bun:test";

import { caller, EMP, reset, seedPeople, state, UID } from "./harness";

const { recordSalaryRevision } =
  (await import("../../../src/lib/employee.functions")) as any;

beforeEach(() => {
  reset();
  seedPeople();
  state.rpcResults["record_salary_revision"] = { arrears_line_ids: [] };
  state.tables["payroll_runs"] = [
    {
      id: "sep",
      status: "published",
      period_start: "2026-09-01",
      period_end: "2026-09-30",
      rule_snapshot: null,
      calculated_at: "2026-10-01T05:00:00Z",
    },
  ];
  // Paid at 60,000 with one unpaid day and 10 overtime hours. Records today show neither.
  state.tables["payslips"] = [
    {
      employee_id: EMP.staff,
      payroll_run_id: "sep",
      base_salary: 60000,
      loss_of_pay_days: 1,
      payable_days: 29,
      overtime_hours: 10,
      overtime_allowance: 5769.23,
    },
  ];
  state.tables["attendance_codes"] = [
    {
      id: "p",
      short_code: "P",
      payroll_treatment: "paid_working",
      day_weight: 1,
    },
  ];
  state.tables["attendance_entries"] = Array.from({ length: 30 }, (_, i) => ({
    employee_id: EMP.staff,
    date: `2026-09-${String(i + 1).padStart(2, "0")}`,
    code_id: "p",
    approval_state: "approved",
    slot: "full_day",
  }));
  state.tables["payroll_one_time_lines"] = [
    {
      id: "earlier",
      employee_id: EMP.staff,
      kind: "adjustment",
      direction: "credit",
      amount: 961.54,
      reason: "Salary arrears on overtime for September 2026 (overtime)",
      source_run_id: "sep",
      payroll_run_id: null,
    },
  ];
});

test("the payslip's days and the overtime arrears already raised both count", async () => {
  await recordSalaryRevision({
    data: {
      employeeId: EMP.staff,
      newBaseSalary: 70000,
      effectiveFrom: "2026-09-01",
      reason: "Annual increment",
    },
    context: caller(UID.hr),
  });
  const plan = state.rpcArgs.at(-1)!["_plan"];
  // 29 of 30 days at 10,000 more; the overtime was already topped up to 70,000.
  expect(plan.arrears.map((a: { amount: number }) => a.amount)).toEqual([
    9666.67,
  ]);
});
