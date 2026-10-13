# Issue 01: Run Summary & FY Aggregation

> **Label:** `wayfinder:task`  
> **Parent:** Payroll Reporting & Analytics - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Implemented in `src/lib/payroll-reports.ts` (`generatePayrollRunSummary`) aggregating gross components, basic wage, deductions, employer contributions, and Indian Financial Year derivation (April-March).

---

## Context & Objectives

Every finalized payroll run must produce an immutable, audit-grade financial summary encompassing:
1. Headcount of paid employees in the period.
2. Gross earnings component breakdown: Basic Wage, House Rent Allowance (HRA), Special Allowance, and Gross Pay.
3. Statutory deduction totals: PF employee share, ESI employee share, Karnataka Professional Tax, and TDS.
4. Employer statutory liability: Employer PF (12% of basic wage) and Employer ESI (3.25% of gross pay for eligible staff).
5. Cost to Company (CTC) total: Gross Pay + Employer PF + Employer ESI.
6. Indian Financial Year (FY) tagging: Periods from April (month 04) to March (month 03) map to `YYYY-(YYYY+1)` format (e.g., April 2026 -> `2026-2027`, February 2026 -> `2025-2026`).

---

## Technical Implementation & Verification

- **Module:** `src/lib/payroll-reports.ts`
- **Function:** `generatePayrollRunSummary`
- **Server Wrapper:** `exportPayrollRunSummaryFn` in `src/lib/payroll-reports.functions.ts` protected by `requireHr`.
- **Test Coverage:** `tests/unit/payroll-reports.test.ts` verifying FY boundary mapping, CTC derivation, and component rounding.
