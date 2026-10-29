# 25 — Offboarding flow

**What to build:** An offboarding sequence that computes F&F before clearance, previews impact before the
final lock, and keeps the existing documents and hard gate.

**Blocked by:** 24 — Directory search and offboarding picker.

**Status:** resolved

**Slice:** Payroll + HR

- [x] Clearance is available only after F&F is computed; the empty-checklist state is gone.
- [x] The impact preview lists open leave, pending requests, and access termination before finalizing.
- [x] Finalize and Lock remains a hard gate with unambiguous irreversible copy.
- [x] F&F statement, relieving letter, and no-dues certificate are unchanged.
- [x] Separation Pack downloads still work after finalization.
- [x] Tests cover ordering, preview, lock, and documents.

## Resolution
- Enforced offboarding sequence in `employees_.offboarding.tsx`: Clearance button is disabled until F&F draft is computed (`isFnfComputed`), with tooltip guidance ("Compute F&F first").
- Implemented `openClearanceInspector` to auto-fetch draft checkpoints if not loaded, eliminating empty-checklist modal states and showing an informative empty state when no checkpoints are cataloged.
- Added an Impact Preview dialog prior to Finalize & Lock displaying departing employee, Last Working Day, encashable leave days/payout, notice shortfall, clearance asset deductions, and immediate access cutoff notice.
- Added an explicit, hard irreversible confirmation gate before settlement lock (`finalizeMutation`).
- Preserved F&F statement, relieving letter, and no dues certificate PDF download actions.
- Created `tests/unit/offboarding-flow-sequence.test.ts` (5 passing tests).
