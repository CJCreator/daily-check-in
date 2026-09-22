# Wayfinder Map: Full re-audit (2026-09-21)

Label: `wayfinder:map`

## Destination

A ranked, evidence-backed remediation plan for the whole app. Read-only: nothing here has been fixed.

## Ground rules (agreed in the grilling session)

- Full re-audit. Prior `.scratch/*` decisions were treated as open and re-verified against code.
- Read-only. No source, test, doc, or migration changes until the owner approves items.
- Documented requirements (`CONTEXT.md`, ADRs) win over code. Mismatch = code bug unless the doc is stale, in which case ask first. `CONTEXT.md` and ADRs were NOT edited.
- No live database. Playwright e2e, a11y scans, and `tests/integration/real-db-policies.test.ts` were NOT run.
- No commits, no pushes. Uncommitted work untouched.

## Baseline (measured, not assumed)

| Check                                              | Result                                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `tsc --noEmit` (local TypeScript)                  | Clean                                                                                                   |
| `bun test tests/unit tests/integration tests/perf` | 159 pass, 2 skip, 0 fail (161 tests, 25 files)                                                          |
| `vite build`                                       | Succeeds (client + Cloudflare worker output)                                                            |
| `eslint .`                                         | 13,284 problems: 13,274 `prettier/prettier`, 9 `react-refresh/only-export-components`, 1 `prefer-const` |

## Decisions so far

- [Findings register, round 1](findings.md): F1–F14, ranked P0–P3, each with evidence and a proposed fix.
- [Findings register, round 2](findings-round2.md): F15–F32 from the continued audit (leave engine, RLS/column grants, backups, imports, tests). Retracts three round-1 suspicions.
- [Findings register, round 3](findings-round3.md): F33–F54 from the remaining logic modules and pages, plus amendments to F17, F18, F22 and F26.
- Reproduced with a script against the real code: F1, F2, F4, F6, F20, plus the `z.coerce.boolean()` quirk. Everything else is read from source or migrations, not run against a live database.

## Round 6: cross-role and cross-flow interactions (live)

Findings: [round 6, F87–F103](findings-round6.md). Run through the real login on the same local stack as round 5, reading the database after each step. Covered: leave request → team lead → manager/HR → attendance → payroll; reject; withdraw; skip-level override; attendance correction by team lead; 1-tap punch; role change; team-lead appointment; People-page offboarding; settled alumnus access; HR's own leave; the sweep triggered by opening Approvals; the leave-to-payslip effect on a September draft run.

NOT covered in round 6: the manager-stage approval path end to end (the seeded team chain skipped it, see F87), step-in by a manager over a team lead (unreachable because of F87), comp-off credit through a working day on a week-off, optional holiday claims, bulk onboarding and bulk salary flows, the full exit-settlement finalize (seeded records only viewed, not advanced), invitation email flows (no mail service in the local stack), notifications to Zoho Cliq, the payroll finalize/publish path (blocked by F33), and multi-role users (the UI cannot create them).

## Round 5: live run (responsiveness, accessibility, verification)

Findings: [round 5, F68–F86](findings-round5.md); screenshots in `evidence/`. Run against a disposable local Supabase (Docker) with the repo migrations and seed data, signing in through the real login form as HR, manager, team lead and employee. The live `.env` project was not touched.

Covered: every route each role can reach at 375, 768, 1024 and 1440 (plus 320, 1100–1366 for the HR header), axe with colour contrast on in light and dark themes for six screens, keyboard tab order and focus rings on `/mark`, the mobile menu, notification bell, one dialog, the sign-in error path, route guards for four roles, and live checks of F17 and F33.

NOT covered in round 5: a real screen reader (NVDA, JAWS, VoiceOver), Firefox and Safari, real touch devices, browser zoom at 200% and 400% (only viewport widths and a root font-size test), Windows high-contrast mode, the interior of the F&F, bulk upload, notify and profile dialogs, `/set-password` and the invitation flow (needs an email), the Alumni Vault (none exists), and printed or PDF output. Payroll pages were exercised with an empty run history except one August draft I created. The seed data has only nine attendance rows, so dense-data layouts (a full month of entries) were not seen.

## Coverage ledger, round 4 (supersedes earlier ledgers where they differ)

Findings: [round 4, F55–F67](findings-round4.md), plus amendments to F39, F42 and F44.

Newly read in round 4: `report.tsx` (195–650: data, locking, edit, export, bulk), `system-health.tsx` (40–200), `employees_.offboarding.tsx` (95–300: mutations and modals), `onboard.tsx` (40–150), `approvals.tsx` (74–330: sweep call, filters, mutations, batch), `my-payslips.tsx` (38–110), `payroll-runs.tsx` (60–135), `home.tsx` (whole), `WorkClock.tsx` (30–160), `home/ChainIssues.tsx` (whole), `home/TodayStatus.tsx` (1–120), `EmployeeProfileDialog.tsx` and `NotifyDialog.tsx` (grep of data exposure and calls), `HrWorkHoursDashboard.tsx` (60–200), `holidays.tsx` (60–130), `employee.functions.ts` (save/offboard/statutory handlers), `leave-rules.functions.ts` and `templates.functions.ts` handlers, and RLS text for `payslips`, `payroll_runs`, `approval_chains`.

Still NOT read after round 4 (do not treat as clean):

- Rendering and lower sections of large pages: `report.tsx` (1–195 and 650–1019: the grid cells, drawers and dialogs), `settings_.organization.tsx` (roughly lines 280–1545: forms and cards; only the mutation wiring was seen), `employees_.offboarding.tsx` (300–847), `approvals.tsx` (330–810), `home/ApprovalInbox.tsx` (rendering), `mark.tsx` (470–628), `home/CockpitHome.tsx` (300–439), `home/TodayStatus.tsx` (120–236), `employees.tsx` (335–983), `holidays.tsx` (130–524), `HrWorkHoursDashboard.tsx` (200–1280), `payroll-runs.tsx` (135–647 except the publish modal), `system-health.tsx` (200–498), `my-payslips.tsx` (110–228), `requests.tsx` (215–468), `onboard.tsx` (150–311), `profile.tsx` (most), `codes.tsx`/`chains.tsx`/`salary-rules.tsx` rendering.
- Small components: `StatusChip.tsx`, `StagePanel.tsx`, `RequestHistory.tsx`, `ThemeToggle.tsx`, `HomeBits.tsx`, `NotificationBell.tsx` (keyboard handling), the rest of `EmployeeProfileDialog.tsx` and `NotifyDialog.tsx`, `router.tsx`, `index.tsx`, `auth.tsx` (form rendering), everything under `src/components/ui/`.
- Bulk flows: `BulkUploadFlow.tsx`, `employees_.bulk-upload.tsx`, `employees_.bulk-salaries.tsx`, `bulk-upload.ts`, `bulk-employees.ts`, the commit path of `bulk-onboarding.functions.ts`.
- Database and docs: unchanged from round 3.
- Runtime: nothing observed in a browser. Responsiveness and accessibility are the next stage and rest only on the static scans so far.

## Coverage ledger, round 3 (kept for history)

Findings: [round 3, F33–F54](findings-round3.md). Reproduced in round 3: F34 (stale deductions). F33 is proven from git history and a repo-wide search, not from a run.

Newly read in round 3, in full unless noted:
`worktime.ts`, `worktime.server.ts`, `blockers.server.ts`, `approval.ts`, `stage-view.ts`, `departments.ts`, `notify.server.ts`, `data.ts` (all queries), `payroll.functions.ts` (whole file), `approvals.functions.ts` (whole file), `fnf.functions.ts` (settings, offboarding, clearances, calculate, finalize; the PDF/certificate renderers only skimmed), `holidays.functions.ts` (claim/quotas), `bulk-salaries.functions.ts` (commit path), `nav.ts` (whole file), `server.ts`, `error-capture.ts`, `error-page.ts`, `__root.tsx` (shell), `chain-flow.server.ts` (whole file read across rounds), plus the parts of `mark.tsx` (1–470), `CockpitHome.tsx` (60–300), `ApprovalInbox.tsx` (grep of the batch logic), `requests.tsx` (presets), `chains.tsx` (save/remove), `codes.tsx` (save/delete/archive), `salary-rules.tsx` (save/override), `employees.tsx` (mutations, row gating), `holidays.tsx` (import), `ErrorBoundary.tsx` (details panel), `HrWorkHoursDashboard.tsx` (settings writes), plus RLS text for `work_sessions`, `work_breaks`, `fnf_*`, and a repo-wide pattern scan of all `src/routes` and `src/components` for unsafe HTML, popups, missing mutation error handlers, missing query error states, direct browser writes and `any`.

Still NOT read after round 3 (do not treat as clean):

- Page and component bodies: `report.tsx` (only imports, export and permission wiring), `settings_.organization.tsx` (1,545 lines, only the logo grep), `system-health.tsx`, `employees_.offboarding.tsx`, `onboard.tsx`, `profile.tsx`, `my-payslips.tsx` (first 60 lines), the rest of `holidays.tsx`, `payroll-runs.tsx` (publish modal only), `employees.tsx` (most rendering), `mark.tsx` (470–628), `CockpitHome.tsx` (300–439), `ApprovalInbox.tsx` (most rendering), `approvals.tsx`, `TodayStatus.tsx`, `ChainIssues.tsx`, `HomeBits.tsx`, `WorkClock.tsx`, `EmployeeProfileDialog.tsx`, `NotifyDialog.tsx`, `StagePanel.tsx`, `RequestHistory.tsx`, `StatusChip.tsx`, `ThemeToggle.tsx`, `router.tsx`, `index.tsx`, and everything under `src/components/ui/`.
- Logic: `bulk-onboarding.functions.ts` (commit path), `bulk-upload.ts` (most), `bulk-employees.ts`, `leave-rules.functions.ts` and `templates.functions.ts` handlers, `fnf.functions.ts` PDF/certificate renderers, `pdf.server.ts` body.
- Database: `leave_requests`, `leave_request_events`, `payroll_runs`, `payslips` table, `notifications`, `user_roles` write policies, `cron_secrets`, and every `SECURITY DEFINER` function body except `can_edit_attendance`. The final per-table policy state was still not reconstructed.
- Docs: ADRs 0001–0008, 0012–0018, 0020–0025 and the docs folder were not compared against code beyond the items cited.
- Runtime: nothing was observed in a browser; responsiveness and accessibility are the next stage and are entirely unverified. No e2e, a11y or live-database test was run.

## Coverage ledger, round 2 (kept for history)

Newly inspected in round 2:
`2aaadca` (the formerly uncommitted work, full diff for the `*.functions.ts` files, `data.ts`, cron routes), all four cron routes, `leave-balance.server.ts` (accrual, rollover, comp-off), `chain-flow.server.ts` (sweep tail), `approvals.functions.ts` (`punchAttendance`, `overrideAttendanceEntry`, part of the submit/decide code), `payroll.functions.ts` (create/finalize/download), `fnf.ts`, `fnf.functions.ts` (draft calculation, alumni, settle guard), `onboarding.server.ts`, `onboarding.functions.ts`, `notify-email.functions.ts`, `email-templates.ts`, `pdf.server.ts` (head), `error-capture.ts`, `lovable-error-reporting.ts`, `timezone.ts`, `roles.ts`, `nav.ts`, `routes/_authenticated/route.tsx`, `set-password.tsx`, `auth.tsx` (auth calls), `AppShell.tsx` (idle timeout), `NotificationBell.tsx`, `holidays.tsx` (import), `scripts/backup-db.ts`, `scripts/grant-admin.ts`, RLS/grant text for `attendance_entries`, `employees`, `payslips` storage, `leave_balances`, `fnf_*`, ADRs 0009/0010/0011/0019, `tests/integration/real-db-policies.test.ts`, three e2e/a11y specs.

Still NOT inspected after round 2 (do not treat as clean):

- Page components: `home`, `mark`, `requests`, `report`, `approvals`, `employees`, `employees_.offboarding` (only two lines), `chains`, `codes`, `salary-rules`, `system-health`, `settings_.organization`, `my-payslips` (first 60 lines), `onboard`, `profile`, `work-hours`, everything under `src/components/home/`, `HrWorkHoursDashboard`, `WorkClock`, `EmployeeProfileDialog`, `NotifyDialog`, `ErrorBoundary`.
- Logic modules: `worktime.ts`, `worktime.server.ts`, `departments.ts`, `approval.ts`, `stage-view.ts`, `blockers.server.ts`, `notify.server.ts` (webhook only), `bulk-onboarding.functions.ts` (validation part only), `bulk-salaries.functions.ts` (commit path), `bulk-employees.ts`, `data.ts` (queries beyond company profile), `approvals.functions.ts` lines 58-330, 470-930, 1096-1296, `fnf.functions.ts` (clearance/certificate/PDF sections), `payroll.functions.ts` (calculate, publish rendering, overrides).
- Database: the final per-table policy state was not reconstructed; I read the policies for `attendance_entries`, `employees`, `payslips` storage, `leave_balances`, `fnf_*`, `teams`, `manager_teams`, `company_profile` only. Not read: `leave_requests`, `leave_request_events`, `payroll_runs`, `payslips` table, `notifications`, `work_sessions`, `work_breaks`, `audit_logs` write path, `cron_secrets`, `user_roles` write policies, and the `SECURITY DEFINER` function bodies other than `can_edit_attendance`.
- Runtime behavior: responsiveness, focus order, contrast and screen-reader behavior were not observed (needs a live browser and app); e2e, a11y and live-database tests were not run.
- Docs: ADRs 0001–0008, 0012–0018, 0020–0025, `docs/PROJECT-DOCUMENTATION.md`, `docs/AUDIT-2026-09-17.md`, `docs/SEEDED-ONBOARDING-GUIDE.md`, `docs/runbooks/admin-recovery.md`, `README.md`, `src/routes/README.md`, `scripts/seed-company.ts`, `scripts/Redesign audit.txt` (header only) were not compared against code.

Two follow-ups this environment could resolve next: reading the remaining logic modules and page components (largest remaining share), and reconstructing final RLS per table from the migrations.

## Coverage ledger, round 1 (kept for history)

Inspected in full or near-full:
`src/lib/security.ts`, `src/lib/payroll.ts`, `src/lib/attendance.ts`, `src/lib/cron-runs.server.ts`, `src/lib/validation.ts`, `src/lib/company.functions.ts`, `src/lib/notify-email.functions.ts`, `src/lib/profile.functions.ts`, `src/lib/onboarding.functions.ts` (head), `src/integrations/supabase/{auth-middleware,cron-auth,client.server,auth-attacher}.ts`, `src/start.ts`, `src/routes/api/public/cron/approval-timeouts.ts`, migration `0033`, `vite.config.ts`, `supabase/config.toml`.

Sampled or surveyed only (grep / partial read):
all `*.functions.ts` (auth-middleware and role-check counts per file; 5 of 14 files read closely), all migrations (grep for permissive policies and `SECURITY DEFINER`; the final per-table policy state was NOT reconstructed), UI convention drift (grep counts), `payroll-runs.tsx` publish flow, `.gitignore`, `.env` (key names only, values not read).

NOT inspected — do not treat these as clean:

- Route components other than the two above: `home`, `mark`, `approvals`, `report`, `requests`, `employees*`, `holidays`, `chains`, `codes`, `salary-rules`, `system-health`, `work-hours`, `my-payslips`, `onboard`, `profile`, `AppShell`, and all other components.
- Client state management and React Query cache/invalidation behavior; routing guards (`route.tsx`, `nav.ts`, `roles.ts`).
- Responsiveness and accessibility at runtime (needs a browser; no live app was driven). Only static grep of focus/outline patterns was done.
- Leave engine, accrual, rollover, comp-off, F&F math (`fnf.ts`, `fnf.functions.ts`), PDF generation, storage policies, notifications, work-session/worktime code, the three other cron routes (only the diff stat and the shared pattern are known), bulk onboarding/salary parsers.
- The 12 tracked-file modifications in the working tree: I ran `git diff` but it returned no output in this environment, so those diffs were not reviewed. Only the untracked new files were read.
- All e2e, a11y, perf-runtime, and real-DB tests: contents not read beyond `tests/README.md` and file names.
- ADRs 0001–0025, `docs/*.md`, runbooks: only `CONTEXT.md` and the two prior maps were read.

**The review is therefore NOT complete.** It is a verified sample with high-signal findings, not an audit of the whole app.
