/** Finalizing a run that someone else deleted or finalized a moment earlier. */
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

async function finalizeRefusedWith(message: string) {
  const db = payrollWorld({ from: "2026-01-01", to: "2026-01-31" });
  markDays(db, "2026-01-01", "2026-01-31");
  currentAdmin = db.createClient();
  await payroll.calculatePayrollRunCore({ runId: RUN }, hrContext(db));
  const context = hrContext(db);
  const permissions = context.supabase.rpc.bind(context.supabase);
  context.supabase.rpc = ((name: string, args: unknown) =>
    name === "finalize_payroll_run"
      ? Promise.resolve({ data: null, error: { code: "P0001", message } })
      : permissions(name, args)) as any;
  return payroll.finalizePayrollRunCore({ runId: RUN }, context);
}

describe("finalize refused by the database", () => {
  it("says the run was changed by someone else", async () => {
    await expect(
      finalizeRefusedWith("Only a draft run can be finalized."),
    ).rejects.toThrow(
      "This payroll run was changed by someone else. Reload the page and try again.",
    );
  });

  it("does not blame salary history for another refusal", async () => {
    await expect(finalizeRefusedWith("something else")).rejects.toThrow(
      "Could not finalize the payroll run. Reload the page and try again.",
    );
  });
});
