# Wave 5: Attendance and leave rules

Goal: no hidden pay cuts, no stuck requests, and leave balances that match payroll.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first. This wave assumes `fix/urgent-leave-bugs` is merged, because the slot-aware conflict target is in place. CONTEXT.md defines the terms used here: Unconfirmed Day, Half-Day Leave, Leave Collision, Approval Sweep, Manager Attendance Override, Optional Holiday, Work Session and Resolve on Behalf.

## 1. Unconfirmed Day instead of a silent half-day

- Deliver:
  - An auto-checked-out session sets `is_missing_punch`, and the day becomes Unconfirmed instead of INC.
  - The employee and manager are both notified.
  - Payroll refuses to finalise while any Unconfirmed Day is still open in the period, and lists them.
- Files:
  - `src/lib/worktime.server.ts`
  - `src/lib/payroll.server.ts`
  - `src/lib/unconfirmed-day.functions.ts`
  - `src/features/approvals/components/UnconfirmedDaysSection.tsx`
  - `src/routes/_authenticated/approvals.tsx`
  - `drizzle/migrations/0132_unconfirmed_day.sql`
  - `tests/unit/unconfirmed-day.test.ts`
- Check: `bun test tests/unit/unconfirmed-day.test.ts && bun run typecheck`
- Difficulty: hard

## 2. Stuck approvals go to HR, and HR can Resolve on Behalf

- Deliver:
  - The Approval Sweep escalates a final-stage request to HR Admin after the timeout, instead of leaving it stuck.
  - Approvers who have left are skipped immediately.
  - The skip-level manager is checked for being active.
  - The approvals inbox gets a "Resolve on behalf" action that requires a reason, is audited, and is wired to `forceResolveLeaveRequest`.
- Files:
  - `src/lib/chain-flow.server.ts`
  - `src/lib/leave-approval.server.ts`
  - `src/lib/approvals.functions.ts`
  - `src/features/approvals/components/ResolveOnBehalfDialog.tsx`
  - `src/routes/_authenticated/approvals.tsx`
  - `drizzle/migrations/0133_final_stage_escalation.sql`
  - `tests/unit/final-stage-escalation.test.ts`
- Check: `bun test tests/unit/final-stage-escalation.test.ts && bun test tests/unit/chain-flow-hr-escalation.test.ts`
- Difficulty: hard

## 3. Correction window: allowed during the draft, with a recalculation flag

- Deliver:
  - Overrides on a period whose payroll run is still a draft are allowed, and they mark that run "needs recalculation". The run's screen shows a warning until it is recalculated.
  - Finalised and published periods stay locked.
  - `supersedeLeaveRequest` checks the payroll lock.
  - ADR 0014 is amended to match.
- Files:
  - `src/lib/attendance-correction.server.ts`
  - `src/features/payroll/components/RecalcBanner.tsx`
  - `docs/adr/0014-past-attendance-lockout-and-lop.md`
  - `drizzle/migrations/0134_run_needs_recalc.sql`
  - `tests/unit/correction-window.test.ts`
- Check: `bun test tests/unit/correction-window.test.ts && bun run typecheck`
- Difficulty: routine

## 4. Half-Day Leave costs 0.5, and balance maths is correct

- Deliver:
  - The balance check, the debit, and the database function `leave_code_weight` all charge 0.5 for a half-day slot.
  - Pending requests are counted per slot and exclude the request's own dates.
  - Lookups by day handle two half-day rows instead of assuming one.
  - First-time balance creation is safe under races.
  - Leave requests dated before the employee's join date are refused on the server.
- Files:
  - `src/lib/approvals.functions.ts`
  - `src/lib/leave-approval.server.ts`
  - `src/lib/leave-balance.server.ts`
  - `src/lib/worktime.functions.ts`
  - `drizzle/migrations/0135_half_day_weight.sql`
  - `tests/unit/half-day-balance.test.ts`
- Check: `bun test tests/unit/half-day-balance.test.ts && bun test tests/unit/leave-balance.test.ts`
- Difficulty: hard

## 5. Leave rules: optional holiday code, join date, new holidays, carry-forward

- Deliver:
  - Optional holiday claims use only the code HR designates. Claims are refused until one is set, with no silent fallback to CL.
  - The leave sheet's date picker is limited to dates between the join date and the exit date. The server-side block is in item 4.
  - Saving a holiday lists any approved leave on that date for HR to resolve.
  - The carry-forward recalculates when December leave changes after rollover.
- Files:
  - `src/lib/holidays.functions.ts`
  - `src/lib/leave-balance.server.ts`
  - `src/components/leave/LeaveRequestSheet.tsx`
  - `src/features/holidays/`
  - `tests/unit/leave-rules.test.ts`
- Check: `bun test tests/unit/leave-rules.test.ts && bun run typecheck`
- Difficulty: routine

## 6. Work Clock leave collision and one session a day

- Deliver:
  - Work Clock check-in on a day with approved leave uses the same confirm-and-cancel flow as Start Day.
  - Clearing today's attendance also closes the open session.
  - ADR 0027 is amended to say one Work Session per day.
- Files:
  - `src/lib/worktime.functions.ts`
  - `src/lib/approvals.functions.ts`
  - `docs/adr/0027-granular-timekeeping-punch-sequence.md`
  - `tests/unit/work-clock-collision.test.ts`
- Check: `bun test tests/unit/work-clock-collision.test.ts && bun run typecheck`
- Difficulty: routine
