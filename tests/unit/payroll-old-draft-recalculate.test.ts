/** A draft calculated before the pay rules changed must be recalculated before it is finalized. */
import { describe, expect, it, mock } from "bun:test";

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
const payroll = await import("@/lib/payroll.server");

/** What the earlier version stored for this exact draft: no work location, so nothing new in it. */
const EARLIER_HASH =
  "60f7487871f3adde7dc8f22eba70c601e197d0fe3d530e54fff0f0a84f65c97a";

async function calculatedJanuary() {
  const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
  markDays(db, "2026-01-01", "2026-01-31");
  currentAdmin = db.createClient();
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  return db;
}

describe("a draft calculated by the earlier version", () => {
  it("is refused at finalize until it is recalculated", async () => {
    const db = await calculatedJanuary();
    const run = db.tables.payroll_runs[0] as any;
    run.input_hash = EARLIER_HASH;

    await expect(
      payroll.finalizePayrollRunCore({ runId: RUN }, hrContext(db)),
    ).rejects.toThrow("recalculate before finalizing");

    currentAdmin = db.createClient();
    await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
    // Past every check, finalize hands over to the database function.
    const context = hrContext(db);
    const permissions = context.supabase.rpc.bind(context.supabase);
    const finalize = mock(async () => ({ data: null, error: null }));
    context.supabase.rpc = ((name: string, args: unknown) =>
      name === "finalize_payroll_run"
        ? finalize()
        : permissions(name, args)) as any;
    await payroll.finalizePayrollRunCore({ runId: RUN }, context);
    expect(finalize).toHaveBeenCalledTimes(1);
  });
});
