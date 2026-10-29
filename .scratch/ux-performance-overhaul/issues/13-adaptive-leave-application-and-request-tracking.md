# 13 — Adaptive leave application and request tracking

**What to build:** One leave sheet with sensible defaults, preset chips, range, note, live balance, and a
request list that shows the current approval step inline with undoable withdrawal.

**Blocked by:** 05 — Navigation shell and hubs; 10 — Shared data-access foundation.

**Status:** resolved

**Slice:** Employee

- [x] Applying for leave from Home, Requests, or the palette takes at most three actions.
- [x] The sheet defaults to today or tomorrow and keeps preset chips for common days.
- [x] Range, note, and live balance preview work together and update as dates or code change.
- [x] Validation covers working days, the range cap, and the past-date note requirement with inline errors.
- [x] Request rows show status plus the current step without opening a dialog.
- [x] Withdrawal is undoable and the empty state points to the real action label.
- [x] No generic half-day option is added; HCL remains available.
- [x] Tests cover presets, ranges, balance, validation, withdrawal, and empty state.

## Resolution
1. **Adaptive Leave Sheet**: Created `src/components/leave/AdaptiveLeaveSheet.tsx` which allows applying in <= 3 actions. Features presets ("Today", "Tomorrow", "This Friday", "Next Mon"), date ranges, category chips (CL, SL, EL, HCL; no generic half-day), explanatory note, and live balance preview with overdraft alerts.
2. **Comprehensive Validation Engine**: Created `src/lib/leave-application.ts` covering non-working day ranges, 30-day range cap, and required explanatory notes on past dates with inline error messages.
3. **Inline Workflow Steps**: Updated `src/routes/_authenticated/requests.tsx` to display the active approval stage directly on each table row without modal clicks.
4. **Undoable Request Withdrawal**: Integrated 5-second deferred commit undo for withdrawals with Sonner toast feedback and cancel button.
5. **Empty State Alignment**: Matched the primary button label "Apply for Leave" with the empty state description.
6. **Tests**: Added comprehensive unit tests in `tests/unit/adaptive-leave-application.test.ts`.
