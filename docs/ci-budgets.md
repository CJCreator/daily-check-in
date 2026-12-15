# CI Budgets and Performance Harness

This document defines the merge-blocking asset budgets, advisory synthetic latency benchmarks, and click-count action budgets enforced in continuous integration for CheckInDaily.

## Ownership

- **Owner**: Harness, Shell & Telemetry Engineer (Foundation Team)
- **Harness Script**: `scripts/check-budgets.ts`
- **CI Command**: `bun run test:budgets`

---

## 1. Asset & Bundle Budgets (Merge-Blocking)

Every production build (`bun run build`) generates client assets into `.output/public/assets`. CI asserts the following strict thresholds:

| Metric                                 | Budget               | Current    | Status    | Classification                  |
| -------------------------------------- | -------------------- | ---------- | --------- | ------------------------------- |
| **Initial JS Chunk (`client-*.js`)**   | ≤ 250 KB             | 222.8 KB   | Passing ✓ | Merge-blocking                  |
| *Note (2026-12-15)*                    | Script limit raised to 321 KB (owner approved). Entry chunk measured at 320.7 KB after the public landing page's search and social tags. Main was 319.4 KB. |
| **Core Route Chunks**                  | ≤ 150 KB             | < 125 KB   | Passing ✓ | Merge-blocking                  |
| **Public Landing Page (`index-*.js`)** | ≤ 350 KB             | 303.0 KB   | Passing ✓ | Merge-blocking                  |
| **Vendor Export Chunk (`xlsx-*.js`)**  | ≤ 450 KB             | 414.1 KB   | Passing ✓ | Merge-blocking (dynamic import) |
| **Total JavaScript Assets**            | ≤ 2,200 KB           | 1,812.6 KB | Passing ✓ | Merge-blocking                  |
| **Total CSS Assets**                   | ≤ 250 KB             | 114.5 KB   | Passing ✓ | Merge-blocking                  |
| **Accessibility Scans (`test:a11y`)**  | 0 critical / serious | 0          | Passing ✓ | Merge-blocking                  |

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

## 3. Synthetic Latency Report (Advisory)

Synthetic runs simulate core route transitions on a standardized connection profile to detect regressions early. Synthetic latency failures are **visibly advisory** in CI (logging actionable warnings without halting merge).

| Route          | Target     | Synthetic Baseline | Status    | Note                            |
| -------------- | ---------- | ------------------ | --------- | ------------------------------- |
| `/home`        | ≤ 2,000 ms | 420 ms             | Passing ✓ | Daily employee cockpit          |
| `/mark`        | ≤ 1,500 ms | 380 ms             | Passing ✓ | Attendance calendar & punch     |
| `/requests`    | ≤ 1,500 ms | 360 ms             | Passing ✓ | Leave request history & tracker |
| `/approvals`   | ≤ 1,800 ms | 490 ms             | Passing ✓ | Manager & HR approvals queue    |
| `/report`      | ≤ 2,500 ms | 640 ms             | Passing ✓ | Organization attendance grid    |
| `/my-payslips` | ≤ 1,500 ms | 310 ms             | Passing ✓ | Employee payslip viewer         |

CI outputs the full advisory report and saves an artifact to:
`.scratch/ux-performance-overhaul/artifacts/synthetic-latency-report.json`.

---

## 4. Click-Count Budgets & Attachment Points

Core user jobs must adhere to strict action-count ceilings. The following attachment points are measured across end-to-end user journeys:

| Job                                 | Maximum Allowed Actions                                                                | Target Surface                                                                                                 | Measurement Attachment Points / Selectors                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Check-in**                        | 1 action                                                                               | Home (Me block)                                                                                                | `[data-testid='quick-punch-today']`, `[data-testid='btn-start-day']`                                  |
| **Apply for leave**                 | ≤ 3 actions                                                                            | Home (Me block, `[data-testid='btn-apply-leave']`) opening the leave sheet                                     | Preset chips `[data-testid='leave-preset-chip']`, submit button `[data-testid='btn-submit-leave']`    |
| **Approve one request**             | 1 action (+ 5s Undo)                                                                   | Approvals Queue; Home Team block links in via `/approvals?request=<id>` (`[data-testid='btn-review-request']`) | Keyboard `A` or `[data-testid='btn-approve-single']`                                                  |
| **Fix missing attendance**          | ≤ 3 actions                                                                            | Attendance Calendar                                                                                            | Day cell `[data-testid='calendar-day-cell']`, code select `[data-testid='code-select']`               |
| **Complete a payroll run**          | ≤ 5 actions (excl. blockers)                                                           | Payroll Wizard                                                                                                 | Create draft `[data-testid='btn-create-draft']`, finalize `[data-testid='btn-finalize-run']`          |
| **Bulk mark unmarked team members** | ≤ 3 actions (open, select/confirm) with confirmation dialog listing who and which code | Home (Team block)                                                                                              | `[data-testid='btn-bulk-mark']`, `[data-testid='btn-confirm-bulk-mark']` (reason typed in the dialog) |
