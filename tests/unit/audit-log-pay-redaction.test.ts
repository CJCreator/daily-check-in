/**
 * Owner's choice (2026-12-10): salary amounts in the audit log show only to people with salary
 * access. Admins can open the audit log but see who changed pay, not the amounts.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import { REDACTED, isPayKey, redactPayAmounts } from "@/lib/audit-log";

const server = fs.readFileSync(
  path.join(import.meta.dir, "../../src/lib/audit-log.functions.ts"),
  "utf8",
);

describe("audit log pay amounts", () => {
  it("spots pay keys in camel and snake case, not look-alikes", () => {
    for (const k of [
      "newBaseSalary",
      "oldSalary",
      "base_salary",
      "netPay",
      "gross_pay",
      "ctc",
      "arrears",
      "tds",
      "deductions",
    ])
      expect(isPayKey(k)).toBe(true);
    for (const k of [
      "payrollRunId",
      "payslipId",
      "employeeId",
      "network",
      "count",
    ])
      expect(isPayKey(k)).toBe(false);
  });

  it("masks amounts in bulk and single salary rows but keeps who and when", () => {
    const bulk = {
      createdCount: 1,
      employeeIds: ["e1"],
      changes: [{ employeeId: "e1", oldSalary: 40000, newSalary: 45000 }],
    };
    expect(redactPayAmounts(bulk)).toEqual({
      createdCount: 1,
      employeeIds: ["e1"],
      changes: [{ employeeId: "e1", oldSalary: REDACTED, newSalary: REDACTED }],
    });
    expect(
      redactPayAmounts({ effectiveFrom: "2026-12-01", newBaseSalary: 50000 }),
    ).toEqual({ effectiveFrom: "2026-12-01", newBaseSalary: REDACTED });
  });

  it("the list and the export both check salary access before showing amounts", () => {
    const checks = server.match(
      /hasOrgPermission\(context\.supabase, "salary\.view"\)/g,
    );
    expect(checks?.length).toBe(2);
    expect(server).toMatch(
      /canSeePay\s*\?\s*safe\s*:\s*redactPayAmounts\(safe\)/,
    );
  });
});
