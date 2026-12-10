/**
 * Owner's choice (2026-12-10): when Reopen draft moves a paid reimbursement back to approved,
 * the employee is told it will be paid in a later payroll run.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import { NOTIFICATION_LINK } from "@/lib/notifications";
import { claimReversedMessage } from "@/lib/reimbursements.server";

const server = fs.readFileSync(
  path.join(import.meta.dir, "../../src/lib/payroll.server.ts"),
  "utf8",
);
const core = server.slice(
  server.indexOf("export async function reopenPayrollRunCore"),
);

describe("reopen tells employees about reversed claims", () => {
  it("names the amount and says it moves to a later run", () => {
    expect(claimReversedMessage(1500)).toBe(
      "Your reimbursement of ₹1,500 will now be paid in a later payroll run.",
    );
  });

  it("reads the paid claims before the reopen clears their run link", () => {
    const read = core.indexOf("claimsPaidByRun(db, run.id)");
    const rpc = core.indexOf('"reopen_payroll_run"');
    const notice = core.indexOf("notifyClaimsReversed(db, paidClaims)");
    expect(read).toBeGreaterThan(-1);
    expect(rpc).toBeGreaterThan(read);
    expect(notice).toBeGreaterThan(rpc);
  });

  it("a failed notice doesn't turn a finished reopen into an error", () => {
    expect(core).toContain(
      'console.error("Could not notify reversed reimbursements:", e)',
    );
  });

  it("the bell links the new notices somewhere useful", () => {
    expect(NOTIFICATION_LINK.reimbursement_payment_reversed).toBe(
      "/reimbursements",
    );
    expect(NOTIFICATION_LINK.mfa_reset).toBe("/mfa");
  });
});
