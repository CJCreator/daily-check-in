import { describe, expect, it } from "bun:test";
import {
  generatePayrollJournalEntry,
  validateJournalEntryBalance,
  type PayslipSummaryInput,
} from "@/lib/gl";

describe("Double-Entry General Ledger (GL) Interface", () => {
  const payslips: PayslipSummaryInput[] = [
    {
      id: "ps-1",
      employee_id: "emp-1",
      employee_name: "Alice",
      gross_pay: 100000,
      basic_wage: 50000,
      net_pay: 85300,
      deduction_pf: 6000, // 12% of 50k
      deduction_esi: 0, // gross > 21k
      deduction_pt: 200,
      deduction_tds: 8000,
      deduction_other: 500,
    },
    {
      id: "ps-2",
      employee_id: "emp-2",
      employee_name: "Bob",
      gross_pay: 20000,
      basic_wage: 10000,
      net_pay: 18450,
      deduction_pf: 1200, // 12% of 10k
      deduction_esi: 150, // 0.75% of 20k
      deduction_pt: 200,
      deduction_tds: 0,
      deduction_other: 0,
    },
  ];

  it("generates an accounting journal entry where Total Debits equal Total Credits", () => {
    const journal = generatePayrollJournalEntry({
      payrollRunId: "run-001",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      payslips,
    });

    expect(journal.isBalanced).toBe(true);
    expect(journal.totalDebit).toBe(journal.totalCredit);
    expect(journal.totalDebit).toBeGreaterThan(0);

    const validation = validateJournalEntryBalance(journal);
    expect(validation.balanced).toBe(true);
    expect(validation.difference).toBe(0);
  });

  it("includes employer contributions in debits and credit liabilities", () => {
    const journal = generatePayrollJournalEntry({
      payrollRunId: "run-001",
      periodStart: "2026-04-01",
      periodEnd: "2026-04-30",
      payslips,
    });

    // Check lines
    const grossExpense = journal.lines.find(
      (l) => l.accountCode === "5001-SALARY-EXPENSE",
    );
    expect(grossExpense?.amount).toBe(120000); // 100k + 20k

    const employerPfDebit = journal.lines.find(
      (l) => l.accountCode === "5002-EMPLOYER-PF-EXPENSE",
    );
    expect(employerPfDebit).toBeDefined();

    const netPayableCredit = journal.lines.find(
      (l) => l.accountCode === "2001-NET-SALARIES-PAYABLE",
    );
    expect(netPayableCredit?.amount).toBe(103750); // 85300 + 18450
  });
});
