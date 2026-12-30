/** Payroll reads see every row, not only the first 1,000 the database sends in one go. */
import { describe, expect, it, mock } from "bun:test";

import { hrContext, payrollWorld, RUN } from "../fixtures/payroll-run-world";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => currentAdmin[p] }),
}));
const { listPayPeriodConflictsCore } = await import("@/lib/payroll.server");
const { scopeEmployees } = await import("@/lib/blockers.server");
const { loadPayslipsForRunAndStatutoryReports } =
  await import("@/lib/payroll-reports.functions");

const PERIOD = { period_start: "2026-01-01", period_end: "2026-01-31" };
const world = () =>
  payrollWorld({ from: PERIOD.period_start, to: PERIOD.period_end });
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => String(i).padStart(4, "0"));

describe("more than 1,000 rows", () => {
  it("puts every employee in the run", async () => {
    const db = world();
    for (const i of many(1200))
      db.tables.employees.push({
        ...db.tables.employees[0]!,
        id: `p-${i}`,
        name: `Person ${i}`,
      });

    expect(
      await scopeEmployees(
        db.createClient() as any,
        null,
        PERIOD.period_start,
        PERIOD.period_end,
      ),
    ).toHaveLength(1201);
  });

  it("leaves out a settled leaver whose settlement is past the first 1,000", async () => {
    const db = world();
    Object.assign(db.tables.employees[0]!, {
      exit_date: "2026-01-20",
      last_working_day: "2026-01-20",
    });
    db.tables.fnf_settlements = [
      ...many(1000).map((i) => ({
        id: `s-${i}`,
        employee_id: `gone-${i}`,
        last_working_day: "2020-01-01",
        status: "settled",
      })),
      {
        id: "s-last",
        employee_id: "e1",
        last_working_day: "2026-01-20",
        status: "settled",
      },
    ];

    expect(await scopeEmployees(db.createClient() as any, null)).toEqual([]);
  });

  it("puts every payslip in the statutory working papers", async () => {
    const db = world();
    for (const i of many(1200))
      db.tables.payslips.push({
        id: `ps-${i}`,
        payroll_run_id: RUN,
        employee_id: `p-${i}`,
        disbursement_channel: null,
      });

    const slips = await loadPayslipsForRunAndStatutoryReports(
      db.createClient() as any,
      RUN,
      PERIOD.period_start,
      PERIOD.period_end,
      "id",
    );
    expect(slips).toHaveLength(1200);
  });

  it("finds a person already paid for the period past the first 1,000 payslips", async () => {
    const db = world();
    db.tables.payroll_runs.push({
      id: "run-0",
      team_id: "t2",
      status: "published",
      ...PERIOD,
    });
    // Two different teams clash only through a person paid in both.
    Object.assign(db.tables.payroll_runs[0]!, { team_id: "t1" });
    for (const i of many(1000))
      db.tables.payslips.push({
        id: `ps-${i}`,
        payroll_run_id: "run-0",
        employee_id: `p-${i}`,
        ...PERIOD,
      });
    for (const [id, run] of [
      ["ps-y", "run-0"],
      ["ps-z", RUN],
    ])
      db.tables.payslips.push({
        id,
        payroll_run_id: run,
        employee_id: "e1",
        employee_name: "Asha",
        ...PERIOD,
      });
    currentAdmin = db.createClient();

    expect(
      await listPayPeriodConflictsCore({ runId: RUN }, hrContext(db)),
    ).not.toEqual([]);
  });
});
