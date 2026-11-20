# Issue inventory — analysis baseline (2026-10-30)

Initial deliverable for REQ-025. Consolidates and de-duplicates three sources:

- **Runtime sweep (UIS-nn)**, orchestrator: 7 seeded personas (HR admin, manager, team lead, employee, notice-period employee, alumni, pending team lead) signed in to the local stack. Every nav page was captured at 1440 px and 390 px (Pixel 7 emulation), and all 36 authenticated routes were probed directly at 1440 px. The run recorded console errors, failed requests, axe WCAG 2 A/AA violations, overflow and tap targets. Screenshots and `results.json` are in `../ui-sweep/` (outside the repo). No request left `localhost:8080` / `127.0.0.1:54321`.
- **REPO-001 (ISS-nn)**: static, `engineering/repo-analysis.md`.
- **ARCHAN-001 (A-n, U-n)**: static, `engineering/architecture.md`.

"Verified" means **R** = reproduced in the running app, **S** = static code/DB evidence, **R+S** = both. Severity: blocker > major > minor > cosmetic.
Not yet covered: an admin-only persona (none seeded), dark theme, tablet width, and any action that mutates data (create/approve/publish). The sweep only reads.

## 1. Blockers for seeded E2E (environment and seed)

| ID | Sev | Issue | Evidence | Verified | Same as |
|---|---|---|---|---|---|
| ISS-01 | blocker | Seed `supabase_client` mode fails on a clean stack. The first `createUser` fires the bootstrap trigger, which inserts `(uid, hr_admin)`. The `user_roles` upsert has no `onConflict`, so it collides with that row. | `scripts/seed-company.ts:2726-2732`; `0022:13-36` | R+S | ARCHAN finding 1 |
| ISS-02 | blocker | Seed inserts the June 2026 run as `published`, then its payslips. Trigger 0082 refuses the payslips. Payslip rows also omit NOT NULL `deductions`, so the run shows total deductions 3,800 while the row shows 0.00. | `seed-company.ts:1978-1990,2884-2892`; `0082:119-122` | R+S | — |
| ISS-03 | major | Seed is not idempotent. GoTrue's "already **been** registered" is not matched (`:2646-2649`). Upserts without `onConflict` (`manager_teams`, `company_profile`, `teams`, `employees`, balances, requests …) fail on re-run. | `seed-company.ts:2564-2891` | R+S | — |
| ISS-04 | major | SQL/`DATABASE_URL` mode creates no `auth.users`, so no persona can sign in. | `seed-company.ts:2022-2336,2478-2527` | S | DEC-1 corrected |
| ISS-09 | major | Seed and dev server can reach the hosted project. Bun auto-loads `.env`; precedence is `LOVABLE_DB_MIGRATION_URL` > `DATABASE_URL` > `SUPABASE_URL`; Playwright reuses any server on :8080. | `seed-company.ts:2479-2480,2529`; `playwright.config.ts:56` | R+S | RISK-001 |
| ISS-05 | major | No admin-only user and no second HR/Admin user are seeded, so the D11 second-person steps and the admin flows cannot run. | FACT-1 | R+S | Q-01 |
| ISS-07 | major | Seed leaves Phase 6 data empty: documents, assets, letters, claims, tax declarations, onboarding tasks, work sessions, notifications, salary history, a second location. Only one payroll run (one employee). | repo-analysis.md | S | — |
| ISS-06 | minor | Alumni window is 180 days in the seed vs 90 (D6). Harish Pillai (settled 2026-06-30) can still sign in today. | `seed-company.ts:1718` | R+S | C-1 |
| ISS-08 | minor | Seed `designation` has no column to land in. | `seed-company.ts:379` | S | — |
| ISS-28 | minor | Every E2E and a11y spec runs on mock JWTs; `tests/a11y/landing.spec.ts` scans `/`, which now redirects to `/auth`. | `playwright-fixtures.ts:51`; `landing.spec.ts:8` | S | FACT-3 |

## 2. Functional, data and permission defects

| ID | Sev | Roles | Issue | Evidence | Verified | Same as |
|---|---|---|---|---|---|---|
| UIS-01 | major | all | Every signed-in screen gets **403 on `company_profile`**. The browser query selects `logo_pdf_url`, which `authenticated` cannot read: 0045 added the column after 0033's column grants. The error is discarded, so brand name, logo, payslip title and display aliases are blank app-wide. | `src/lib/data.ts:128-143`; `0045:47`; `0033:36` | R+S | — |
| UIS-02 | major | HR | **HR Reports does not load:** "Couldn't load this — permission denied for table employees". The server function (user JWT) selects `classification` and filters `deleted_at`; `authenticated` has no grant on either. Raw DB text is shown. | `src/lib/hr-reports.functions.ts:47-51` | R+S | — |
| UIS-03 | major | HR | **"Your leave balance" lists all 26 employees' balances** as HR's own, on Home and Requests, desktop and mobile. `leaveBalancesQuery` has no employee filter and relies on RLS. React also warns about duplicate keys. Any balance check built on this query uses wrong rows. | `src/lib/data.ts:681-689`; `src/components/LeaveBalanceSummary.tsx:42`; `../ui-sweep/shots/hr_admin/requests-1440.png` | R+S | — |
| UIS-04 | major | alumni | **Alumni navigation is broken.** My Documents (exit letters) redirects to Home; bottom nav shows Attendance and Requests, which redirect; a **Check In** pill is offered to a settled ex-employee. | `route.tsx:36`; `nav.ts:198`; `../ui-sweep/shots/alumni/home-390.png` | R+S | A-1, ISS-13, A-5 |
| ISS-10 | major | admin | Admin cannot reach settings, data retention or system health (nav, guard and `isHrAdmin` page checks), despite holding `settings.manage`/`system.health`. No Manage hubs for admin. | `nav.ts:175,454-465`; `settings_.organization.tsx:55,113`; `system-health.tsx:50,123` | S | A-2, C-10 |
| ISS-11 | major | admin | Admin has no self-service permissions (mark attendance, apply leave …) but its nav lists them. | live `role_permissions` | S | — |
| ISS-12 | major | admin | Admin lacks `fnf.settle`, so it cannot be the second person for F&F. *Correction to REPO-001: admin **does** hold `payroll.publish` (0082:18).* | live `role_permissions`; `0084:49-51` | S | — |
| ISS-15 | major | HR, admin | A stuck HR approval stage notifies `hr_admin` users only, possibly the requester; stages can route only to `hr_admin`. | `chain-flow.server.ts:151-153,273-285` | S | — |
| ISS-17 | major | — | With an empty `user_roles`, `/auth` offers sign-up and the first account becomes `hr_admin`. | `auth.tsx:49-55`; `0022:13-39` | S | RISK-011 |
| UIS-05 | major | team lead, manager, HR | "Team today" **pre-ticks every unmarked teammate**, so one click on "Mark N as P" marks them all present. | `../ui-sweep/shots/team_lead/home-1440.png` | R | — |
| UIS-14 | minor | manager, team lead | Route guard admits pages whose page check then refuses ("Only HR / Admin can upload or change base salaries."). Affects manager on `/employees/bulk-salaries`, `/employees/bulk-upload`, `/onboard`. Dead-end screens. | `../ui-sweep/shots/manager/probe-employees_bulk_salaries-1440.png` | R | A-3, U-3 |
| UIS-15 | minor | all | Denied routes **redirect silently to /home** with no message (27 routes for employees, 30 for alumni). | sweep probes | R | — |
| A-3 | minor | team lead | Command palette offers `/employees`, which the guard denies. | `command-palette.ts:110` | S | — |
| A-4 | minor | all | Header nav never lists Tax Declaration, Reimbursements, Holidays or Profile; only the palette or direct URLs reach them. | `nav.ts:203-222`; sweep nav lists | R+S | — |
| ISS-14 | minor | admin | No idle timeout for an admin-only session. | `AppShell.tsx:135-144` | S | A-7 |
| ISS-16 | minor | — | Two `primaryRole` functions with different semantics. | `nav.ts:49-60` vs `roles.ts:47-52` | S | — |
| ISS-18 | minor | — | 11 server functions have no caller (asset history, salary history …). | repo-analysis.md | S | — |
| ISS-19 | minor | HR | Directory has no department filter; `teams.department` unseeded. People & Teams header says "across 5 Teams" with 4 seeded. | `employees.tsx:39-51` | R+S | — |
| ISS-20 | minor | — | Probation reminder goes to the reporting manager or team lead, not the manager. | `onboarding-checklist.server.ts:156-164` | S | — |
| UIS-21 | minor | — | Column-grant drift has no test. Non-sensitive columns added after column-scoped grants are unreadable by the browser role: `company_profile.optional_holiday_quota`, `logo_pdf_url`; `employees.classification`, `deleted_at`, `is_archived`, `alumni_access_until`. | DB catalog query | R | UIS-01, UIS-02 |
| ARCH-D | minor | — | `types.ts` lacks RPCs `transition_request`, `request_regularization`, `lock_leave_balance` and the 0083/0086 `leave_requests` columns; `as any` hides it. | `types.ts`; `useApprovalsData.ts:274,303` | S | RISK-009 |
| ARCH-P | minor | HR | "Export Bank Payout" is still offered, though D10 deleted payouts (owner call). | `RunToolbar.tsx:147`; payroll screenshot | R+S | — |

## 3. UI and UX defects

| ID | Sev | Roles / width | Issue | Evidence | Verified | Same as |
|---|---|---|---|---|---|---|
| UIS-11 | major | HR, desktop | **People & Teams table:** each row has an inline team dropdown and four stacked role checkboxes (~130 px rows, one-click role and team changes in a directory list); "Joined" dates and the "Employee ID" header wrap; team lead's "Employee" box is unticked while everyone else's is ticked and locked; no Admin option; "Notify" disabled with no reason; red "Offboard" link on every row. | `../ui-sweep/shots/hr_admin/probe-employees-1440.png` | R | — |
| U-8 / UIS-20 | major | desktop | **Inconsistent content width:** Requests, Codes, Data Retention, Holidays, Documents, Payslips sit in a 768 px column on a 1440 px screen, with wrapped table cells. Home, People & Teams, Payroll and Work Hours use full width. | `AppShell.tsx:551-554`; HR desktop sheets | R+S | — |
| UIS-12 | minor | HR, desktop | Payroll register table is clipped at the right edge (net pay cut off) with no visible scroll affordance; employee name wraps. | `../ui-sweep/shots/hr_admin/probe-payroll_runs-1440.png` | R | U-7, ISS-25 |
| U-7 / ISS-25 | minor | narrow | Tables clip or scroll in regions keyboard users can't reach (`TeamsSection`, `PermissionMatrix`, `PayslipTable`, `ReportGrid`, 17 raw tables). | `TeamsSection.tsx:35` … | S | — |
| UIS-06 | minor | all, home | Status chip "Present (Office)" / "Work From Home" sits beside "0h 00m", "0% of shift target" and "Start Day" buttons; the attendance mark and the clock session read as contradictory. | `employee/home-390.png`, `team_lead/home-1440.png` | R | — |
| UIS-08 | minor | all, home | Check-in offered three ways on one screen: header pill, "Me" card pill, Start Day (Office/WFH). | same | R | — |
| UIS-07 | minor | team lead | "Compliance Guardrail — 21 Unmarked Days … Contact lead." tells a team lead to contact the lead; jargon heading. | `team_lead/home-1440.png` | R | ISS-22 |
| UIS-09 | minor | all, 390 px | Two navigation systems on mobile (hamburger drawer and bottom tab bar with "More"); the header crams 7 icon buttons including an unlabelled monitor icon. | `*/home-390.png` | R | U-6 |
| UIS-13 | minor | approvers, 390 px | Approvals on mobile shows keyboard hints ("K navigate • A approve • R reject") and a prominent "Approve All (3)". | `hr_admin/approvals-390.png` | R | — |
| UIS-10 | minor | all | Raw ISO dates throughout ("2026-11-04", "Team today — 2026-10-30", "No work clock sessions recorded for 2026-10-30" wrapping mid-date; "2024-/02-10" in tables). | multiple screenshots | R | — |
| UIS-16 | minor | all | a11y: colour-contrast (serious) on the Attendance calendar day label (`#mark-day-29 .text-[11px]`) and the Report grid; mobile tap targets below 24 px ("View workflow history" 17 px, "View your requests" 14 px tall). | axe results in `results.json` | R | — |
| A-6 | minor | 1024-1399 px | Desktop nav appears only from 1400 px; laptops get the drawer (owner decision). | `AppShell.tsx:368` | S | REQ-020 |
| U-3 | minor | all | Five different "no access" wordings and styles. | architecture.md | R+S | UIS-14 |
| U-5 | cosmetic | all | Role badge renders literal brackets: `[HR]`, `[TEAM LEAD]`, `[ALUMNI]`. | `AppShell.tsx:563-566` | R+S | — |
| U-1 / ISS-21 | minor | all | Legacy "Attendance Tracker" in page titles (home, approvals, policies, settings, system health) and logo fallback. | `home.tsx:16` … | S | — |
| U-2 | minor | HR | System Health has no shell title and nests its own container and h1. | `system-health.tsx:125-140` | R+S | — |
| U-4 | minor | all | Title casing and naming drift between nav, h1 and `<title>`. | architecture.md | S | — |
| UIS-19 | minor | employee, HR, alumni | Marketing-style headings and boilerplate ("Employee Financial Vault", "HR Operations: Monthly Payroll & Statutory Settlement Cockpit", "Statutory withholding complies with…"); amounts without ₹. | payslips, payroll, alumni screenshots | R | ISS-22 |
| UIS-17 | cosmetic | all | Monospace numerals mixed into Inter UI (timer, salaries, dates, codes). | multiple | R | — |
| U-10 | minor | all | Raw DB error text in toasts and error states (83 toast sites; UIS-02 is a live example). | `usePayrollExports.ts:90` … | R+S | — |
| U-9 | cosmetic | all | Toasts use `shadow-lg` and ignore the theme. | `sonner.tsx:7-20` | S | — |
| ISS-24 | minor | — | Queries without loading/error handling (`mark.tsx`, `LeaveRequestSheet`, `CockpitHome` …). | repo-analysis.md | S | REQ-019 |
| ISS-26 | minor | — | 338 hard-coded palette classes; no success/warning/info tokens. | repo-analysis.md | S | — |
| ISS-27 | cosmetic | — | `shadow-xs` tab buttons; prohibited `Badge` on profile. | `system-health.tsx:144` | S | — |
| ISS-23 | cosmetic | — | Decorative pulses, one ignoring reduced motion. | `requests.tsx:286` | S | — |
| UIS-18 | cosmetic | all | `inter-latin-var.woff2` preload is never used (console warning on every page). | console | R | — |
| U-11 | minor (test) | — | Only 10 `data-testid`; seeded E2E must use role and label locators. | `grep data-testid` | S | — |

## 4. Debt and documentation

| ID | Sev | Issue | Status |
|---|---|---|---|
| ISS-29 | minor | `bun run lint` failed only because of the orchestrator's temporary `logs/*.ts` (now deleted). Two `react-hooks/exhaustive-deps` warnings remain at `useApprovalsActions.ts:96,152`. | partly resolved |
| ISS-30 | cosmetic | `node_modules/@typesafe-ai/sdk` still installed though not in `package.json`. | open |
| ISS-31 | minor | FACT-2 stale (fixed in requirements.md); flow count is 70, not 74; many `spec.md` line references stale. | partly resolved |
| C-1..C-10 | minor | Seed, guide and spec conflicts (alumni window, Frontend chain step 2, timeout auto-approve vs escalate …). | pending Q-04 |

## Counts

| Severity | Count |
|---|---|
| blocker | 2 |
| major | 17 |
| minor | 37 |
| cosmetic | 7 |
| **total (after de-duplication)** | **63** |
