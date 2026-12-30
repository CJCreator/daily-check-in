# 0030: Daily workflow simplification and performance overhaul

We simplified the recurring HR workflows and tightened query and render performance without weakening security or changing domain rules.

## Status

Accepted (2026-10-21; split-shift clause reversed by `0079_one_work_session_per_day.sql` and ADR 0027 amendment; telemetry tab removed in `dea69ac`)

## Context

The application had avoidable user actions and slow paths:

- Multiple check-in entry points updated the same attendance and work-session tables under different labels.
- Home fired many separate requests, including reading all employees' attendance for today to find the caller's row.
- The attendance report rendered every employee-day cell without virtualization and refetched the full month after single edits.
- The authenticated shell blocked first paint on serial requests, with no skeletons or prefetching.
- Navigation used a flat twelve-link header that hid desktop navigation below 1400px.

## Decision

1. **Outcome and budgets.**
   Target 500 employees, 2,000 to 3,000 requests per month, and 100 concurrent users. Bundle limits live in `scripts/check-budgets.ts` and are documented in `docs/ci-budgets.md`. Target user action counts: 1 action to check in, at most 3 to apply for leave, 1 to approve plus 5-second undo, at most 3 to fix missing attendance, and at most 5 to complete a payroll run (excluding blockers).
2. **Information architecture (`src/lib/nav.ts`).**
   - Primary navigation has 6 items: **Home** (`/home`), **Attendance** (`/mark`), **Requests** (`/requests`), **Approvals** (`/approvals`), **Payslips** (`/my-payslips`), and **Documents** (`/my-documents`).
   - Six Manage hubs group secondary screens: `team`, `people`, `payroll`, `policies`, `admin`, and `me`.
   - Mobile displays a 4-item bottom bar (`getPrimaryNav(roles, opts).slice(0, 4)`).
   - `/holidays` lives under the `me` hub.
   - The command palette handles navigation and safe actions only.
3. **Distinct Home and Attendance roles.**
   Home is the only screen to start or end the day and hosts the approver cockpit. Attendance shows the calendar, brush, session timeline, and month summary.
4. **Start-day contract.**
   Starting the day records attendance and starts one work session in one action. Work From Home respects the code's approval flag. Checking in on an approved leave day requires confirmation to cancel the leave. Split shifts are not supported: migration `0079_one_work_session_per_day.sql` and the ADR 0027 amendment enforce one work session per employee per day. Auto-closed sessions stay open as Unconfirmed Days until confirmed (migration `0132_unconfirmed_day.sql`).
5. **Leave and approval contracts.**
   Leave uses one adaptive sheet with today and tomorrow defaults, preset chips, date range, note, and live balance. Approvers get one needs-attention queue with batch decisions, keyboard control, rejection reasons, and guarded approve-all.
6. **Report and payroll contracts.**
   The attendance report virtualizes rows, patches single edits into the cache, and writes bulk overrides atomically through one RPC (`0154_apply_attendance_overrides.sql`, may not be applied in production yet). Payroll creation auto-calculates; finalization uses inline confirmation; publishing keeps the typed confirmation gate; draft runs can be deleted.
7. **Safety tiers and undo.**
   Reversible actions use optimistic updates with a 5-second deferred-commit undo. Consequential actions use inline confirmation. Irreversible actions (publishing payroll, offboarding, and F&F finalization) keep hard gates and are never undoable.
8. **Performance architecture.**
   `home_bootstrap()` in migration `0156_home_bootstrap.sql` (may not be applied in production yet) collapses the **Me** part of Home into one `SECURITY INVOKER` read. Reference data is cached briefly, health checks run off the blocking path, the shell renders skeletons, and intent prefetch warms likely next routes.
9. **Security and data.**
   RLS changes must pass the real-DB read and write matrices. Migrations are forward-only and preceded by encrypted backups.
10. **CI enforcement.**
    Continuous integration (`.github/workflows/ci.yml`) merge-blocks on `bun run test:budgets` (asset and bundle limits in `docs/ci-budgets.md`) and Playwright projects `e2e-chromium` and `mobile`. Click budgets and `test:a11y` are not merge-blocking gates, and there is no real-user monitoring (RUM) collector or in-app Performance tab (removed in commit `dea69ac`).

## Consequences

- Daily check-in, leave, and approval actions live on focused screens instead of competing controls.
- Home and report stay responsive as employee count grows.
- Irreversible payroll and exit actions keep deliberate friction.
- Work-session hours remain informational and do not drive payroll pay automatically.

## Considered options

1. **Performance tuning without flow changes.** Rejected. Duplicate check-in controls and inconsistent confirmations drove avoidable user actions.
2. **UI-only changes.** Rejected. The biggest gains came from fewer queries, atomic batch writes, and targeted cache updates.
3. **Full rewrite or new design system.** Rejected. Incremental changes preserved stability and history.
4. **Cookie-based SSR for the authenticated shell.** Deferred. Skeletons and prefetching reduce perceived load cost without rewriting authentication.

## References

- `docs/ci-budgets.md`: asset budgets, click-count targets, and Playwright selectors.
- `docs/adr/0030-ux-performance-overhaul.md`: this decision record.
