# Verify: YTD Leave & Tax Summary

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** YTD earnings, leave balance real-time tracking, and Form 16 / tax summary generator verified across migration 0050, `src/lib/tax.ts`, and `src/lib/payroll.ts`.

---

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

---

## Answer

### 1. Cumulative YTD Accumulator Engine (`0050_tax_computation_and_form16_engine.sql`)
- Table: `payroll_ytd_accumulators` maintains FY-level accumulators per employee:
  - Columns: `financial_year`, `cumulative_gross_pay`, `cumulative_basic_wage`, `cumulative_pf_deduction`, `cumulative_tds_deducted`, `months_processed`.
  - Atomically updated upon payroll finalization.
- **Tax & TDS Projection Engine (`src/lib/tax.ts`):**
  - Section 192 / Section 115BAC projection computes annualized estimated tax liability based on actual YTD earnings plus projected remaining months.
  - Supports New Regime (slabs from ₹4L to >₹24L, ₹75k standard deduction, 87A rebate up to ₹12L) and Old Regime (80C, 80D, 24b exemptions).

### 2. Real-Time Leave Balances
- `src/lib/leave.functions.ts` aggregates current balance across all attendance codes from `leave_balances` in real-time, reflecting pending and approved deductions immediately.

### 3. Test Coverage
- Verified in `tests/unit/tax.test.ts` (covering FY 2025-26 New/Old regime slabs, marginal relief, cess) and `tests/unit/accrual.test.ts`.
