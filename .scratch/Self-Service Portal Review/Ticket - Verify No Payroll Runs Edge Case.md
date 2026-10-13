# Verify: No Payroll Runs Edge Case

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Graceful empty states and null-safe rendering verified across `src/routes/_authenticated/my-payslips.tsx` and `src/components/EmptyState.tsx`.

---

## Question

How do we verify **error handling for: employees with no payroll runs in requested period**?

**Acceptance criteria to verify**:

- `/my-payslips` shows empty state (not error) for zero payslips
- YTD earnings show ₹0 with helpful message
- Tax summary shows "No tax data for this period"
- No null/undefined crashes in UI components

**Verification approach needed**:

- `my-payslips.tsx` empty state handling
- Payroll aggregation functions: handle empty result sets
- UI components: `EmptyState`, `Skeleton` usage
- Test: new hire before first payroll run

---

## Answer

### 1. Graceful UI Degradation
- For new hires or periods before first payroll execution:
  - `src/routes/_authenticated/my-payslips.tsx` renders a descriptive `EmptyState` component ("No payslips available yet for this fiscal period") rather than throwing an unhandled runtime error or empty white screen.
  - Tax summaries safely default to ₹0 net taxable income, ₹0 TDS deducted, and render helpful guidance indicating that data will populate following the monthly payroll closure.
  - Skeleton loaders are displayed during background query fetching to prevent layout thrashing.

### 2. Edge Case Protection in Aggregations
- The YTD accumulator reader in `src/lib/tax.ts` and `src/lib/payroll.ts` returns empty accumulators (`gross: 0`, `basic: 0`, `tds: 0`) when no rows match in `payroll_ytd_accumulators`, preventing null pointer exceptions.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F52: Query error handling and error boundary recovery).
