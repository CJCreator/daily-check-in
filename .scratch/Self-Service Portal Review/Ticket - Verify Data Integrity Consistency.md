## Question

How do we verify **data integrity: self-service data consistency with payroll system of record**?

**Acceptance criteria to verify**:

- Payslip data in portal = payslip data in payroll runs (no transformation loss)
- Leave balances in portal = sum of approved leave requests - accruals
- Tax info in portal = tax calculations from published payroll runs
- No stale/cached data shown when source of record updates

**Verification approach needed**:

- Compare `payslips` table vs `payroll_runs` + `payroll_run_items`
- Compare `leave_balances` (or computed) vs `leave_requests` (approved) + accrual cron
- Check for materialized views, caches, or denormalized columns that could drift
- Verify real-time computation vs scheduled refresh (cron jobs)
- Audit: `leave-accrual` cron, `leave-rollover` cron, payroll publish flow
