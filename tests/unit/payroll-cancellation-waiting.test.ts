/**
 * A leave cancellation that nobody has decided holds payroll: once the run is final the
 * cancellation can no longer be approved, so the day would stay docked for good.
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
const { runBlockers } = await import("@/lib/blockers.server");

const REFUSAL =
  "Asha asked to cancel approved leave on 12 Jan 2026 and it is still waiting.";

async function calculatedJanuary() {
  const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
  markDays(db, "2026-01-01", "2026-01-31");
  db.tables.leave_requests.push({
    id: "l-1",
    employee_id: "e1",
    date: "2026-01-12",
    code_id: "c-cl",
    slot: "full_day",
    status: "approved",
    visible_status: "approved",
    cancellation_requested_at: null,
  });
  currentAdmin = db.createClient();
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return db;
}

const request = (db: Awaited<ReturnType<typeof calculatedJanuary>>) =>
  db.tables.leave_requests[0]!;
const run = (db: Awaited<ReturnType<typeof calculatedJanuary>>) =>
  db.tables.payroll_runs[0] as any;

describe("a waiting leave cancellation", () => {
  it("is listed as a blocker until it is decided", async () => {
    const db = await calculatedJanuary();
    expect(await runBlockers(currentAdmin, run(db))).toEqual([]);

    request(db).cancellation_requested_at = "2026-02-01T00:00:00Z";
    expect(await runBlockers(currentAdmin, run(db))).toMatchObject([
      {
        kind: "pending_cancellation",
        employee_name: "Asha",
        date: "2026-01-12",
      },
    ]);

    // Rejected: the leave stands. Approved: the leave is cancelled.
    request(db).cancellation_requested_at = null;
    expect(await runBlockers(currentAdmin, run(db))).toEqual([]);
    request(db).cancellation_requested_at = "2026-02-01T00:00:00Z";
    request(db).status = "cancelled";
    expect(await runBlockers(currentAdmin, run(db))).toEqual([]);
  });

  it("stops the run from being finalized, naming the person and date", async () => {
    const db = await calculatedJanuary();
    request(db).cancellation_requested_at = "2026-02-01T00:00:00Z";

    await expect(
      payroll.finalizePayrollRunCore({ runId: RUN }, hrContext(db)),
    ).rejects.toThrow(REFUSAL);
    expect(run(db).status).toBe("draft");
  });
});
