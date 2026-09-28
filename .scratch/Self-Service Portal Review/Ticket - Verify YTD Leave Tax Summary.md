## Question

How do we verify that **employees can view YTD earnings, leave balances, and tax summaries**?

**Acceptance criteria to verify**:

- YTD earnings aggregate correctly from published payroll runs
- Leave balances reflect approved leave deductions in real-time
- Tax summary shows: taxable income, TDS deducted, exemptions, net tax liability
- Data consistent with payroll system of record (no drift)

**Verification approach needed**:

- Check aggregation logic in `payroll.functions.ts` / `leave-balance.functions.ts`
- Verify real-time calculation vs cached/materialized views
- Cross-reference with payroll run data and leave request events
- Edge case: mid-period joiners, offboarding employees
