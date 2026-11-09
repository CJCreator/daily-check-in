# Runbook: Cutover to CheckInDaily as the internal HR and attendance system

Written 2026-10-30. Phase 7 of `.scratch/internal-hrms/spec.md`. Work through the steps in order and record the date, the person and the result next to each one. Do not start a step until the one before it is finished.

## Who does what

| Role | Person | Steps |
|---|---|---|
| Owner (decides, signs off) | | 0, 5, 6, 7 |
| Admin (system) | | 1, 2, 3 |
| HR (people, leave, payroll) | | 3, 4, 5 |
| Second confirmer for payroll publish and F&F (a different person from the preparer) | | 5, 6 |

## Step 0. Decisions to confirm before anything else

- [ ] **Retention periods.** `/data-retention` seeds 8 years for payroll, payslip, F&F and tax records and 3 years for attendance and leave. These are assumptions. Get your accountant's confirmation and change them there if needed.
- [ ] **HR can grant Admin.** Decided on 2026-10-30: HR keeps the `roles.assign` permission, so HR can grant and revoke the HR and Admin roles. Revisit only if you want Admin-only.
- [ ] **Payroll gaps you accept for the pilot.** F&F still uses the flat monthly TDS for a leaver's last month. Professional tax is shown but not deducted by the tax engine. Only FY 2025-26 tax slabs exist and they are applied to later years. Employer NPS is not tracked.
- [ ] **Pilot scope.** HR plus one team, one payroll month, running next to the current process.
- [ ] **Cutover date** and who is on call that day.

## Step 1. Bring the production database up to date (Admin)

Production was last known to be at migrations 0000 to 0038 plus 0052. Follow `docs/runbooks/production-catch-up-0060-0098.md` exactly:

1. Take a backup first (`docs/runbooks/backup-restore.md`).
2. Run `scripts/prod-preflight.sql` and read every BLOCK and WARN. If production is still below 0059, run `scripts/prod-catch-up-0039-0059.sql` first.
3. Run `scripts/prod-catch-up-0060-0098.sql`, then the preflight again (every migration should read `applied`), then `scripts/verify-production.sql` (no `FAIL` rows).
4. Check the cron jobs and set `app_config.app_base_url` to the real https address.

Things that cannot be undone by the script itself: the payout and GL tables are dropped (0078), `audit_logs` becomes append-only (0097), and demo requests are dropped (0088). Restore from the backup if you must go back.

**Not yet proven:** nothing has run on the hosted project. The script was proven only on local copies. Run it first on a staging copy of production if you have one (`docs/runbooks/staging-baseline.md`).

## Step 1a. Scheduled jobs: production configuration (OWNER ACTION)

The nine scheduled routes (`src/routes/api/public/cron/*.ts`) are inert until the items below are done. Every item marked OWNER ACTION needs a value or decision that is not in the repository. Do not guess these values; record who set each one and when in the cutover log.

- [ ] **OWNER ACTION: production base URL.** Set `app_config.app_base_url` (key `app_base_url`) to the production `https://` address. The value is not in the repository. Check: `select key, value from public.app_config where key = 'app_base_url';` returns one non-empty `https://` value.
- [ ] **OWNER ACTION: cron token.** Confirm `LOVABLE_CRON_SECRET` is set in the production environment. `LOVABLE_CRON_SECRET_PREVIOUS` is optional and only needed during a rotation. Record that it is set, never its value.
- [ ] **OWNER ACTION: cron secrets.** Confirm a `cron_secrets` row exists for each of the nine job names (`alumni_expiry`, `approval_timeouts`, `document_expiry`, `leave_accrual`, `leave_rollover`, `offboarding_advance`, `probation_review`, `retention`, `work_sessions`). `/go-live` reports missing ones. Record the names only, never the token values.
- [ ] **OWNER ACTION: heartbeat destination (decision D14, partial).** The alert channel and the dead-man-switch ping URL have not been provided. Once they are, set `CRON_HEARTBEAT_URL` to that URL. Until then, no ping is sent and no alert fires. All nine jobs share this one URL, so a successful ping means at least one job succeeded, not that each job ran. The owner decides whether a per-job URL is needed.
- [ ] **Schedules exist.** Check that each route has a pg_cron schedule: `select jobname, schedule, active from cron.job order by jobname;`. If a route has no schedule, record it in the cutover log. This runbook does not create schedules.
- [ ] **Unauthenticated probes are refused cheaply.** A request without a bearer header must return 401 and must not touch the database: `curl -i -X POST <OWNER ACTION: production base URL>/api/public/cron/work-sessions` should show `HTTP/2 401`.
- [ ] **Verify `cron_job_runs` after the first scheduled run.** Run `select job_name, status, started_at, completed_at, error_message from public.cron_job_runs where started_at > now() - interval '24 hours' order by started_at desc;`. Expect a `success` row for each job that has run in that window. Several jobs do not run every day: `work_sessions` runs hourly, `retention` weekly, `leave_accrual` monthly and `leave_rollover` yearly (31 December). Check those rows in the window that matches their schedule and record that they have been seen. Any `failure` row needs its `error_message` read and recorded before go-live.
- [ ] **Heartbeat received.** Once `CRON_HEARTBEAT_URL` is set, confirm the monitor records a ping after a successful run. A missing ping is a failure to investigate, not a reason to skip the check.

## Step 2. First admin and the go-live checklist (Admin)

1. Make sure at least one active person holds the `admin` role. If nobody does, grant it once with SQL (the preflight check B31 tells you), then use `/access` for everything after that. Record the grant in the cutover log.
2. Open `/go-live`. Fix every **fail** and read every **warn**. The checks that matter most:
   - two different people can confirm a payroll publish and F&F settlement (the preparer can never confirm their own run);
   - holidays exist for the current year for every location;
   - every attendance code that needs approval has an approval chain;
   - the base URL is https and the scheduled jobs have run.
3. Two checks cannot be done from the screen: the audit-log triggers and row security on every table. Run the SQL the page shows, or `scripts/verify-production.sql` check B02.
4. Re-run payroll for any month that was finalized before the two-person rule existed (the page lists them). Do not rely on those runs.
5. Copy the checklist text from `/go-live` into the cutover log.

## Step 3. People, teams and roles (Admin and HR)

1. Create locations at `/locations` (a default Head Office exists). Add each office's holidays at `/holidays` with the right location.
2. Create the teams and set the team leads (`/employees`, Teams section).
3. Load the people with the bulk upload (`/employees/bulk-upload`): join date is required, location is optional (blank means Head Office). Fix every row the preview rejects.
4. Set base salary and tax regime for everyone (`/employees/bulk-salaries`, and `/tax-declaration` for each person's own declaration).
5. At `/access`: give roles (HR and Admin need a reason), assign managers to their teams, and check the grant history afterwards.
6. Set each person's week-off and shift in Policies if they differ from the company default.
7. Re-open `/go-live` and confirm the People and Access sections show no fails.

## Step 4. Opening leave balances (HR)

1. Open `/balances-import` and download the template (it is filled with the real active employees and leave codes).
2. Type the opening balance for each person and leave code from the current records. The import **sets** the accrued balance to the number you enter, so uploading the same file again changes nothing.
3. Upload, read the preview (unknown people, bad numbers and duplicates are listed), then commit. Every balance is written as an audited adjustment with the reason you gave.
4. Download the result report and keep it with the cutover log. Check a sample of five people against the source.

Known gap: when a balance row does not exist yet and you leave carried-forward blank, the preview shows 0 but the system may carry forward last year's closing balance. Fill the carried-forward column for the first load.

## Step 5. Pilot month (HR plus one team)

1. Choose the pilot team and month. The team uses CheckInDaily for attendance, leave and corrections for the whole month. The current process keeps running for everyone.
2. During the month, HR checks weekly: `/home` team block, `/approvals`, `/requests`, `/audit-log` (Admin).
3. After month end, HR creates and calculates the payroll run for the pilot team (`/payroll-runs`). Resolve the blockers; do not override one without writing the reason.
4. Export the current process's payable days and open `/pilot-reconciliation`. Pick the run, upload the file and work through every row that **differs**. Each row shows probable causes drawn from the data (joiner, leaver, holiday, week-off, leave without pay, unmarked days, override). Decide, per row, whether the app or the current process is right and fix the cause (a missing holiday, a wrong join date, an unapproved leave).
5. **Sign-off rule (suggested):** every pilot employee matches on payable days, or the owner has accepted each remaining difference in writing. Net pay differences are explained.
6. Finalize as one person and have a second person publish. Issue Form 16 for one person and check the figures with the accountant.
7. Record the result in the cutover log, including any difference that is a product change request.

## Step 6. Cutover (Owner decides, everyone else executes)

Go only if: Step 1 and 2 are complete with no fails, Step 5 is signed off, the backup from Step 1 is less than a day old, and two payroll confirmers exist.

1. Announce the date and the time the old process stops taking entries.
2. Admin: take a fresh backup. HR: freeze the old process.
3. Load balances for anyone not covered in Step 4 and re-run `/go-live`.
4. Open the app to everyone: confirm sign-in works, `/home` shows, check-in works for one person per team.
5. First week: Admin checks `/go-live`, the scheduled jobs and `/audit-log` daily. HR answers questions.
6. First payroll after cutover: run the same reconciliation if the old process still produces a number, then finalize and publish with two people.

## Step 7. After cutover

- Keep the old records read-only for the period your accountant requires.
- Review `/data-retention` after the first dry run (it runs weekly and reports counts to Admin).
- Test once on the real environment what the unit tests cannot prove: issue one HR letter (PDF and stored document), upload and approve one reimbursement receipt, wait for one document-expiry or probation reminder.
- Log anything that surprised people and add it to the product backlog.

## Rollback

Before cutover (Steps 1 to 5): nothing in the old process changed, so stop and fix.
After cutover: restore the backup from the morning of cutover into a fresh project (`docs/runbooks/backup-restore.md`), re-point the app, and resume the old process. Entries made in the new system since the backup must be re-entered. The decision to roll back belongs to the owner.

## Cutover log

| Step | Date | Done by | Result and notes |
|---|---|---|---|
| 0 Decisions | | | |
| 1 Database catch-up | | | |
| 2 Go-live checklist | | | |
| 3 People, teams, roles | | | |
| 4 Opening balances | | | |
| 5 Pilot month and sign-off | | | |
| 6 Cutover | | | |
| 7 After cutover | | | |
