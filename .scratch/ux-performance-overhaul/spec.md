# UX & Performance Overhaul — Spec

**Status:** Approved (2026-10-21)
**Decision record:** `docs/adr/0030-ux-performance-overhaul.md`
**Tracker:** Local markdown, one ticket per file under `issues/`

## Destination

The six recurring workflows — daily check-in, leave application and tracking, approval, missing-attendance
correction, payroll run, and onboarding — take fewer actions, respond immediately, and behave predictably at
500 employees. The visual language in `CONTEXT.md` is preserved.

## Why now

- Home fires roughly twenty requests and downloads the whole roster's day to find one row.
- Three check-in entry points and a silent leave-supersede path create inconsistent behaviour.
- The report renders every cell and re-pages the month after one edit; bulk edits issue sequential per-cell
  calls.
- Approvals and payroll do render-time scans and serial AI triage in critical paths.
- The shell blocks on auth then a health probe; there are no skeletons, page-data prefetch, or URL filters.
- Navigation is flat, Holidays is duplicated for HR, and destructive actions are inconsistent.
- There is no real-user telemetry or click budget, and production migrations lag the repository.

## Personas and order of work

1. Employee — mobile-first daily attendance and leave.
2. Team Lead and Manager — desktop approval and exception handling.
3. HR Payroll — payroll run and blocker resolution.
4. HR Admin — onboarding, directory, offboarding, configuration.

Design and test scale: **500 employees, 2–3k leave requests per month, 100 concurrent users.**

## Success budgets

| Job / metric | Budget |
| --- | --- |
| Check-in | 1 action |
| Apply for leave | ≤ 3 actions |
| Approve one request | 1 action + 5s Undo |
| Fix missing attendance | ≤ 3 actions |
| Complete a payroll run | ≤ 5 actions, excluding blocker resolution |
| Home p75 interactive | < 2s |
| Report first paint | < 2s |
| Report edit feedback | < 400ms |
| Approvals p75 interactive | < 600ms |
| 500-employee payroll | < 30s |
| Sign-in p95 | < 2s |
| Payslip PDF p95 | < 3s |

Latency from production RUM alerts on >10% regression. Synthetic latency in CI is advisory. Bundle, route
chunk, click-count, and accessibility budgets are merge-blocking.

## Non-goals

- Generic half-day leave (HCL remains as-is).
- Offline/PWA/push notifications.
- Visual rebrand or new design system.
- New product features beyond the six jobs.
- New auto-approval rules.
- Work-hours-to-payroll integration.
- SSR or cookie-based authenticated rendering.
- Big-bang rewrite or feature-flag infrastructure.
- AI features in critical paths.

## Flow contracts

### Home and Attendance
- Home is the only surface with Start day, Break, End day, and Start another session.
- Attendance holds the month calendar, brushes, session timeline, month summary, and holiday link.
- Start day writes attendance and opens a work session in one action.
- Work From Home respects the attendance code's `requires_approval` flag.
- An approved leave for today blocks the action until the employee explicitly confirms cancellation.
- The hourly auto-checkout remains and explains itself when it fires.

### Leave
- One adaptive sheet: today/tomorrow defaults, preset chips, optional range, note, live balance.
- Reachable from Home, Requests, and the palette.
- Request list shows the current step inline; withdrawal is undoable.
- Generic half-day is not introduced.

### Approvals
- One needs-attention queue: pending approvals plus unmarked direct reports.
- Batch-first with coverage-conflict and attached-note flags.
- `J/K` to move, `A` to approve, `R` to reject; visible focus.
- Approve is one action with a five-second deferred-commit Undo.
- Rejection requires a preset reason with an optional note; mass rejection is prohibited.
- Auto-advance to the next item; guarded Approve All remains.
- No new auto-approval logic.

### Undo
- One pending undo per surface; a new action commits the previous one.
- Navigation or tab close commits immediately.
- Batch undo reverses the whole batch.
- Failed commit reverts the UI and offers retry.
- Hard-gated actions are never undoable.

### Report
- Full-month spreadsheet retained and virtualized.
- Single edits patch the cache; the month is not re-paged.
- Bulk writes use one set-based endpoint per chunk, atomic per chunk, with per-row failures.
- Month, team, and search persist in the URL.
- Locked payroll dates remain read-only; leave-linked cells still warn.

### Payroll
- Create draft auto-calculates.
- Finalize uses inline confirmation with totals.
- Publish retains the typed `PUBLISH` gate.
- Draft runs can be deleted with confirmation.
- Blockers resolve inline; exports are unchanged.

### HR administration
- Onboarding exposes optional base salary, salary effective date, and tax regime for HR.
- Basic percentage, PF, ESI, and PT derive from salary rules; statutory IDs remain later edits.
- Directory supports search, sort, filters, and inline role/team edits within scope.
- Offboarding uses a searchable employee picker and computes F&F before clearance.
- Each settings tab saves only its own data and warns on unsaved changes.

### Notifications and palette
- Notifications deep-link to the exact request or run; stale entities fall back safely.
- Polling runs only while the tab is visible.
- Palette covers navigation and safe actions: Start day, Apply leave, Approve next, Find employee, Create
  payroll draft, Onboard.
- Search covers role-scoped people, own requests/payslips, and HR payroll runs.
- Palette never exposes destructive actions.

## Performance architecture

- One role-aware Home bootstrap; secondary panels defer; own attendance is fetched individually.
- Scoped, paginated request and event reads; no full-table client filtering.
- Short-lived cache for reference data with explicit invalidation.
- Report virtualization, stable cell callbacks, targeted cache patches, set-based writes.
- Non-blocking health probe; instant shell; skeletons; intent prefetch.
- Compressed responsive images; immutable static asset caching; measured initial JS budget.
- RLS permission checks become set-based without semantic change.
- AI triage removed from approval and payroll-blocker paths.
- Asymmetric JWT signing only if measured token validation dominates.

## Safety and security

- Three tiers: reversible → optimistic + Undo; consequential → inline confirm; irreversible → hard gate.
- RLS changes are allowed only with identical real-DB read/write matrices.
- Migration path: local replay → staging verification and backup drill → encrypted production backup →
  forward-only catch-up → journal repair. No squash and no migration rollback scripts.
- Lovable history is never rewritten; `main` stays working after every slice.
- Privileged idle timeout remains; long forms gain draft protection where they would otherwise lose work.

## Delivery plan

Five shippable slices plus a final integration gate.

| Stage | Tickets | Outcome |
| --- | --- | --- |
| 0 Foundation | 01–10 | Verified baseline, telemetry, budgets, shell, data access |
| 1 Employee | 11–14 | One-action day, Attendance, leave, palette |
| 2 Approver | 15–18 | Needs attention, batch approvals, notifications |
| 3 Report | 19–20 | Fast grid and atomic writes |
| 4 Payroll + HR | 21–27 | Payroll flow, onboarding, directory, offboarding, settings, work hours |
| Final gate | 28 | Full regression, budgets, production rollout |

Each ticket is one fresh context window and ships its own tests, accessibility coverage, documentation, and
budget checks.

## Ticket index

| # | Ticket | Slice | Blocked by | Status |
| --- | --- | --- | --- | --- |
| 01 | Migration reconciliation package | Foundation | None | ready-for-agent |
| 02 | Staging and production schema baseline | Foundation | 01 | ready-for-human |
| 03 | Performance telemetry and Performance tab | Foundation | 02 | ready-for-agent |
| 04 | CI budget harness | Foundation | None | ready-for-agent |
| 05 | Navigation shell and hubs | Foundation | None | ready-for-agent |
| 06 | App shell responsiveness | Foundation | 05 | ready-for-agent |
| 07 | Asset and cache quick wins | Foundation | None | ready-for-agent |
| 08 | RLS set-based access refactor | Foundation | 02 | ready-for-agent |
| 09 | Auth validation measurement and conditional migration | Foundation | 03, 02 | ready-for-agent |
| 10 | Shared data-access foundation | Foundation | 02 | ready-for-agent |
| 11 | Home Start/End day and bootstrap | Employee | 05, 06, 10 | ready-for-agent |
| 12 | Attendance page | Employee | 11 | ready-for-agent |
| 13 | Adaptive leave application and request tracking | Employee | 05, 10 | ready-for-agent |
| 14 | Command palette and scoped search | Employee | 11, 13 | ready-for-agent |
| 15 | Needs attention queue | Approver | 11, 13 | ready-for-agent |
| 16 | Approvals batch-first interaction | Approver | 15, 10 | ready-for-agent |
| 17 | Approvals query and render performance | Approver | 16 | ready-for-agent |
| 18 | Notification deep links and visible polling | Approver | 16, 02 | ready-for-agent |
| 19 | Virtualized report grid and URL state | Report | 05, 10 | ready-for-agent |
| 20 | Report write path and undo | Report | 19 | ready-for-agent |
| 21 | Payroll flow | Payroll + HR | 05, 10 | ready-for-agent |
| 22 | Payroll performance | Payroll + HR | 21 | ready-for-agent |
| 23 | Onboarding compensation fields | Payroll + HR | 05 | ready-for-agent |
| 24 | Directory search and offboarding picker | Payroll + HR | 05 | ready-for-agent |
| 25 | Offboarding flow | Payroll + HR | 24 | ready-for-agent |
| 26 | Settings per-tab saves and admin cleanup | Payroll + HR | 05 | ready-for-agent |
| 27 | Work-hours dashboard performance | Payroll + HR | 10, 05 | ready-for-agent |
| 28 | Final integration and rollout | Final gate | 04, 06, 07, 09, 12, 14, 17, 18, 20, 22, 23, 25, 26, 27 | ready-for-agent |

## Starting frontier

Tickets **01, 04, 05, and 07** can start immediately. Ticket **02** is human-gated because it provisions the
staging project, applies migrations, and reconciles production. Database-dependent tickets wait for it.

## Definition of done

- Acceptance criteria met and demonstrated on staging.
- Unit, integration, real-DB, E2E, and accessibility tests pass.
- Click, bundle, and accessibility budgets pass; latency measured and recorded.
- No P1/P2 regression; role guards and RLS matrices unchanged.
- Spec, ADR, runbooks, and ticket statuses updated.
- `main` remains working and Lovable history is untouched.

## Risks

1. **Production migration reconciliation.** Mitigated by local replay, staging verification, encrypted backup,
   and forward-only application.
2. **RLS performance refactor.** Mitigated by the existing read/write matrices and security sign-off.
3. **Large UI slices.** Mitigated by tracer-bullet tickets and staging demos after each slice.
4. **Budget flakiness.** Mitigated by hard deterministic budgets and advisory latency in CI with production
   RUM alerts.
5. **Lovable sync conflicts.** Mitigated by small, frequent commits on `main` and no history rewriting.
