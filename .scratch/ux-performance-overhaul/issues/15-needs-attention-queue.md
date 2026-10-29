# 15 — Needs attention queue

**What to build:** One approver Home queue that combines pending approvals with unmarked direct reports and
offers inline bulk attendance fixes.

**Blocked by:** 11 — Home Start/End day and bootstrap; 13 — Adaptive leave application and request tracking.

**Status:** resolved

**Slice:** Approver

- [x] The queue shows pending approvals and today's unmarked direct reports with counts.
- [x] Selected unmarked reports can be marked Present in one batch; exceptions use a per-person code picker.
- [x] Coverage conflicts and attached notes are flagged before any batch action.
- [x] Overflow links to the full Approvals screen instead of dead text.
- [x] The empty state says all is caught up and explains what will appear here.
- [x] Team and hierarchy scoping prevents cross-team visibility.
- [x] Tests cover bulk marking, conflict flags, overflow, and empty state.

## Resolution
1. Created `src/components/home/NeedsAttentionQueue.tsx` providing a unified approver attention hub:
   - Summary badges with counts for pending approvals and today's unmarked direct reports.
   - Pending approvals list with coverage conflict indicator (`hasCoverageConflict`), attached note badge (`request.note`), and overflow link (`+{count} more in Approvals`) to `/approvals`.
   - Today's unmarked direct reports section with 1-click batch action to mark "Present" and a per-person override code picker.
   - Team and hierarchy scoping based on `manager_teams` and `teams.lead_employee_id` (or organization-wide for HR Admin), preventing cross-team visibility leakage.
   - Comprehensive empty state ("All caught up") when all queues are clear.
2. Integrated `NeedsAttentionQueue` in `src/routes/_authenticated/home.tsx`.
3. Created unit test suite in `tests/unit/needs-attention-queue.test.ts` covering empty states, conflict/note flags, overflow, bulk marking, and hierarchy scoping.
