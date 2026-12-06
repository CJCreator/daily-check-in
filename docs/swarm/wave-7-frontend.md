# Wave 7: Navigation, phone, forms and accessibility

Goal: every role finds its way on a phone, nothing is cut off, and nothing shows raw errors.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first. This wave runs last, because it touches screens that earlier waves changed. CONTEXT.md defines Attention Strip and the attendance short codes.

## 1. App shell and menus

- Deliver:
  - The mobile bottom bar uses the role-aware `getMobileBarNav`, so alumni and approvers get the right tabs.
  - Employees see "More" (from `getLauncherLabel`), not "Manage".
  - The "[ROLE]" tag beside titles is removed.
  - Page headings come from the menu list.
  - Page width comes from `getContentLayout`.
  - System Health uses the standard header.
  - The 404 page renders inside the shell and links to `/home`.
  - The System Health page check uses the same `system.health` permission as the menu.
  - Employees are signed out after 8 idle hours. Managers and HR keep their current timeout.
- Files:
  - `src/components/AppShell.tsx`
  - `src/lib/nav.ts`
  - `src/routes/__root.tsx`
  - `src/routes/_authenticated/system-health.tsx`
  - `tests/unit/nav.test.mjs`
  - `tests/unit/app-shell-nav.test.ts`
- Check: `bun test tests/unit/app-shell-nav.test.ts && node --test tests/unit/nav.test.mjs && bun run typecheck`
- Difficulty: routine

## 2. Access and session behaviour

- Deliver:
  - A blocked page redirects to Home and shows the notice "You don't have access to that page".
  - After sign-in, the user returns to the page they were trying to open. Only same-origin paths are allowed.
  - An admin account with no employee record doesn't see check-in controls.
  - "Back to X" buttons appear on every sub-page.
- Files:
  - `src/routes/_authenticated/route.tsx`
  - `src/routes/auth.tsx`
  - `src/lib/session-return.ts`
  - `src/components/BackLink.tsx`
  - `src/components/home/CockpitHome.tsx`
  - `src/routes/_authenticated/employees_.offboarding.tsx`
  - `src/routes/_authenticated/employees_.bulk-upload.tsx`
  - `src/routes/_authenticated/employees_.bulk-salaries.tsx`
  - `src/routes/_authenticated/pilot-reconciliation.tsx`
  - `src/routes/_authenticated/onboarding-checklist.tsx`
  - `tests/unit/session-return.test.ts`
- Check: `bun test tests/unit/session-return.test.ts && bun run typecheck`
- Difficulty: routine

## 3. Dialogs, inputs and error states

- Deliver:
  - The base dialog is capped at `max-h-[90dvh]` and scrolls inside.
  - Buttons and inputs are 44px tall on phones only.
  - Shared form fields set `aria-invalid` and link their error text.
  - An "unsaved changes" warning appears on tax declaration, employee edit, onboarding and policy forms.
  - `QueryErrorState` and error toasts show a friendly line, with the technical text behind a "details" toggle.
- Files:
  - `src/components/ui/dialog.tsx`
  - `src/components/ui/button.tsx`
  - `src/components/ui/input.tsx`
  - `src/components/ui/form-field.tsx` (new shared field wrapper)
  - `src/components/QueryErrorState.tsx`
  - `src/hooks/useUnsavedChangesWarning.ts`
  - `src/features/tax/components/DeclarationForm.tsx`
  - `src/features/employees/EmployeeEditDialog.tsx`
  - `src/routes/_authenticated/onboard.tsx`
  - `src/routes/_authenticated/policies.tsx`
  - `src/lib/friendly-error.ts`
  - `tests/unit/friendly-error.test.ts`
- Check: `bun test tests/unit/friendly-error.test.ts && bun test tests/unit/a11y-focus-and-touch-targets.test.ts && bun run typecheck`
- Difficulty: routine

## 4. India time and money everywhere

- Deliver:
  - One shared formatter for dates (IST, en-IN), money (₹, en-IN) and "today" (`getTodayInIst`).
  - It replaces device-clock and device-locale uses in: `RequestHistory`, `StagePanel`, `ScheduledJobsHealth`, `SweepsTab`, `DbHealthTab`, `LeaveBalancesPanel`, `ErrorBoundary`, `AttendanceCalendar` labels, `CompOffCreditsSection`, the `CockpitHome` 10-day strip (and its "two-week" comment), `DeclarationForm` and `PayslipTable`.
- Files:
  - `src/lib/format.ts`
  - `src/components/RequestHistory.tsx`
  - `src/components/StagePanel.tsx`
  - `src/components/ScheduledJobsHealth.tsx`
  - `src/components/ErrorBoundary.tsx`
  - `src/components/policies/LeaveBalancesPanel.tsx`
  - `src/features/system-health/`
  - `src/features/attendance/AttendanceCalendar.tsx`
  - `src/features/approvals/components/CompOffCreditsSection.tsx`
  - `src/features/tax/components/DeclarationForm.tsx`
  - `src/features/payroll/components/PayslipTable.tsx`
  - `src/components/home/CockpitHome.tsx`
  - `tests/unit/format.test.ts`
- Check: `bun test tests/unit/format.test.ts && bun run typecheck`
- Needs: items 2 and 3 (shared `CockpitHome.tsx` and `DeclarationForm.tsx`)
- Difficulty: routine

## 5. Phone layout, installable icon and no-signal message

- Deliver:
  - Below the `md` breakpoint, staff screens show stacked cards instead of sideways tables. The staff screens are payslips, requests, claims, my documents and the approvals inbox. HR and admin tables keep sideways scroll.
  - A web app manifest and icons make the app installable from the phone home screen. It works online only and has no offline punch queue.
  - With no network, check-in shows "No internet, try again" and records nothing.
- Files:
  - `src/components/ui/responsive-list.tsx`
  - `src/routes/_authenticated/my-payslips.tsx`
  - `src/routes/_authenticated/requests.tsx`
  - `src/routes/_authenticated/my-documents.tsx`
  - `src/routes/_authenticated/approvals.tsx`
  - `src/features/reimbursements/components/ClaimsTable.tsx`
  - `src/features/approvals/components/`
  - `src/components/home/CockpitHome.tsx`
  - `src/routes/__root.tsx`
  - `public/manifest.webmanifest`
  - `public/icons/`
  - `tests/unit/responsive-list.test.ts`
- Check: `bun test tests/unit/responsive-list.test.ts && test -f public/manifest.webmanifest && bun run build`
- Needs: items 1 and 4 (shared `__root.tsx` and `CockpitHome.tsx`)
- Difficulty: routine

## 6. HR Home, notifications page and code legend

- Deliver:
  - The Attention Strip on HR and Admin Home shows four groups: payroll runs awaiting a step, settlements near or past their Final Dues Deadline, escalated approvals and Unconfirmed Days, and joiners with missing manager, bank, PAN or first login.
  - A `/notifications` page shows full history, has an unread filter, and links to each item. The bell links to it.
  - A legend sits under the attendance calendar, and each short-code badge shows its full name on hover or tap.
- Files:
  - `src/features/home/AttentionStrip.tsx`
  - `src/lib/attention.functions.ts`
  - `src/routes/_authenticated/notifications.tsx`
  - `src/lib/notifications.ts`
  - `src/components/NotificationBell.tsx`
  - `src/components/CodeLegend.tsx`
  - `src/features/attendance/AttendanceCalendar.tsx`
  - `tests/unit/attention-strip.test.ts`
- Check: `bun test tests/unit/attention-strip.test.ts && bun run typecheck`
- Needs: item 4 (shared `AttendanceCalendar.tsx`)
- Difficulty: routine

## 7. Phone and screen-reader tests

- Deliver:
  - A Playwright project for a 360px phone that covers check-in, leave request, payslip and approvals.
  - An a11y scan of the same screens.
  - Screen-reader announcements for check-in success and failure, and for leave submitted.
  - Journey tests for filing a claim through to approval, and for issuing an asset and returning it at exit.
- Files:
  - `playwright.config.ts`
  - `tests/e2e/mobile/`
  - `tests/e2e/11-reimbursement-journey.spec.ts`
  - `tests/e2e/12-asset-exit-journey.spec.ts`
  - `tests/a11y/mobile-core.spec.ts`
  - `src/components/LiveAnnouncer.tsx`
- Check: `bunx playwright test --list --project=mobile` lists the new specs, and `bun run typecheck` passes (the full run needs the local e2e stack; see `docs/runbooks/local-e2e.md`) (derived)
- Needs: items 3 and 5
- Difficulty: routine
