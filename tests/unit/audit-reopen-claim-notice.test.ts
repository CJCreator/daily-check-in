/**
 * Owner's choice (2026-12-10): when Reopen draft moves a paid reimbursement back to approved,
 * the employee is told it will be paid in a later payroll run.
 */
import { beforeEach, describe, expect, it, mock } from "bun:test";

import { InMemoryTestDatabase } from "../fixtures/test-db";

import { NOTIFICATION_LINK } from "@/lib/notifications";
import { claimReversedMessage } from "@/lib/reimbursements.server";

let currentAdmin: any = null;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, p) => (currentAdmin as any)[p] }),
}));

const payroll = await import("@/lib/payroll.server");

const RUN = "run-1";

/** One employee with one paid claim in a finalized run. */
function seed(db: InMemoryTestDatabase) {
  db.tables.employees.push({
    id: "e1",
    user_id: "usr-e1",
    name: "Asha",
    team_id: null,
    active: true,
  });
  db.tables.payroll_runs.push({
    id: RUN,
    team_id: null,
    status: "finalized",
    period_start: "2026-01-01",
    period_end: "2026-01-31",
  });
  db.tables.reimbursement_claims = [
    {
      id: "claim-1",
      employee_id: "e1",
      amount: 1500,
      status: "paid",
      payroll_run_id: RUN,
    },
  ];
}

/** `can` grants; the reopen RPC clears the run link and moves the claim back to approved, as the database does. */
function contextFor(db: InMemoryTestDatabase) {
  const supabase: any = db.createClient();
  supabase.rpc = async (name: string, args: Record<string, unknown>) => {
    if (name === "can") return { data: true, error: null };
    if (name === "reopen_payroll_run") {
      const claims = db.tables.reimbursement_claims.filter(
        (c) => c.payroll_run_id === args._run_id,
      );
      for (const c of claims) {
        c.status = "approved";
        c.payroll_run_id = null;
      }
      return { data: { claims_reversed: claims.length }, error: null };
    }
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  };
  return { supabase, userId: "usr-hr" };
}

/** Every insert into `table` is refused; everything else works. */
function refusingInserts(client: any, table: string) {
  return new Proxy(client, {
    get: (t, p) =>
      p === "from"
        ? (n: string) =>
            n === table
              ? {
                  insert: async () => ({
                    data: null,
                    error: { message: "insert refused" },
                  }),
                }
              : t.from(n)
        : t[p],
  });
}

let db: InMemoryTestDatabase;
beforeEach(() => {
  db = new InMemoryTestDatabase();
  currentAdmin = db.createClient();
  seed(db);
});

describe("reopen tells employees about reversed claims", () => {
  it("names the amount and says it moves to a later run", () => {
    expect(claimReversedMessage(1500)).toBe(
      "Your reimbursement of ₹1,500 will now be paid in a later payroll run.",
    );
  });

  it("reopens the run, moves the paid claim back and tells its employee once", async () => {
    const result = await payroll.reopenPayrollRunCore(
      { runId: RUN, reason: "Recalculate after a late correction" },
      contextFor(db),
    );

    expect(result).toEqual({ ok: true, needsRecalc: true, claimsReversed: 1 });
    expect(db.tables.reimbursement_claims[0].status).toBe("approved");
    expect(db.tables.notifications).toHaveLength(1);
    expect(db.tables.notifications[0]).toMatchObject({
      user_id: "usr-e1",
      type: "reimbursement_payment_reversed",
      message:
        "Your reimbursement of ₹1,500 will now be paid in a later payroll run.",
    });
  });

  it("a failed notice doesn't turn a finished reopen into an error", async () => {
    currentAdmin = refusingInserts(db.createClient(), "notifications");

    const result = await payroll.reopenPayrollRunCore(
      { runId: RUN, reason: "Recalculate after a late correction" },
      contextFor(db),
    );

    expect(result.ok).toBe(true);
    expect(result.claimsReversed).toBe(1);
    expect(db.tables.reimbursement_claims[0].status).toBe("approved");
    expect(db.tables.notifications).toHaveLength(0);
  });

  it("the bell links the new notices somewhere useful", () => {
    expect(NOTIFICATION_LINK.reimbursement_payment_reversed).toBe(
      "/reimbursements",
    );
    expect(NOTIFICATION_LINK.mfa_reset).toBe("/mfa");
  });
});
