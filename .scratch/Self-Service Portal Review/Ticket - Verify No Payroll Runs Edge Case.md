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
