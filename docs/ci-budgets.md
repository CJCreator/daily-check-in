# CI Budgets

This document lists the numbers enforced by the CI budget check. The numbers are copied from the script's constants (`PRODUCTION_BUDGETS`, `KNOWN_EXCEPTIONS`, `CLICK_COUNT_ATTACHMENT_POINTS`) in `scripts/check-budgets.ts`. If the script and this document disagree, the script wins.

## Ownership

- **Harness script**: `scripts/check-budgets.ts`
- **Command**: `bun run test:budgets` (also run by `.github/workflows/ci.yml`)
- **Needs a build**: the script reads `.output/public/assets` (or `dist/assets`). With no build present it prints an error and exits with a failure. It does not pass.

---

## 1. Asset and Bundle Budgets (merge-blocking)

| Check | Limit | Notes |
| --- | --- | --- |
| Initial entry JS (root route script from the TanStack manifest) | ≤ 320 KB | Original target was 250 KB. Raised to the measured 2026-11-09 size. Owner action: bring back down to 250 KB. |
| Core route chunk (any JS file not matched below) | ≤ 180 KB | Applies to every other chunk. |
| Vendor chunks (`supabase-*`, `dist-*`, `xlsx-*`) | ≤ 450 KB each | |
| `exceljs-*` chunk | Must not exist (0 KB) | Workbook generation is server-side. |
| Public landing chunk (`index-*`) | ≤ 350 KB | |
| Total JS, all files | ≤ 2,200 KB | |
| Total CSS, all files | ≤ 250 KB | |

### Known exceptions (per-chunk ceilings)

| Chunk | Ceiling | Ticket |
| --- | --- | --- |
| `data-*.js` | ≤ 80 KB | PERF-02 |
| `QueryState-*.js` | ≤ 190 KB | PERF-02 |

These two chunks use their own ceiling instead of the 180 KB core route limit.

The script prints the top five largest JS chunks on every run. It does not record sizes in this document.

---

## 2. Click-Count Budgets

The script prints these attachment points. It does not measure them. They are a list of targets for end-to-end checks.

| Job | Max actions | Target surface | Selectors |
| --- | --- | --- | --- |
| Check-in | 1 | Home Cockpit | `[data-testid='quick-punch-today']`, `[data-testid='btn-start-day']` |
| Apply for leave | 3 | Adaptive Leave Sheet | `[data-testid='leave-preset-chip']`, `[data-testid='btn-submit-leave']` |
| Approve one request | 1 | Approvals Queue | `[data-testid='btn-approve-single']`, key `A` |
| Fix missing attendance | 3 | Attendance Calendar | `[data-testid='calendar-day-cell']`, `[data-testid='code-select']` |
| Complete a payroll run | 5 | Payroll Wizard | `[data-testid='btn-create-draft']`, `[data-testid='btn-finalize-run']` |

Not in the script: a "Bulk mark unmarked team members" target (≤ 3 actions) appeared in an earlier version of this document. It is not enforced anywhere.

---

## 3. Not Measured

- **Latency targets and synthetic latency numbers**: removed. The earlier figures were hard-coded values, not measurements. Latency needs a real measurement before any number is written here.
- **Per-slice targets** (for example, Home ≤ 90 KB, Approvals ≤ 80 KB): planned, not enforced by the script.
- **Accessibility scans (`test:a11y`)**: not checked by this script.
