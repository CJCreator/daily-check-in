# Batch-implement accepted fixes

Type: task
Status: closed
Blocked by: 11, 12, 13, 14

## Question

Umbrella gate for the fix sweep (superseded body — execution is organized into the four severity-batch tickets). Confirm every batch ticket is resolved, then run the final whole-effort verification: full test suite, typecheck, production build, and a CONTEXT.md convention pass over all touched UI (verb-matched feedback symmetry, StatusChip usage, Operational Timezone). Close this ticket only when the destination's fix half is fully landed.

## Answer

All four severity-batch tickets have been implemented, tested, and closed:

1. **Ticket 11 (Batch 1 — HIGH Severity)**: Closed.
   - Fixed ledger deduction on approval with auto-retry on concurrency conflicts.
   - Cleared offboarding dangling records with pending-status query and proper withdrawal sync.
   - Implemented attendance supersede semantics in 1-tap punch and manager quick-mark.
   - Verified via `tests/unit/batch1-high-severity.test.ts` (4/4 passed).

2. **Ticket 12 (Batch 2 — Policies & Leave Engine)**: Closed.
   - Enforced managerial oversight by disallowing TL-only approval chains.
   - Hard clearance gate & pending leave on/before LWD block in F&F settlement.
   - HR force-resolve affordance for orphaned leaves.
   - Full leave rules engine with automated monthly accrual cron (`/api/public/cron/leave-accrual`).
   - Leave balance checks in requests and payroll calculation.
   - Verified via `tests/unit/batch2-policies-leave-engine.test.ts` (9/9 passed).

3. **Ticket 13 (Batch 3 — MEDIUMs and Features)**: Closed.
   - CAS decision concurrency guard on leave requests.
   - Pre-existing attendance check before leave submission.
   - Partial success semantics on batch decision.
   - Actor-role attribution in approval history.
   - IST `getTodayInIst()` used universally.
   - `calculated_at` freshness timestamp in `payroll_runs` via migration `0032_payroll_run_freshness.sql`.
   - Run overlap guard on payroll creation.
   - F&F settlement lifecycle state machine.
   - Holiday modifications blocked when falling within locked payroll periods.
   - Display aliases resolved and consumed in sidebar/cockpit.
   - Comp-off accrual on holiday/weekend check-ins.
   - Persona Switcher on Home page.
   - Optional holidays claim flow.
   - Verified via `tests/unit/batch3-mediums-features.test.ts` (9/9 passed).

4. **Ticket 14 (Batch 4 — LOWs and Cleanup)**: Closed.
   - Cron telemetry separation: manual sweeps recorded under `approval_timeouts_manual`.
   - Single-source navigation reachability derived from `getNavForRole`.
   - Resend invitation affordance in onboarding and employee dialogs.
   - Cleaned dead legacy file `HomeHero.tsx`.
   - Verified via `tests/unit/batch4-lows-cleanup.test.ts` (7/7 passed).

### Final Verification Sweep:

- **Test Suite**: 130 tests passing across 21 test files (0 failures).
- **TypeScript**: `bunx tsc --noEmit` completed with 0 errors.
- **Production Bundle**: `bun run build` built successfully in 1.91s.
- **UI Conventions**: Verb-matched feedback symmetry (Sonner toast notifications on all operations), StatusChip standard styling, and Operational Timezone (IST) observed.
