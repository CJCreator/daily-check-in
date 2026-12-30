/** When pay is too low for the deductions, the run tells HR what was not taken. */
import { describe, expect, it, mock } from "bun:test";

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

async function attention(presentTo: string) {
  const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
  markDays(db, "2026-01-01", presentTo);
  db.tables.payslips.push({
    id: "s-1",
    payroll_run_id: RUN,
    employee_id: "e1",
    manual_deductions: { tds: true, requested: { tds: 50000 } },
    deduction_tds: 50000,
  });
  currentAdmin = db.createClient();
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return (db.tables.payroll_runs[0] as any).items_requiring_attention.filter(
    (i: { kind: string }) => i.kind === "low_pay_deductions",
  );
}

describe("low pay and deductions", () => {
  it("names the person and what was not taken", async () => {
    const items = await attention("2026-01-01");
    expect(items).toHaveLength(1);
    expect(items[0].message).toContain("Asha");
    expect(items[0].message).toContain("TDS ₹");
  });

  it("says nothing when the pay covers them", async () => {
    expect(await attention("2026-01-31")).toEqual([]);
  });
});
