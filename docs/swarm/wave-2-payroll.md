# Wave 2: Payroll money-out and statutory calculations

Goal: pay the right people the right amount exactly once.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first. CONTEXT.md defines the terms used here: Payment Batch, Payroll Adjustment, One-Time Earning, Owner Override, ESI Contribution Period, Overtime Allowance and Professional Tax.

## 1. Payment Batch: never pay twice, never pay into "N/A"

- Deliver:
  - The bank sheet is refused, with a list of names, when any included employee lacks bank details. "N/A" rows and zero-pay rows are gone.
  - Each download is recorded as a Payment Batch in the existing payout and ledger tables (ADR 0029).
  - A second batch for the same run is blocked unless the first one is cancelled with a reason.
- Files:
  - `src/features/payroll/helpers.ts`
  - `src/lib/exportPayrollXlsx.functions.ts`
  - `src/lib/payment-batch.server.ts`
  - `src/features/payroll/components/`
  - `drizzle/migrations/0121_payment_batch_wiring.sql`
  - `tests/unit/payment-batch.test.ts`
- Check: `bun test tests/unit/payment-batch.test.ts && bun run typecheck`
- Difficulty: hard

## 2. One-Time Earnings and Payroll Adjustments

- Deliver:
  - HR can add bonus, arrears, incentive and adjustment lines to a draft run. Each line is a credit or a deduction and carries a reason.
  - The lines appear on the payslip and in the register. Credits are taxable and flow into the TDS projection.
  - A Payroll Adjustment raised against a published run lands in the next draft run.
- Files:
  - `src/lib/payroll.ts`
  - `src/lib/payroll.server.ts`
  - `src/lib/payroll-lines.server.ts`
  - `src/lib/tax-payroll.server.ts`
  - `src/lib/payroll-reports.ts`
  - `src/features/payroll/`
  - `drizzle/migrations/0122_one_time_earnings.sql`
  - `tests/unit/one-time-earnings.test.ts`
- Check: `bun test tests/unit/one-time-earnings.test.ts && bun run typecheck`
- Needs: item 1 (shared `src/features/payroll/`)
- Difficulty: hard

## 3. Owner Override and Admin confirm-only access

- Deliver:
  - A designated owner can publish a run they prepared. This is recorded as a high-severity audit event, and the database guard in migration 0082 allows it only for that flagged owner.
  - Admin can open `/payroll-runs` and `/employees/offboarding` in confirm-only mode: the confirm and publish buttons show, the edit controls don't.
- Files:
  - `src/lib/payroll.server.ts`
  - `src/lib/permissions.ts`
  - `src/lib/nav.ts`
  - `src/routes/_authenticated/payroll-runs.tsx`
  - `src/routes/_authenticated/employees_.offboarding.tsx`
  - `drizzle/migrations/0123_owner_override.sql`
  - `tests/unit/owner-override.test.ts`
- Check: `bun test tests/unit/owner-override.test.ts && bun run typecheck`
- Needs: item 2 (shared `payroll.server.ts`)
- Difficulty: hard

## 4. Statutory calculation fixes

- Deliver:
  - ESI is decided from the contractual wage, fixed for each ESI Contribution Period.
  - When deductions exceed gross, each component is capped so that the stored PF, ESI, PT and TDS equal what was actually deducted.
  - Saved overtime and night-shift settings are copied into the run snapshot.
  - PT slab matching has no gap for paise.
  - PT reduces taxable income under the old regime, and Form 16 shows it.
  - Employer NPS is capped at 10% under the old regime and 14% under the new regime.
  - The hard-coded year 2026 is removed.
  - Employer PF in total cost to company respects the wage ceiling.
- Files:
  - `src/lib/payroll.ts`
  - `src/lib/payroll.server.ts`
  - `src/lib/tax.ts`
  - `src/lib/form16.ts`
  - `src/lib/payroll-reports.ts`
  - `tests/unit/statutory-calc-fixes.test.ts`
- Check: `bun test tests/unit/statutory-calc-fixes.test.ts && bun test tests/unit && bun run typecheck`
- Needs: item 2 (shared `payroll.ts`)
- Difficulty: hard

## 5. Overtime is paid only when a manager approves it

- Deliver:
  - Hours over the threshold become pending overtime, and a manager approves or rejects them from the approvals inbox.
  - The payroll run pays approved hours only.
  - Sessions that were checked out automatically never produce overtime.
- Files:
  - `src/lib/worktime.ts`
  - `src/lib/payroll.server.ts`
  - `src/lib/overtime-approval.server.ts`
  - `src/features/approvals/components/OvertimeSection.tsx`
  - `src/routes/_authenticated/approvals.tsx`
  - `drizzle/migrations/0124_overtime_approval.sql`
  - `tests/unit/overtime-approval.test.ts`
- Check: `bun test tests/unit/overtime-approval.test.ts && bun run typecheck`
- Needs: item 4 (the run reads approved overtime)
- Difficulty: hard

## 6. Professional Tax by work-location state

- Deliver:
  - PT slabs are attached to a state.
  - Each employee's PT follows the state of their work location.
  - The PT return export is produced per state, with no hard-coded Karnataka labels.
- Files:
  - `src/lib/professional-tax.ts`
  - `src/lib/payroll.ts`
  - `src/lib/payroll-reports.functions.ts`
  - `src/features/payroll/hooks/usePayrollExports.ts`
  - `src/features/locations/`
  - `src/features/salary-rules/`
  - `drizzle/migrations/0125_pt_by_state.sql`
  - `tests/unit/pt-by-state.test.ts`
- Check: `bun test tests/unit/pt-by-state.test.ts && bun run typecheck`
- Needs: item 4 (`payroll.ts` calls the new PT module)
- Difficulty: hard
