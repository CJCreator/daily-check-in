## Question

How do we verify **leave balances update immediately after approval and payroll deduction**?

**Acceptance criteria to verify**:

- Leave request approval → balance decrements in real-time (no cron delay)
- Payroll run publishes → leave deductions reflected in payslip and balance
- Leave rollover/accrual cron runs → balances update correctly
- No negative balances (policy enforcement)
- Concurrent approvals don't cause race conditions (row locking?)

**Verification approach needed**:

- `leave-balance.functions.ts` / `leave-balance.server.ts` computation
- Trigger or function on `leave_request_events` (approval action)
- Payroll publish flow: `payroll.functions.ts` deduction logic
- Cron: `leave-accrual.ts`, `leave-rollover.ts`
- Concurrency test: simultaneous approvals for same employee
