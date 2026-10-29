# 0030: Daily Workflow Simplification and Performance Overhaul

Make the six recurring HR workflows faster to perceive and complete with fewer actions, without weakening
safety, security, or the established visual language.

## Status

Accepted (2026-10-21)

## Context

The application is functionally complete but operationally heavier than its domain requires:

- Three competing check-in entry points write the same attendance and work-session state under different
  labels, and an approved leave for today can be silently superseded by a quick punch.
- The Home cockpit fires roughly twenty requests, including all employees' attendance for today to find the
  viewer's own row, and all leave requests and events without a date or status filter.
- The attendance report renders every employee-day cell without virtualization and re-pages the entire month
  after a single edit. Bulk edits fan out into sequential per-cell server calls.
- Approvals and payroll recompute conflict and policy scans during render, and AI triage runs serially inside
  critical paths even though the product brief calls for deterministic rules.
- The authenticated shell blocks first paint on an auth query, a skip-level query, and a health probe in
  series. The interface has no skeletons or page-data prefetching.
- Navigation is a flat twelve-link header, desktop navigation only appears at 1400px, Holidays appears twice
  for HR, and several destructive actions have no confirmation or undo.
- There is no real-user telemetry, no click budget, and no latency budget tied to production. Production
  schema state lags the repository, migrations are applied by pasted SQL, and there is no staging environment.

## Decision

1. **Outcome and budgets.** Optimise perceived speed and time-to-complete for check-in, leave, approval,
   attendance correction, payroll, and onboarding. Design and test at 500 employees, 2–3k requests per month,
   and 100 concurrent users. Accepted budgets: one action to check in, at most three to apply for leave, one
   to approve plus undo, at most three to fix missing attendance, at most five to run payroll, Home p75
   interactive under 2s, Report first paint under 2s, edit feedback under 400ms, and 500-employee payroll
   under 30s.
2. **Information architecture.** Primary navigation becomes Home, Attendance, Requests, Approvals by role,
   and Payslips. A single Manage launcher opens People, Payroll, Policies, and Settings hubs. The palette
   handles navigation and safe actions only. Mobile gets a five-item bottom bar, desktop navigation starts at
   1024px, legacy URLs redirect, and Holidays moves under Policies with a link from Attendance.
3. **Home and Attendance are distinct jobs.** Home is the only place to start or end the day and is the
   approver cockpit. Attendance is the calendar, brush, session timeline, and month summary. This removes the
   duplicate check-in surfaces rather than restyling them.
4. **Start-day contract.** Starting the day records attendance and starts a work session in one action. Work
   From Home respects the attendance code's approval flag. An approved leave for today requires an explicit
   cancel-leave confirmation. Split shifts are supported through a new session after end-of-day. The hourly
   auto-checkout remains, with an explicit banner when it fires.
5. **Leave and approval contracts.** Leave uses one adaptive sheet with today/tomorrow defaults, preset
   chips, range, note, and live balance; generic half-day leave is deferred. Approvers get one needs-attention
   queue for pending approvals and unmarked direct reports, batch-first decisions, keyboard control,
   auto-advance, rejection reasons, and a guarded approve-all. No new auto-approval rules are introduced.
6. **Report and payroll contracts.** The report keeps its full-month spreadsheet shape but virtualizes rows,
   patches edits into the cache instead of re-paging, and writes batches atomically through one endpoint with
   per-row failures. Payroll creation auto-calculates; finalization uses inline confirmation; publishing
   retains the typed gate; draft runs can be deleted.
7. **Safety tiers and undo.** Reversible actions are optimistic with a five-second deferred-commit undo;
   consequential actions use inline confirmation; irreversible actions retain hard gates. One pending undo
   exists per surface, navigation commits it, batch undo reverses the whole batch, and failed commits revert
   with retry. Publishing payroll, offboarding, and F&F finalization are never undoable.
8. **Performance architecture.** One role-aware Home bootstrap replaces the query fan-out; secondary panels
   defer. Shared reads become scoped and paginated, reference data is cached briefly, and report writes become
   set-based. Health checking moves off the blocking path, the shell renders with skeletons, and intent
   prefetch warms likely next screens. Assets are compressed and correctly cached. AI triage is removed from
   critical approval and payroll-blocker paths.
9. **Security and data.** RLS may be refactored to set-based access only if the real-DB read/write matrices
   prove identical semantics. Migration reconciliation is staging-first, forward-only, preceded by an
   encrypted backup, and repairs the Drizzle journal without rewriting history. Asymmetric JWT signing is
   pre-authorized only if measurement shows token validation dominates request time.
10. **Measurement and delivery.** Add first-party, PII-free, sampled real-user timing with thirty-day
    retention and a Performance tab. Bundle, click, and accessibility budgets block merges; latency regresses
    alert from production while synthetic latency remains advisory. Ship five slices over three to four weeks:
    Foundation, Employee, Approver, Report, then Payroll and HR administration.

## Consequences

- Daily actions become one or two intentional surfaces instead of three overlapping ones.
- Home, approvals, and report become usable at the stated scale without changing their domain semantics.
- Some irreversible operations keep friction by design; this is a deliberate exception to "fewer clicks."
- The migration and RLS work is operational and security-sensitive; staging is a hard prerequisite for
  database-dependent slices.
- The visual system in `CONTEXT.md` is preserved. This is a flow and performance change, not a rebrand.
- Work-session hours remain informational; connecting them to payroll is explicitly out of scope.

## Considered options

1. **A pure performance pass without flow changes.** Rejected: the duplicate check-in surfaces and
   confirmation inconsistencies are the main source of avoidable actions.
2. **A UI-only pass.** Rejected: the largest latency and correctness gains are in query shape, RLS, batch
   writes, and cache invalidation.
3. **A big-bang rewrite or a new design system.** Rejected: the repository is Lovable-synced and must stay
   working; incremental slices preserve history and allow independent verification.
4. **Feature flags for every slice.** Rejected: no flag infrastructure exists and the slices are already
   independently revertible.
5. **Generic half-day leave and work-hours-to-payroll.** Deferred: both are new product features, not
   simplifications of existing flows.
6. **SSR or cookie-based authenticated rendering.** Deferred: the authenticated shell is client-rendered by
   design; faster shell, skeletons, and prefetching address the perceived cost without an auth migration.

## References

- `CONTEXT.md` — domain language and design-system conventions.
- `docs/TECHNICAL-AUDIT-AND-REMEDIATION.md` — baseline performance targets and known gaps.
- `docs/AUDIT-LEDGER.md` — production migration state and deferred UX findings.
- `.scratch/ux-performance-overhaul/spec.md` — full plan, budgets, slices, and tickets.
