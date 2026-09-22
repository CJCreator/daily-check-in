# Grill findings and rank fixes

Type: grilling
Status: resolved
Blocked by: 01, 02, 03, 04, 05, 06, 07, 08

## Question

With all audit findings in: which findings are accepted as real defects to fix (vs. intentional behavior to document), which severity bucket does each land in, and what is the fix order for the batch sweep? Also decide: do any fixes require schema migrations, and is any finding ruled out of scope per the map's boundary?

## Answer

### Decisions (all user-confirmed)

**1. All 30 findings accepted as real defects** — nothing is "intentional behavior"; no finding is ruled out of scope.

**2. Feature gaps: build all four** (not known-gap documentation):

- Leave rules engine + accrual: monthly accrual, `requires_balance_check` enforced at submission, real balance passed into payroll excess-CL math.
- Comp-off accrual: auto-credit when a working code lands on a scheduled week-off/holiday, with a consumable balance.
- Persona Switcher: viewport toggle for multi-role users (documented convention).
- Optional Holidays: claiming with quota/approval per the glossary.

**3. Behavioral policies locked:**

- Forbid TL-only final chains: `validateChain` requires the final stage to be manager/hr_admin; auto-scaffold becomes Team Lead → Manager.
- Clearance gate: hard block — F&F settlement cannot finalize while any clearance checkpoint is pending (waived/cleared is fine).
- Block settle with pending leave: F&F settlement cannot finalize while any leave request dated on/before LWD is still pending.
- HR force-resolve for orphans: chain-less pending requests are escalated to HR Admin by the sweep; HR can force-resolve from the inbox.

**4. HomeHero: delete.** Alumni rely on My Payslips + Profile; the F&F/relieving/no-dues download UI is removed with the file.

**5. Finalize freshness: `calculated_at` guard.** Add `calculated_at` to `payroll_runs` (one migration); finalize refuses when attendance in the period was modified after the last calculation, with a "recalculate first" message.

**6. Fix order: severity batches** — Batch 1 all HIGHs, Batch 2 the four locked policies, Batch 3 remaining MEDIUMs, Batch 4 LOWs; suite green at each batch boundary.

**7. Migrations required:** `calculated_at` on `payroll_runs`; comp-off balance storage; optional-holiday quota storage. Numbered from 0032 (prior maps used through 0031).

### Severity assignment

- **HIGH (Batch 1):** leave-flow F1 (ledger deduction), F2 (submission balance check — lands with the leave-rules engine), attendance F1–F3 (punch/quick-mark supersede via the Report pattern), offboarding F1 (cleanup no-op).
- **MEDIUM (Batches 2–3):** leave F3/F4–F5 (single CAS fix)/F6/F7 (with orphan policy)/F8 (trivial), F9+config F2 (chain policy), attendance F4 (IST), payroll F1 (`calculated_at`) + F2 (overlap), offboarding F2/F3 (with the two settle-gate policies), config F1/F3, nav F1 (Display Alias), plus the four feature builds.
- **LOW (Batch 4):** sweep F2 (cron telemetry), offboarding F4 (UTC today), nav F3 (single-source nav/reachability), nav F4 (resend invitation affordance), config F3 companion (optional-holiday UI), HomeHero deletion.

### Executed as

Graduated into tickets 11–14 (one per severity batch), blocking 10 (batch-implement), which remains the single execution ticket they feed. Ticket 10's original body is superseded by this decision.
