/**
 * A draft run is deleted whole or not at all. Without migration 0158 the server does it in
 * separate calls, so it must look for a downloaded bank sheet before it removes anything.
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

async function calculatedRun() {
  const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
  markDays(db, "2026-01-01", "2026-01-31");
  db.tables.payment_batches = [];
  const client: any = db.createClient();
  const rpc = client.rpc.bind(client);
  // As before 0158: the database has no delete function.
  client.rpc = async (name: string, args: Record<string, unknown>) =>
    name === "delete_payroll_run"
      ? { data: null, error: { code: "PGRST202", message: "no function" } }
      : rpc(name, args);
  currentAdmin = client;
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return db;
}

describe("deleting a draft payroll run", () => {
  it("removes nothing when the bank sheet was downloaded", async () => {
    const db = await calculatedRun();
    db.tables.payment_batches!.push({ id: "b-1", payroll_run_id: RUN });

    await expect(
      payroll.deletePayrollRunCore({ runId: RUN }, hrContext(db)),
    ).rejects.toThrow("bank sheet was downloaded");
    expect(db.tables.payslips).toHaveLength(1);
    expect(db.tables.payroll_runs).toHaveLength(1);
  });

  it("removes the run and its payslips", async () => {
    const db = await calculatedRun();

    await payroll.deletePayrollRunCore({ runId: RUN }, hrContext(db));
    expect(db.tables.payslips).toHaveLength(0);
    expect(db.tables.payroll_runs).toHaveLength(0);
  });
});
