# Findings register, round 5 (live run: responsiveness, accessibility, verification): F68–F86

Continues `findings.md` (F1–F14), `findings-round2.md` (F15–F32), `findings-round3.md` (F33–F54) and `findings-round4.md` (F55–F67).

**How this round was run.** A disposable local Supabase stack (Docker) with the repo's 34 migrations applied and `scripts/seed-company.ts` loaded (26 employees). The app ran against it with the live `.env` values overridden, and I signed in through the real login form as HR (Kavita), manager (Vikram), team lead (Arjun) and employee (Rohan), using the seed password. Browser: Chromium via Playwright, axe-core with colour contrast enabled. Screenshots are in `evidence/`. Nothing touched the live Supabase project.

Viewports: 320, 375, 768, 1024, 1280, 1440. Routes: every route each role can reach (HR 20, manager 13, team lead 9, employee 7; blocked routes were checked to redirect). Nothing here is from a real screen reader or from a non-Chromium browser.

## Verified live (were "read from source" before)

- **F33 confirmed.** As HR: created a draft run for August 2026, "Wages recalculated" appeared, then Finalize returned "Calculate the run before finalizing it." Payroll cannot be finalized.
- **F17 confirmed twice.** (1) UI: as the employee, selecting the "PH • Paid Holiday" brush and clicking today saved "Attendance saved" and the database row is `approved` with no leave request. (2) Database API: with the employee's own token, an upsert of today as `CL` (`requires_approval = true`) with `approval_state = approved` returned HTTP 200. A write for a past date returned 403, so the same-day rule holds and only the approval bypass is real.
- **F54 confirmed.** The manager can open `/employees/offboarding`. Route guards otherwise behave as specified: team lead redirected from `/employees`, `/onboard`, `/payroll-runs`, `/chains`, `/settings/organization`, `/system-health`; employee from `/payroll-runs` and `/report`; manager from the four HR-only routes.
- **F55 supported.** No Alumni Vault UI exists; the code has no caller for `getMyFnfSettlement`. Not exercised with a settled alumnus because the seed's settled record could not be signed in in this session.

## New findings, reproducibility

### F68 (P1). Migration `0030` fails on a fresh database

`0030_block_post_exit_attendance_and_narrow_grants.sql` revokes and grants on `public.current_user_roles()`, which no migration creates and nothing in `src/` calls. Applying the 34 files in order to an empty database stops with `function public.current_user_roles() does not exist`; the statements after it (the `GRANT EXECUTE … TO authenticated` lines) are skipped. The live database must have the function from an out-of-band change, so the repo's migrations cannot rebuild the schema. Fix: create the function in a migration or remove the two lines, and add a CI step that applies all migrations to an empty Postgres.

### F69 (P2). The seed script reports SUCCESS while writing almost nothing

On a fresh database `bun scripts/seed-company.ts` printed "Status: SUCCESS … Employees Created: 26" while 1 of 26 auth users and 1 of 26 employees existed. Causes, all in `scripts/seed-company.ts`:

- No write checks its `error` result (every `supabase.from(...).upsert(...)` is awaited and ignored).
- Auth users are created first, but the sign-up trigger (`handle_new_user`, migration 0022) rejects any user after the first unless an employee row with that email already exists ("Sign-ups are closed"), and the employee rows need the auth users (FK). The two steps deadlock on a fresh database.
- The trigger-created HR employee row gets a random id, which then collides on `employees_user_id_key` with the seed's fixed id, so the whole employee batch is dropped; the `user_roles` batch fails the same way.
  To use the seed I had to pause the sign-up trigger as superuser, delete one row, and insert roles by hand. Fix: check every result and fail loudly, seed employees with `user_id = null` and `status = 'pending'` so the trigger links them, and add a seed test against a real database.

### F70 (P3). The Playwright suite never talks to a real backend

`tests/fixtures/playwright-fixtures.ts` signs in with hand-made JWTs (fake signature) and intercepts every `supabase.co` request in the browser, answering `/user_roles`, `/employees`, `/attendance_codes`, `/attendance_entries`, `/teams` and `/company_profile` with stubs and everything else with `[]`. The server functions call `auth.getClaims()` and would reject those tokens. So no e2e test can catch a server or database defect such as F17, F33 or F34; this extends F31.

## Responsiveness

### F71 (P1). The HR header does not fit at the documented desktop breakpoint

- `CONTEXT.md` reserves the horizontal nav for `lg` (1024px) and up and says it must not wrap. The HR nav has 13 items and needs about 1,366px.
- Measured page overflow (HR, every page): 1024px → 334px; 1100 → 258; 1180 → 178; 1240 → 118; 1280 → 78; 1366 → none. The header is 74px tall (labels wrap onto two lines) below 1366px.
- At 1280px the right end of the header, including the notification bell and Sign out, is pushed off-screen and a horizontal scrollbar appears (`evidence/hr-home-1280.png`).
- Manager: 108px overflow at 1024, none at 1280. Team lead: 7px at 1024, none at 1280. Employee: fine.
- Fix: raise the nav breakpoint for HR (or collapse groups under a "More" menu) and verify by test at 1024, 1280 and 1366.

### F72 (P1). Fails WCAG reflow at 320px on every page

At 320px wide every screen scrolls horizontally (14px on most pages; 26px on `/employees`, where the table is not inside a scroller; 39px on `/approvals`). The header's user block and check-in chip do not fit. 320 CSS px is what a 1280px window shows at 400% zoom.

### F73 (P2). Offboarding tab bar overflows on phones

`/employees/offboarding` at 375px overflows by 43px: the "All / Notice / Clearance / Draft / Settled" tab strip is not scrollable and the table is not wrapped.

### F74 (P2). Report on a phone: too few days visible, and the documented touch drawer is missing

At 375px the frozen employee column is 192px of a 311px scroller, so about three day columns show at once, with a 1,840px-wide table (`evidence/hr-report-375.png`). `CONTEXT.md` says tapping the frozen employee cell opens a full-month touch drawer with 44px targets. Tapping does nothing and the source has no drawer (see F60).

### F75 (P2). Touch targets on the phone-first screens

Measured at 375px on the screens `CONTEXT.md` calls the mobile persona: Home 5 of 19 interactive elements under 44px, Mark Attendance 18 of 54 (the calendar day cells are about 40px), My Requests 4 of 11, My Payslips 2 of 6. Elsewhere `/employees` has 40–50 targets under 24px (row checkboxes and small icon buttons), `/codes` 36 of 40 under 44px. Below 24px fails WCAG 2.2 target size (minimum).

### F76 (P3). Text under the 11px minimum

Elements with computed font size below 11px: Home 23, Report 38, Work Hours 54 (see F32).

### F77 (P3). Mobile navigation is an inline panel with weak semantics

`AppShell.tsx` implements the menu as an inline block, not the slide-out drawer described. The toggle has no `aria-expanded` or `aria-controls`; Escape does not close it (verified); focus stays on the toggle and the 20 menu links come after every other header control in tab order.

### F78 (P3). Text-size and motion preferences

With the root font size doubled (a user text-size setting, not browser zoom) the header controls move off-screen and the page overflows by about 1,390px. Browser zoom to 200% should land on the tablet layout, which passed at 768px. `animate-pulse` keeps running with `prefers-reduced-motion: reduce` (the "Tax Compliant" badge, F64).

## Accessibility

### F79 (P1). Controls with no accessible name (axe: critical)

- `/work-hours`: 51 date and time inputs with no label (the date picker and every per-employee shift start/end field).
- `/holidays`: the Edit and Delete icon buttons on each holiday row have no name (12 flagged; reproduces for the employee role too).
- `/chains`: the five "Add a team route…" selects have no label.
- `/salary-rules`: one button with no discernible text (axe flags it; I could not isolate it in the DOM).

### F80 (P1). Colour contrast fails AA, including the documented tokens

The repo's own accessibility test turns contrast off; with it on, axe reports on every screen. Distinct failing pairs:

- amber-700 `#bb4d00` on `#f8f0e4` = 4.44:1 (needs 4.5). This is exactly the "standard alert ink" `CONTEXT.md` prescribes for warnings and the pending chips, on every page.
- emerald-600 `#009966` on white 3.65:1 and on the page tint 3.48:1 (success text, "Tax Compliant"), and white text on the emerald-600 **Approve** button 3.65:1.
- White on green-600 `#16a34a` 3.29:1: the "Present" attendance cells, in light and dark themes.
- White on indigo-500 `#6366f1` 4.46:1 (WFH button and cells); muted text `#84888f` on near-white 3.5:1 (future-day cells); destructive `#db1c22` on its tint 4.24:1; amber-600 on white 3.19:1.
- Dark theme fixes most of these but `/employees` shows 25 failures, mostly destructive red `#c90019` on the dark surface at about 3.0:1, which contradicts the ">5:1" claim in `CONTEXT.md` (that claim covers destructive backgrounds, not red text).

### F81 (P2). The attendance calendar is not usable with a screen reader or efficiently by keyboard

Accessibility tree on `/mark`: the day cells are buttons named "1", "2", …, "17 P", "22 CL". There is no month, weekday or status wording (only a bare code), no `aria-current` on today, no grid role, no roving focus (30–31 separate tab stops), and the weekday header cells are plain text, not column headers. The brush toggles carry no `aria-pressed`. A pending request differs from an approved one only visually (dashed style).

### F82 (P2). The Report grid has 780–794 tab stops

Every cell is a focusable button; the table has no role, caption or roving tabindex. A keyboard user tabs through hundreds of stops (the scroll container itself is focusable, which is good).

### F83 (P2). Invalid or missing ARIA on three screens

- `/employees/offboarding`: five `aria-controls` point to ids that do not exist (axe: critical).
- `/system-health`: the scrollable table region is not keyboard-focusable (axe: serious).
- `/salary-rules` and `/settings/organization`: heading order skips a level.

### F84 (P3). Displayed data that is wrong or misleading, seen live

- Home shows "Compliance Guardrail — 100% Up to Date — Zero un-marked Loss of Pay days" as a literal string (`CockpitHome.tsx:428-432`) while the same page shows unmarked days.
- Home "Pending Approvals: 0 active" counts the viewer's own requests, while "Waiting for you: 1 pending" sits below it for the HR user (F84 supersedes the earlier "Pending Approvals" note).
- Mark Attendance summary shows "Payable Days: 1" 21 days into the month because implicit week-off and holiday credit is not counted (F60).
- The 10-day matrix marks Saturdays and Sundays "—" like an unmarked working day; the Mark calendar shows nothing at all for missing past days, although `CONTEXT.md` requires an explicit glyph.

### F85 (P3). Post-login landing page

Signing in lands on `/mark` (the calendar), not Home, for every role I tried.

### F86 (P3). What passed

- Skip link works and its target is focusable; a visible focus ring appeared on every one of the 40 tab stops sampled on `/mark`.
- One `h1` and one `main` on every page, a `banner` and `navigation`, unique page titles, `lang="en"`.
- The leave dialog has a name and description, labelled fields, a working focus trap and an inert background. Escape needed two presses only because the browser's native date field takes the first.
- The notification bell exposes `aria-expanded`, closes on Escape and returns focus.
- The sign-in form has `autocomplete` values; a failed login announces through the toast live region.
- Role guards, redirects and empty states behaved as designed.
