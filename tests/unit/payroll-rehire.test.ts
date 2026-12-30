/**
 * A rehired person is paid from the start of their current service (`service_start_date`), not
 * from the day they first joined. join_date still counts when there is no service start.
 */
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

async function calculate(db: ReturnType<typeof payrollWorld>) {
  currentAdmin = db.createClient();
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return db.tables.payslips.find((p) => p.employee_id === "e1");
}

const january = (service_start_date: string | null) =>
  payrollWorld({
    from: "2026-01-01",
    to: "2026-01-31",
    salary: 62000,
    employee: { service_start_date },
  });

describe("pay starts at the current service start date", () => {
  it("pays a person rehired on 18 January for 14 days", async () => {
    const db = january("2026-01-18");
    markDays(db, "2026-01-18", "2026-01-31");

    const slip = await calculate(db);
    expect(slip?.payable_days).toBe(14);
    expect(slip?.gross_pay).toBe(28933.33);
  });

  it("does not let days from the earlier service make up for absence", async () => {
    const db = january("2026-01-18");
    markDays(db, "2026-01-01", "2026-01-05");
    markDays(db, "2026-01-18", "2026-01-29");

    const slip = await calculate(db);
    // 12 marked days plus the week off on the 31st; 30 January is absent.
    expect(slip?.payable_days).toBe(13);
  });

  it("uses the join date when there is no service start", async () => {
    const db = january(null);
    markDays(db, "2026-01-01", "2026-01-31");

    expect((await calculate(db))?.gross_pay).toBe(62000);
  });

  it("leaves out someone whose current service starts after the period", async () => {
    const db = january("2026-02-02");

    await expect(calculate(db)).rejects.toThrow(
      "No active or eligible employees",
    );
  });

  it("does not charge leave from the earlier service to the new balance", async () => {
    const db = payrollWorld({
      from: "2026-04-01",
      to: "2026-04-30",
      employee: { service_start_date: "2026-03-01" },
    });
    db.tables.leave_balances.push({
      id: "b-1",
      employee_id: "e1",
      code_id: "c-cl",
      year: 2026,
      accrued_days: 2,
      carried_forward_days: 0,
      used_days: 0,
    });
    markDays(db, "2026-01-05", "2026-01-09", "c-cl");
    markDays(db, "2026-04-01", "2026-04-28");
    markDays(db, "2026-04-29", "2026-04-30", "c-cl");

    const slip = await calculate(db);
    expect(slip?.loss_of_pay_days).toBe(0);
  });
});
