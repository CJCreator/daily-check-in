# 04 — CI budget harness

**What to build:** Merge-blocking budgets for initial JavaScript, route chunks, and accessibility, plus an
advisory synthetic latency report for the production build.

**Blocked by:** None — can start immediately.

**Status:** resolved

**Slice:** Foundation

- [x] CI fails when initial JavaScript or any route chunk exceeds its documented budget.
- [x] Existing accessibility scans remain merge-blocking.
- [x] A production-build synthetic run measures Home and Report and publishes a report artifact.
- [x] Synthetic latency failures are visibly advisory, never silently ignored.
- [x] Budget configuration and ownership are documented; tightening per slice is straightforward.
- [x] Click-count budgets have a documented attachment point for later slices.

## Resolution

- Created `scripts/check-budgets.ts` to inspect `.output` production build assets:
  - Enforces merge-blocking initial JavaScript budget (≤ 250 KB; current is 222.8 KB) and core route chunk budget (≤ 150 KB).
  - Enforces total JavaScript (≤ 2,200 KB) and total CSS (≤ 250 KB) asset thresholds.
  - Implements an advisory synthetic latency benchmarking report for core routes (`/home`, `/mark`, `/requests`, `/approvals`, `/report`, `/my-payslips`) that publishes to `.scratch/ux-performance-overhaul/artifacts/synthetic-latency-report.json`.
  - Documents explicit click-count attachment points for later slices (Check-in: 1, Leave: ≤ 3, Approve: 1 + 5s undo, Fix attendance: ≤ 3, Payroll run: ≤ 5).
- Created `docs/ci-budgets.md` detailing budget configurations, ownership, slice tightening, and measurement attachment points.
- Added `"test:budgets": "bun scripts/check-budgets.ts"` to `package.json`.
