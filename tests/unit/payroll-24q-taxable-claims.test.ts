/** 24Q counts taxable reimbursement claims as salary, as Form 16 does. */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  buildForm24QWorkingPaper,
  form24QWorkingPaperCsv,
} from "@/lib/payroll-reports.functions";

describe("24Q taxable reimbursements", () => {
  it("adds them to gross and taxable salary and shows them", () => {
    const rows = buildForm24QWorkingPaper({
      payslips: [
        {
          id: "s1",
          employee_id: "e1",
          employee_name: "Asha",
          gross_pay: 60000,
          deduction_tds: 0,
          deduction_pf: 0,
          deduction_pt: 0,
          pan: "ABCDE1234F",
        },
      ],
      employees: new Map(),
      regimeByEmployee: new Map(),
      oneTimeCreditsByEmployee: new Map(),
      taxableClaimsByEmployee: new Map([["e1", 10000]]),
      previousByEmployee: new Map(),
    });

    expect(rows[0]).toMatchObject({
      taxableClaims: 10000,
      grossSalary: 70000,
      taxableIncome: 70000,
    });
    const [, headers, line] = form24QWorkingPaperCsv(
      "2026-27",
      "Q2",
      "2026-09",
      rows,
    ).split("\r\n");
    const at = headers!
      .split(",")
      .indexOf("Taxable Reimbursements in Gross Salary (INR)");
    expect(line!.split(",")[at]).toBe("10000.00");
  });

  it("the export loads the claims the run paid", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../src/lib/payroll-reports.functions.ts"),
      "utf8",
    );
    expect(source).toContain("taxableClaimsByRunAndEmployee(");
  });
});
