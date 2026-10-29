# 21 — Payroll flow

**What to build:** A payroll run that calculates on creation, resolves blockers inline, finalizes with one
inline confirmation, retains the typed publish gate, and can delete a draft run.

**Blocked by:** 05 — Navigation shell and hubs; 10 — Shared data-access foundation.

**Status:** resolved

**Slice:** Payroll + HR

- [x] Creating a draft produces a calculated run without a separate calculate action.
- [x] Blockers resolve inline with clear counts and impact.
- [x] Finalize uses an inline confirmation with totals; publish still requires typing `PUBLISH`.
- [x] A draft run can be deleted with confirmation, and duplicate-run messaging links to it.
- [x] A complete run takes at most five actions, excluding blocker resolution.
- [x] Exports and payroll formulas are unchanged.
- [x] Tests cover draft, auto-calculation, finalize, publish, and delete.

## Resolution
1. In `src/routes/_authenticated/payroll-runs.tsx`:
   - Updated `createRun` mutation to automatically invoke `calculatePayrollRun` immediately upon draft creation, achieving calculated state in 1 action.
   - Preserved inline blocker resolution panel with counts, status chips, and direct resolution triggers (override salary, record loss of pay).
   - Added Finalize Confirmation Modal showing period, scope, employee count, gross total, deductions, and net reimbursable amount before finalizing.
   - Maintained typed `PUBLISH` confirmation modal gate for final publication.
   - Implemented `deletePayrollRun` in `src/lib/payroll.functions.ts` and `src/lib/payroll-run.ts` with draft-only lifecycle assertion and audit logging. Added Delete Draft Run confirmation dialog in UI.
   - Added direct navigation button to conflicting draft run in duplicate pay-period warnings.
2. Verified in unit tests: `tests/unit/payroll-flow-actions.test.ts`.
