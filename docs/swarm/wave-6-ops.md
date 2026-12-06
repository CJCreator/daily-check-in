# Wave 6: Reimbursements, scheduled jobs, backups, sign-in, privacy and docs

Goal: money-out on claims is controlled, failures are loud, and data is recoverable and lawful.

Setup: `bun install`

Whole-plan check: `bun run typecheck && bun run lint && bun run test:unit && bun run build`

Read `docs/swarm/README.md` first. CONTEXT.md defines the terms used here: Reimbursement Claim, Claim Category, Possible Duplicate Claim, Scheduled Job, Overdue Job, Complete Backup, Two-Step Sign-In, Statutory Retention Period and Data Request.

## 1. Claim rules

- Deliver:
  - Each Claim Category has a per-claim cap, and claims over it are refused.
  - Each Claim Category has a taxable flag. Taxable approved amounts go through TDS as taxable pay, and the "Reimbursements are not taxed" text is corrected.
  - Optional bill number and vendor GSTIN fields.
  - Possible Duplicate Claim flag shown to the approver.
  - Claims above a configurable amount need one extra approval.
  - Submit is disabled from the first click, so double-clicking can't file the claim twice.
  - Withdraw asks for confirmation.
  - The claim form shows inline field errors with `aria-invalid`, not only toasts.
  - A failed cleanup of an orphaned receipt is logged.
  - The receipt upload size limit is raised or lowered so it fits Vercel's request-size limit. Uploading directly to storage is fine.
- Files:
  - `src/lib/reimbursements.ts`
  - `src/lib/reimbursements.functions.ts`
  - `src/lib/reimbursements.server.ts`
  - `src/features/reimbursements/`
  - `src/routes/_authenticated/reimbursements.tsx`
  - `drizzle/migrations/0136_claim_rules.sql`
  - `tests/unit/claim-rules.test.ts`
- Check: `bun test tests/unit/claim-rules.test.ts && bun run typecheck`
- Difficulty: hard
- Note: claim notifications stay in-app only, which was the owner's choice.

## 2. One timer, and every job watched

- Deliver:
  - The database timer is the only schedule. `.github/workflows/cron.yml` keeps only manual `workflow_dispatch` and fails when its secrets are missing.
  - All 10 jobs are in `SCHEDULED_JOBS`, each with its own expected interval.
  - A 401 rejection is recorded as a failed run.
  - Heartbeats go per job, using a per-job URL or a job name in the ping, as ADR 0006 asks.
- Files:
  - `.github/workflows/cron.yml`
  - `src/lib/cron-health.ts`
  - `src/lib/cron-job.server.ts`
  - `tests/unit/cron-health.test.ts`
  - `tests/unit/cron-job.test.ts`
- Check: `bun test tests/unit/cron-health.test.ts tests/unit/cron-job.test.ts`
- Difficulty: routine

## 3. Complete Backup, nightly

- Deliver:
  - A scheduled GitHub workflow runs nightly. It backs up the tables, the storage buckets (payslips, documents, logo) and the auth users to a private bucket, encrypted.
  - A restore drill covers files and logins.
  - The runbook that ADR 0005 and the backup script refer to now exists.
- Files:
  - `scripts/backup-db.ts`
  - `scripts/restore-db.ts`
  - `scripts/dr-drill.ts`
  - `.github/workflows/backup.yml`
  - `docs/runbooks/backup-and-restore.md`
  - `tests/unit/backup-restore.test.ts`
- Check: `bun test tests/unit/backup-restore.test.ts` (the test asserts that buckets and auth users are in the backup manifest)
- Difficulty: hard

## 4. Two-Step Sign-In for HR and Admin

- Deliver:
  - Supabase TOTP enrolment and challenge.
  - HR and Admin roles can't reach any authenticated page until they have enrolled and passed the challenge (AAL2). Others can enrol optionally.
  - A recovery path is documented in `docs/runbooks/admin-recovery.md`.
  - The comment in `auth.tsx` that cites migration 0106 for the signup lockdown is corrected to 0115.
- Files:
  - `src/routes/auth.tsx`
  - `src/routes/mfa.tsx`
  - `src/routes/_authenticated/route.tsx`
  - `src/lib/mfa.ts`
  - `docs/runbooks/admin-recovery.md`
  - `tests/unit/mfa-gate.test.ts`
- Check: `bun test tests/unit/mfa-gate.test.ts && bun run typecheck`
- Difficulty: hard

## 5. Privacy and retention

- Deliver:
  - Retention policies for former employees' personal data (PAN, bank details, address, date of birth, documents, storage files, issued letters): keep for the Statutory Retention Period, then anonymise. Use a `retention_years` setting, defaulting to 8, until the CA confirms the right number.
  - An HR Data Request log (see, correct, erase), with a due date and status.
- Files:
  - `src/features/retention/`
  - `src/lib/data-request.functions.ts`
  - `src/routes/_authenticated/data-requests.tsx`
  - `drizzle/migrations/0137_pii_retention_and_data_requests.sql`
  - `tests/unit/pii-retention.test.ts`
- Check: `bun test tests/unit/pii-retention.test.ts && bun run typecheck`
- Difficulty: hard

## 6. Docs and small operations fixes

- Deliver:
  - Amend ADR 0005 to say signup bootstrap was removed in 0115, and ADR 0025 to match the alumni state the code actually uses.
  - Fix the stale job counts in `docs/PROJECT-DOCUMENTATION.md` and `docs/PRODUCT-GUIDE.md`.
  - The health check treats a 401 or 403 as down.
  - The Cliq "announcement failed" audit write checks its result.
  - The Cliq card title no longer hard-codes "Leave Approval Needed" for every `approval_waiting` alert.
  - Mark `docs/SWARM-EXECUTION-PLAN.md` as superseded by `docs/swarm/`, and note that its split-shift design was dropped because the app keeps one session per day.
- Files:
  - `docs/adr/0005-admin-recovery-and-zero-admin-guardrails.md`
  - `docs/adr/0025-post-exit-alumni-vault-access-governance-and-immutability.md`
  - `docs/PROJECT-DOCUMENTATION.md`
  - `docs/PRODUCT-GUIDE.md`
  - `docs/SWARM-EXECUTION-PLAN.md`
  - `src/routes/api/public/health.ts`
  - `src/lib/notify-email.functions.ts`
  - `src/lib/notify.server.ts`
- Check: `grep -q "0115" docs/adr/0005-admin-recovery-and-zero-admin-guardrails.md && grep -qi "superseded" docs/SWARM-EXECUTION-PLAN.md && bun run typecheck` (derived)
- Difficulty: lookup

## Later, within 30 days of go-live (not in this swarm)

- Enforce the Content-Security-Policy in `src/server.ts`, removing `unsafe-inline` for scripts, and test the sign-in screens.
- Add a Cloudflare Turnstile check on sign-in and password reset.
