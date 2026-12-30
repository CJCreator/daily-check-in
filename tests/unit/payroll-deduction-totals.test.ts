/** "Total deductions" is the deduction columns added up, never gross minus net. */
import { describe, expect, it, mock } from "bun:test";

import {
  computePayslipTotals,
  totalDeductions,
} from "@/features/payroll/helpers";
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

describe("total deductions on screen", () => {
  it("is not reduced by a reimbursement paid on top", () => {
    const totals = computePayslipTotals([
      {
        gross_pay: 60000,
        net_pay: 68200,
        deduction_pf: 1800,
        deduction_pt: 0,
      } as any,
    ]);
    expect(totalDeductions(totals)).toBe(1800);
  });

  it("is added up for the run an Admin confirms", async () => {
    const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
    Object.assign(db.tables.payroll_runs[0]!, { status: "finalized" });
    db.tables.payslips.push({
      id: "s-1",
      payroll_run_id: RUN,
      gross_pay: 60000,
      net_pay: 68200,
      total_deductions: 1800,
    });
    currentAdmin = db.createClient();

    const [run] = await payroll.listRunsForConfirmCore(hrContext(db));
    expect(run!.deductions).toBe(1800);
  });
});

describe("typing a total for one payslip", () => {
  it("is refused when it is below the statutory deductions", async () => {
    const db = payrollWorld({
      from: "2026-01-01",
      to: "2026-01-31",
      employee: { is_pf_eligible: true },
    });
    markDays(db, "2026-01-01", "2026-01-31");
    currentAdmin = db.createClient();
    await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
    const slip = db.tables.payslips[0]!;
    const before = slip.total_deductions;
    expect(Number(before)).toBeGreaterThan(100);

    await expect(
      payroll.setPayslipDeductionCore(
        { payslipId: slip.id, deductions: 100 },
        hrContext(db),
      ),
    ).rejects.toThrow(
      /cannot be less than the ₹[\d,.]+ of PF.*already on this payslip/,
    );
    expect(slip.total_deductions).toBe(before);
  });
});
