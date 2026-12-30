# 0029: Payout and ledger integrity in the database

This ADR is a historical record. The original payout and general-ledger tables were removed because nothing in the application used them.

## Status

Superseded (tables dropped by `0078_drop_payouts_and_gl.sql`; replaced minimally by `0121_payment_batch_wiring.sql`)

## Historical summary

Migration `0051` added `payout_batches`, `payout_transactions`, `gl_journal_entries`, and `gl_journal_lines`. Migration `0058` added database checks requiring dual control on approved and disbursed batches, matching net pay and employee IDs, preventing duplicate active payouts per payslip, balancing journal lines on posting, and locking finalized records.

Nothing in the application UI or server functions called those tables. Migration `0078_drop_payouts_and_gl.sql` dropped all four tables, their triggers, and their functions.

## Current replacement

Migration `0121_payment_batch_wiring.sql` and `src/lib/payment-batch.server.ts` implement the minimal replacement:

- `payment_batches` records one row per successful bank sheet download for a payroll run (`payroll_run_id`, `status`, `employee_count`, `total_amount`, `created_by`, and cancellation audit fields).
- A partial unique index allows at most one `active` batch per payroll run, preventing concurrent duplicate downloads.
- A `CHECK` constraint requires cancellation reason, actor, and timestamp on cancelled batches.
- A trigger locks cancelled batches and keeps run ID, creator, counts, and totals immutable.
- `ON DELETE RESTRICT` blocks deleting a payroll run that has a payment batch.
- RLS is enabled with no browser policies; all reads and writes go through service-role server functions.
