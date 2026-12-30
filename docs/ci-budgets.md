# CI Budgets and Performance Harness

This document defines the merge-blocking asset budgets and click-count action budgets enforced in continuous integration for CheckInDaily.

## Ownership

- **Owner**: Harness, Shell & Telemetry Engineer (Foundation Team)
- **Harness Script**: `scripts/check-budgets.ts`
- **CI Command**: `bun run test:budgets`

---

## 1. Asset & Bundle Budgets (Merge-Blocking)

Every production build (`bun run build`) puts client assets in `.vercel/output/static/assets` (or `.output/public/assets` with `NITRO_PRESET=node-server`). `bun run test:budgets` measures them and fails when a limit is passed or when there is no build to measure. The limits live in `PRODUCTION_BUDGETS` in the script:

| Metric                               | Budget     | Measured 2026-12-28 |
| ------------------------------------ | ---------- | ------------------- |
| **Initial JS** (root route's script) | ≤ 321 KB   | 316.4 KB            |
| **Other route and component chunks** | ≤ 180 KB   | 143.7 KB (AppShell) |
| **Supabase and other vendor chunks** | ≤ 450 KB   | 212.5 KB            |
| **Total JavaScript**                 | ≤ 2,200 KB | 2,004.1 KB          |
| **Total CSS**                        | ≤ 250 KB   | 87.6 KB             |

The initial JS limit started at 250 KB and was raised to 321 KB with the owner's approval on 2026-12-15.

Any PR that exceeds any merge-blocking threshold fails CI and cannot be merged without explicit architectural optimization or budget approval.

---

## 2. Tightening Per Slice

As the UX & Performance Overhaul proceeds through slices, budgets tighten to lock in performance gains:

1. **Slice 0 (Foundation)**:
   - Establish CI budget harness and baseline thresholds.
   - Non-blocking HealthGate and shell prefetching.
   - Asset optimization: replace 320 KB header image with 8 KB display-appropriate asset; add immutable HTTP cache headers.
2. **Slice 1 (Employee)**:
   - Home and Attendance: One-action check-in, remove secondary panels from initial bootstrap.
   - Tighten Home chunk target to ≤ 90 KB and Mark chunk target to ≤ 90 KB.
3. **Slice 2 (Approver)**:
   - Approvals batch-first queue with single-action deferred undo.
   - Approvals chunk budget ≤ 80 KB.
4. **Slice 3 (Report)**:
   - Full-month virtualized spreadsheet with URL state and atomic writes.
   - Report chunk budget ≤ 90 KB.
5. **Slice 4 (Payroll + HR)**:
   - Payroll wizard inline confirmation; statutory columns gated to server functions.
   - Directory and offboarding chunks ≤ 80 KB.

---

## 3. Click-Count Budgets & Attachment Points

Core user jobs must adhere to strict action-count ceilings. The following attachment points are measured across end-to-end user journeys:

| Job                                 | Maximum Allowed Actions                                                                | Target Surface                                                                                                 | Measurement Attachment Points / Selectors                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Check-in**                        | 1 action                                                                               | Home (Me block)                                                                                                | `[data-testid='quick-punch-today']`, `[data-testid='btn-start-day']`                                  |
| **Apply for leave**                 | ≤ 3 actions                                                                            | Home (Me block, `[data-testid='btn-apply-leave']`) opening the leave sheet                                     | Preset chips `[data-testid='leave-preset-chip']`, submit button `[data-testid='btn-submit-leave']`    |
| **Approve one request**             | 1 action (+ 5s Undo)                                                                   | Approvals Queue; Home Team block links in via `/approvals?request=<id>` (`[data-testid='btn-review-request']`) | Keyboard `A` or `[data-testid='btn-approve-single']`                                                  |
| **Fix missing attendance**          | ≤ 3 actions                                                                            | Attendance Calendar                                                                                            | Day cell `[data-testid='calendar-day-cell']`, code select `[data-testid='code-select']`               |
| **Complete a payroll run**          | ≤ 5 actions (excl. blockers)                                                           | Payroll Wizard                                                                                                 | Create draft `[data-testid='btn-create-draft']`, finalize `[data-testid='btn-finalize-run']`          |
| **Bulk mark unmarked team members** | ≤ 3 actions (open, select/confirm) with confirmation dialog listing who and which code | Home (Team block)                                                                                              | `[data-testid='btn-bulk-mark']`, `[data-testid='btn-confirm-bulk-mark']` (reason typed in the dialog) |
