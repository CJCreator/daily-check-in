/** An override of a leave blocker is only for that person's request inside the run's dates. */
import { describe, expect, it, mock } from "bun:test";

import { hrContext, payrollWorld, RUN } from "../fixtures/payroll-run-world";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => currentAdmin[p] }),
}));
const { overrideBlockerCore } = await import("@/lib/payroll.server");

function world() {
  const db = payrollWorld({ from: "2026-12-01", to: "2026-12-31" });
  for (const [id, employee_id, date] of [
    ["mine", "e1", "2026-12-04"],
    ["march", "e1", "2026-03-04"],
    ["other", "e2", "2026-12-04"],
  ])
    db.tables.leave_requests.push({ id, employee_id, date, status: "pending" });
  currentAdmin = db.createClient();
  return db;
}

const override = (db: ReturnType<typeof world>, leaveRequestId: string) =>
  overrideBlockerCore(
    {
      runId: RUN,
      leaveRequestId,
      employeeId: "e1",
      kind: "pending_leave",
      note: null,
    },
    hrContext(db),
  );

describe("overriding a leave blocker", () => {
  it("refuses another month's or another person's request", async () => {
    for (const id of ["march", "other", "missing"]) {
      const db = world();
      await expect(override(db, id)).rejects.toThrow(
        "not this person's leave request in this pay period",
      );
      expect(db.tables.payroll_run_overrides ?? []).toHaveLength(0);
    }
  });

  it("saves the person's own request inside the run", async () => {
    const db = world();
    await override(db, "mine");
    expect(db.tables.payroll_run_overrides).toHaveLength(1);
  });

  it("treats a failed read as an error", async () => {
    const db = world();
    const from = currentAdmin.from.bind(currentAdmin);
    const failing: any = {
      select: () => failing,
      eq: () => failing,
      maybeSingle: async () => ({
        data: null,
        error: { code: "57014", message: "timeout" },
      }),
    };
    currentAdmin.from = (table: string) =>
      table === "leave_requests" ? failing : from(table);
    await expect(override(db, "mine")).rejects.toThrow(
      "Could not load the leave request.",
    );
  });
});
