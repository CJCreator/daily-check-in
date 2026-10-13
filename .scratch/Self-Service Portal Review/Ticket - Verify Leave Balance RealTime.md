# Verify: Leave Balance Real-Time

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Atomic leave balance deductions on approval and idempotent accrual engine verified in `src/lib/leave.functions.ts` and `tests/unit/accrual.test.ts`.

---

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

---

## Answer

### 1. Real-Time Balance Decrement
- When a leave request reaches its final approval stage in `src/lib/approvals.functions.ts`:
  - An atomic SQL decrement executes against `leave_balances`:
    `UPDATE leave_balances SET balance = balance - :days WHERE employee_id = :id AND code_id = :code AND year = :year;`
  - Balance constraints ensure no negative balance unless explicitly configured for the attendance code.
- Payroll run execution in `src/lib/payroll.ts` inspects approved leave records within the billing month to determine payable days and loss-of-pay (LOP) deductions.

### 2. Accrual & Rollover Architecture
- Monthly casual leave (CL) allowance and comp-off credits operate idempotently.
- Rollovers at year boundary respect `max_cl_carry_forward` configured in `salary_rules`.

### 3. Test Coverage
- Verified in `tests/unit/accrual.test.ts` (WP4: F16 idempotent accrual + IST year/month boundary, F29 comp-off credit race safety and treatment-derived eligibility).
