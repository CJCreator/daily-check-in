# Verify: Data Integrity & Consistency

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Composite primary keys, foreign key cascades, and real-time accumulator sync verified across migrations 0048, 0050, and `src/lib/payroll.ts`.

---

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

---

## Answer

### 1. Database Integrity Mechanisms
- **Composite Key Constraints:** `leave_balances` enforces composite uniqueness on `(employee_id, code_id, year)` preventing duplicate balance rows.
- **Foreign Key Cascades:** `payslips` links directly to `payroll_runs(id)` and `employees(id)`. Deleting an in-progress draft cascade-cleans child records, whereas finalized runs are locked.
- **Accumulator Sync (`0050_tax_computation_and_form16_engine.sql`):** Table `payroll_ytd_accumulators` updates atomically upon payroll finalization.

### 2. Single Source of Truth
- `src/lib/payroll.ts` is the single mathematical engine shared between payroll run execution, preview dialogs, and individual payslip generation. Payslips store serialized snapshots (`rule_snapshot`) ensuring historical payslips never drift if global rules change later.

### 3. Test Coverage
- Unit tested in `tests/unit/payroll.test.ts` and `tests/unit/accrual.test.ts` verifying zero calculation discrepancy between monthly run math and generated individual payslip lines.
