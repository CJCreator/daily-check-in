# Issue 02: Variance and Anomaly Detection

> **Label:** `wayfinder:task`  
> **Parent:** Payroll Reporting & Analytics - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Implemented deterministic period-over-period variance metrics and anomaly rule evaluations in `src/lib/payroll-reports.ts` (`calculatePayrollVariance`).

---

## Context & Objectives

To prevent payroll calculation errors, ghost payouts, or unexpected cost surges, the reporting subsystem must evaluate month-over-month variances between the current run and prior run:
1. **Variance Metrics:**
   - Absolute delta and percentage change in Gross Remuneration.
   - Absolute delta and percentage change in Net Remuneration.
   - Headcount delta and percentage change.
   - Shifts in PF and TDS deduction totals.
2. **Deterministic Anomaly Rules:**
   - **Remuneration Swing:** Flag when Gross remuneration shifts by $> 15\%$ compared to the previous month.
   - **Headcount Swing:** Flag when employee headcount changes by $> 5$ employees.
   - **TDS Anomaly:** Flag when total TDS deducted is ₹0 despite total gross payroll exceeding ₹10,00,000.

---

## Technical Implementation & Verification

- **Module:** `src/lib/payroll-reports.ts`
- **Function:** `calculatePayrollVariance`
- **Test Coverage:** `tests/unit/payroll-reports.test.ts` verifying delta calculations and threshold triggering without false positives.
