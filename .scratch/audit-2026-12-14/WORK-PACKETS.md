# CheckInDaily remediation — work packets (revised 14 Dec 2026)

Source: REPORT.md in this folder. This file is the execution plan. Each packet is self-contained.
Revision notes are at the end.

## 0. Rules for every agent (read first, all packets)

1. **Branch.** All work is on branch `audit/remediation-2026-12-14`. Never work on `main`. Never commit, push, merge, rebase, or open a PR. The lead commits only with the user's yes.
2. **Owned files only.** Edit only the files listed in your packet. If you think another file must change, stop and report it; do not edit it.
3. **Never touch production.** Never run `bun run db:*`, `seed*`, `backup*`, `restore*`, `dr-drill`, `grant-admin`, `cron:sync-secrets:prod`, or `bun run build`. Never open `.env`, `.env.production`, or any file other than `.env.example`. Never print secret values.
4. **Never apply a migration.** You may write migration SQL files. You may not run them.
5. **No statutory figures from memory.** Never write a tax slab, rate, ceiling, limit, or threshold that is not already in the code. If a packet seems to need one, stop and report.
6. **One git command per call.** Allowed: `git status`, `git diff`, `git grep`, `git log`, `git show`. No `&&`, `;`, pipes, `git -C`.
7. **Do not change stored numbers.** Never change code that alters the amounts stored on published payroll runs, payslips, or settlements.
8. **Verify before fixing.** Each packet lists the claim. Re-read the cited lines first. If the code no longer matches, stop and report instead of forcing a fix.
9. **Commands to run** (after your edits, paste the last 15 lines of each into your report):
   - `bun run typecheck`
   - `bun run typecheck:tests` (only if you touched a test file)
   - `bunx eslint <your owned files>`
   - `bun test <your test file>` (and any other test file your change affects)
10. **Done means:** your report lists (a) files changed, (b) the command output, (c) what is still unverified. Report failures verbatim. Never say "should pass".
11. **Report format:** under 300 words, the sections above, and one line per acceptance criterion marked PASS, FAIL, or NOT RUN with the reason.

## 1. Ownership map (no two packets share a file)

| Packet | Owned files (exhaustive) |
|---|---|
| P01 | `eslint.config.js` |
| P02 | `src/lib/payroll.server.ts`, `tests/unit/publish-staged-pdfs.test.ts` (new) |
| P03 | `src/lib/payroll.functions.ts`, `src/lib/bulk-salaries.functions.ts`, `src/lib/employee.functions.ts`, `src/lib/audit-log.functions.ts`, `src/lib/bulk-upload.functions.ts`, `tests/unit/two-step-salary-functions.test.ts` (new), `tests/unit/two-step-employee-functions.test.ts` (new) |
| P04 | `drizzle/migrations/0147_hr_payslip_storage_write_removed.sql` (new), `drizzle/migrations/0148_payslip_pdf_link_guard.sql` (new), `tests/integration/payslip-pdf-link-guard.test.ts` (new) |
| P05 | `drizzle/migrations/0149_leave_slot_overlap.sql` (new), `tests/integration/leave-slot-overlap.test.ts` (new) |
| P06 | `drizzle/migrations/0150_read_policies_scoped_idempotent.sql` (new), `drizzle/migrations/0151_access_check_indexes.sql` (new), `tests/integration/read-policies-scoped.test.ts` (new) |
| P07 | `drizzle/migrations/0152_leave_transition_balance_floor.sql` (new), `src/lib/leave-approval.server.ts`, `tests/integration/leave-balance-floor.test.ts` (new) |
| P08 | `src/lib/leave-balance.server.ts`, `tests/unit/comp-off-expiry-safety.test.ts` (new) |
| P09 | `src/lib/worktime.server.ts`, `src/lib/worktime.functions.ts`, `tests/unit/worktime-punch-safety.test.ts` (new) |
| P10 | `src/lib/approvals.functions.ts`, `tests/unit/leave-submit-safety.test.ts` (new) |
| P11 | `src/lib/attendance-correction.server.ts`, `src/lib/database-health.functions.ts`, `tests/unit/attendance-withdraw-safety.test.ts` (new) |
| P12 | `src/lib/payroll.ts`, `src/features/payroll/helpers.ts`, `tests/unit/statutory-cap-warning.test.ts` (new) |
| P13 | `src/lib/tax.ts`, `src/lib/tax-payroll.server.ts`, `tests/unit/tax-year-table.test.ts` (new) |
| P14 | `.github/workflows/ci.yml`, `package.json` (scripts block only) |
| P15 | `scripts/check-budgets.ts`, `docs/ci-budgets.md` |
| P16 | `.github/workflows/backup.yml` |
| P17 | `src/lib/cron-auth.ts`, `src/lib/cron-job.server.ts`, `src/routes/api/public/cron/leave-accrual.ts`, `tests/unit/cron-fail-closed.test.ts` (new) |
| P18 | `src/server.ts`, `src/routes/__root.tsx`, `src/lib/theme-script.ts` (new), `tests/unit/csp-theme-hash.test.ts` (new) |
| P19 | Route files: `src/routes/_authenticated/approvals.tsx`, `assets.tsx`, `audit-log.tsx`, `data-requests.tsx`, `data-retention.tsx`, `go-live.tsx`, `hr-reports.tsx`, `letters.tsx`, `pilot-reconciliation.tsx`, `policies.tsx`, `settings.tsx`, `work-hours.tsx`, `tests/unit/route-error-state.test.ts` (new, optional) |
| P20 | `src/components/AppShell.tsx`, `src/components/ThemeToggle.tsx`, `src/components/NotificationBell.tsx`, `src/components/home/TeamBlock.tsx`, `src/components/policies/ExitPolicyPanel.tsx`, `src/components/policies/LeaveRulesPanel.tsx`, `src/features/access/PermissionMatrix.tsx`, `src/features/access/PeopleRolesPanel.tsx`, `src/features/access/GrantHistoryPanel.tsx`, `src/components/BulkUploadFlow.tsx`, `src/routes/_authenticated/notifications.tsx` |
| P21 | `README.md`, `tests/README.md`, `docs/adr/0029-*.md`, `docs/AUDIT-LEDGER.md` if present, `.github/workflows/cron.yml` (comment/text only) |

Migration numbers are fixed in this table. Use no other numbers. The latest existing migration is `0146_mfa_backup_codes.sql`.

Packets that run in the same wave must not share a file. Waves are in section 4.

---

## 2. Packets

Each packet lists: **Claim** (finding ID), **Current** (file and line), **Target**, **Test**, **Acceptance**, **Forbidden**.

### P01 — Make full lint finish (LINT-01)
- **Claim:** `bun run lint` hangs. ESLint walks `.vercel/output` (151 bundled JS files, 12 MB). `eslint.config.js` ignores do not list `.vercel` or `.swarm`.
- **Current:** `eslint.config.js:10-20` (ignores array).
- **Target:** add `".vercel"` and `".swarm"` to the ignores array. Change nothing else.
- **Test:** run `bun run lint` with a 400-second timeout. Record exit code and the last 15 lines.
- **Acceptance:** `bun run lint` finishes and exits 0 or lists only warnings. Output is pasted in the report.
- **Forbidden:** do not add `--max-warnings` (that is P14). Do not change rules.

### P02 — Stop concurrent publishes deleting each other's payslip PDFs (PY-01)
- **Claim:** two publish attempts upload to the same path `${employee}/${run.id}.pdf` (`payroll.server.ts` ~2842-2860, `upsert: true`). The losing attempt's cleanup (`publishStagedPdfs`, ~1418-1440) removes those paths after the winner has committed.
- **Target (one approach only):** every publish attempt uploads to a **per-attempt path**: `${employee_id}/${run.id}/${attemptId}.pdf`, where `attemptId` is a fresh `crypto.randomUUID()` per publish call. Cleanup only removes that attempt's own uploaded paths (already the case). Do not change how `pdf_url` is stored.
- **Steps:**
  1. Run `git grep -n "\.pdf\`\|publishPath\|\${run.id}" -- src` and list every reader of the old path. Any reader that rebuilds the path from `run.id` must instead use the stored `pdf_url`, falling back to the old path only for runs already published.
  2. Change the upload path in `publishPayrollRunCore` (line ~2842 onward) and `publishPath` (line ~2511) as needed.
  3. Keep the cleanup logic. Confirm it removes only the paths in its own `uploaded` array.
- **Test:** new file `tests/unit/publish-staged-pdfs.test.ts`. Use fake `io` functions (no database). Cases: (a) `publishPath` (exported, `payroll.server.ts:~2511`) called with two different attempt ids returns two different paths. This case must FAIL on the current code, which uses `${employee}/${run.id}.pdf` for both, and PASS after the fix. This is the real proof. (b) a failed attempt removes its own uploaded paths and no others. (c) cleanup failure is logged and the original error is rethrown. Cases (b) and (c) are regression guards only: `publishStagedPdfs` already removes only its own uploads (`:1424-1433`), so (b) passes before the fix.
- **Acceptance:** all three cases pass. The existing payroll tests still pass (`bun test tests/unit/payroll` and any file matching `payroll` in its name).
- **Forbidden:** do not change `publishStagedPdfs` signature without updating all callers. Do not touch the database RPC. Do not edit any other file.
- **Note:** `db` here is the service-role client (`admin()`), which is intended.
- **Known consequence (not in this run):** `can_access_payslip_file` (`drizzle/migrations/0103_grant_matrix_as_code.sql:256`) matches only the old `employee_id/run_id.pdf` shape, so it stops matching new paths. Downloads use admin-signed links today (`src/lib/payroll.server.ts:3044-3046`), so impact is low. Do not edit the SQL here. It is in the deferred table as DB-11b.

### P03 — Require the second sign-in step for salary, audit and PII functions (SEC-01, SEC-08)
- **Claim:** the function `requireTwoStepSession(context)` (`src/lib/mfa.server.ts:14`) is called in about 13 server functions. It is missing from the functions below.
- **Decision already made:** apply the check. Owner policy is not written; this is a reversible default and the lead will report it.
- **Pattern to copy** (already used in the repo): `await (await import("@/lib/mfa.server")).requireTwoStepSession(context);` placed inside the handler, after the auth middleware.
- **Functions to add the check to** (verify each name with `git grep -n "export const <name>"` before editing):
  - `setBaseSalary` (`payroll.functions.ts:27`)
  - `commitSalaryBatch` (`bulk-salaries.functions.ts:~250`)
  - the salary-edit branch of `saveEmployee` (`employee.functions.ts:~313`)
  - `listAuditLogs` and `exportAuditLogs` (`audit-log.functions.ts:~114, ~164`)
  - `payslipDownloadUrl` (in `payroll.functions.ts`)
  - `listStatutoryDetails` (`employee.functions.ts:~969`)
- **SEC-08 (same packet):** `bulk-upload.functions.ts:13-39` has no permission check. Add a permission check using the existing permission helper that other people-management functions use (`git grep -n "requirePermission" -- src/lib/employee.functions.ts` to copy the call). Use the key `people.edit` only if it exists in `src/lib/permissions*` or the permissions migration. If it does not exist, stop and report.
- **Test:** new file `tests/unit/two-step-salary-functions.test.ts`. Mock `@/lib/mfa.server` so `requireTwoStepSession` throws. Assert each listed handler rejects when the mock throws. Do not grep source text.
- **Acceptance:** each listed function calls the check before any data read. Tests pass. `bunx eslint` clean on the four owned `.functions.ts` files.
- **Forbidden:** do not change the check itself. Do not change `mfa.server.ts`. Do not touch other functions.

### P04 — Migrations A: HR cannot write payslip files; published payslip edits guarded (DB-02, PY-02) — NEEDS-CI-DB
- **0147 `hr_payslip_storage_write_removed.sql`:**
  - Claim: storage policies `payslips writable by hr admin`, `payslips updatable by hr admin`, `payslips deletable by hr admin` (`drizzle/migrations/0010_payslip_storage_policies.sql:25-36`) let HR upload, change and delete payslip PDFs directly.
  - Target: `DROP POLICY IF EXISTS` for those three names on `storage.objects`. Nothing else.
  - Before writing, confirm no browser code uploads to the `payslips` storage bucket. Search storage calls only: `git grep -n "storage.from" -- src`. Plain `from("payslips")` hits are table queries and do not matter. Confirm each storage upload is in a `*.server.ts` file.
- **0148 `payslip_pdf_link_guard.sql`:**
  - Claim: `prevent_published_payslip_mutation` (latest body in `0142_pii_anonymise_more.sql:90-98`) allows any change when `pdf_url` goes from empty to set.
  - Target: rewrite the function so an update is allowed only when `(to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url')` when the old `pdf_url` was empty. Keep the existing behaviour for every other case. Use `CREATE OR REPLACE FUNCTION`. Copy the latest body exactly and change only the pdf branch. Keep `SET search_path = public` in the new definition. `0143` sets it with an ALTER (`0143_security_permission_reads_and_trigger_execute.sql:23`), and a `CREATE OR REPLACE` without it silently removes it.
  - No `updated_at` exclusion is needed. The payslips table has no `updated_at` column (`0004_payroll_and_payslips.sql:83-106`).
- **Test:** an integration test file is NOT required here (no local DB). Write `tests/integration/payslip-pdf-link-guard.test.ts` using the same pattern as `tests/integration/real-db-payroll-immutable.test.ts` (copy its skip guard). It runs only in CI.
- **Acceptance:** each statement named in this packet appears exactly once in the file (grep). A real parse runs only in the CI integration job, which must be green before any migration is applied. State that a parse was not run locally. Test file follows the existing skip pattern. `bunx eslint tests/integration/payslip-pdf-link-guard.test.ts` clean.
- **Rollout (for the report):** code works before and after. Apply the migrations only after owner approval and after `bun run db:migrate:prod:check`. Rollback: re-create the three storage policies from `0010` and the function body from `0142`.
- **Forbidden:** do not run migrations. Do not use `CREATE INDEX CONCURRENTLY` (the runner wraps each file in a transaction).

### P05 — Migration B: allow morning and afternoon leave on one date (BE-AL-09) — NEEDS-CI-DB
- **Claim:** unique index `leave_requests_active_day` on `(employee_id, date) WHERE status IN ('pending','approved')` (created `0003_leave_approval_workflow.sql:34-36`) is never dropped. `0110` added `slot` to `leave_requests` but not to this index. So morning plus afternoon leave on one date fails.
- **Acceptance bar (corrected):** two half-day rows on one date (`first_half` plus `second_half`) must save. A `full_day` row must not coexist with any half-day row on the same date. Two `full_day` rows on one date must not coexist. Two rows in the same slot must not coexist.
- **Target:**
  1. `DROP INDEX IF EXISTS public.leave_requests_active_day;`
  2. `CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_active_slot ON public.leave_requests (employee_id, date, slot) WHERE status IN ('pending','approved');`
  3. A trigger `BEFORE INSERT OR UPDATE OF slot, date, employee_id, status` on `leave_requests`. First it takes `pg_advisory_xact_lock(hashtext(NEW.employee_id::text || ':' || NEW.date::text))`, so two concurrent inserts for the same employee and date are serialised. Without that lock both can pass the check. Then it raises an exception when the new row is `pending` or `approved` and another `pending` or `approved` row exists for the same employee and date where either slot is `full_day` (ignore the row itself by id). Use `CREATE OR REPLACE FUNCTION` with `SET search_path = public`.
- **Test:** `tests/integration/leave-slot-overlap.test.ts` (CI-only, skip pattern copied from existing integration tests). Cases: half plus half succeeds, full plus half fails, half plus full fails, two full fails.
- **Acceptance:** each statement named in this packet appears exactly once in the file (check with grep). The four test cases run only in the CI integration job. State that they were not run locally.
- **App-side:** P10 owns the approvals code. Do not change it here. Report whether the app's existing overlap check (`approvals.functions.ts:325-340`) already matches.
- **Rollout:** code works before and after. Apply after owner approval in staging first. Rollback: drop the trigger and new index, re-create `leave_requests_active_day`.
- **Forbidden:** do not run the migration. Do not change existing rows.

### P06 — Migrations C: read policies scoped on a fresh database; access-check indexes (DB-01, DB-06) — NEEDS-CI-DB
- **0150 `read_policies_scoped_idempotent.sql`:**
  - Claim: `company_profile` and `work_shift_settings` keep `USING (true)` policies (`0018:45`, `0025:20`). `company_holidays` keeps one at `0012:54`, but it is NOT in this packet. `0065` has no holiday policy, so dropping that policy would stop every employee reading holidays. The holiday read policy is an owner decision (deferred). Migration `0065_scope_company_profile_shift_reads.sql` was skipped by the runner (`scripts/migrate-supabase.ts:21`) and is the intended fix.
  - Steps: read `0065_scope_company_profile_shift_reads.sql` in full. Copy its intent. Write 0150 so that it converges whether or not production already ran 0065: for each policy 0065 creates, `DROP POLICY IF EXISTS <name> ON <table>;` then `CREATE POLICY <name> ...` with the same expression. Also `DROP POLICY IF EXISTS` for each `USING (true)` policy name from 0018 and 0025 on `company_profile` and `work_shift_settings` only. Do not touch `company_holidays`.
  - Note: if 0065 creates different policy names from the ones you drop, drop the old names too, so the old `USING (true)` cannot remain.
- **0151 `access_check_indexes.sql`:**
  - Claim: no index on `employees.skip_level_manager_id`, `reporting_manager_id`, `team_id` (used in `0069_leave_requests_visibility_on_can.sql:31` and the visibility helpers).
  - Target: `CREATE INDEX IF NOT EXISTS` for those three columns. Plain `CREATE INDEX`, not `CONCURRENTLY` (transactional runner).
- **Test:** `tests/integration/read-policies-scoped.test.ts` (CI-only, skip pattern). Assert a signed-in non-HR user cannot read a company holiday row they should not see, only if 0065's intent is clear from its text. If unclear, write the test as a policy-existence check: no `USING (true)` policy remains on `company_profile` and `work_shift_settings`.
- **Acceptance:** each policy name named in this packet appears exactly once in the file (grep). The test runs only in CI. State that it was not run locally. Test file follows the skip pattern.
- **Rollout:** code works before and after. Apply in staging first. Rollback: re-create the old policies from 0012/0018/0025 and drop the indexes.
- **Forbidden:** do not run migrations. Do not guess 0065's intent; copy it.

### P07 — Leave approval cannot overdraw a balance (BE-AL-08, BE-AL-18) — NEEDS-CI-DB for the migration
- **Claim A (code, `src/lib/leave-approval.server.ts`):** the app check is a plain read around line 314. Change it so it is not the only guard.
- **Claim B (SQL):** `transition_request` (latest body in `0141_require_aal2_sensitive_rpcs.sql`, the `UPDATE public.leave_balances` near the end) adds days with no floor check.
- **Steps:**
  1. `git grep -n "transition_request" -- drizzle/migrations` and use the **latest** `CREATE OR REPLACE` definition. Confirm no migration after 0141 replaces it (0144, 0145, 0146 do not per the previous survey; re-check).
  2. Write `0152_leave_transition_balance_floor.sql` containing a `CREATE OR REPLACE` of that function. The only change: before the balance UPDATE, when `v_weight` days would make `used_days` exceed the available balance, raise an exception with a clear message. Skip the check for LWP (unpaid leave) and for any leave code that has no balance row. `src/lib/leave-approval.server.ts:124-126` treats LWP as having no balance, and the convert-to-LWP path at `:313-331` must keep working. Use the existing row lock (`lock_leave_balance`). Copy the rest exactly.
  3. **Code:** in `leave-approval.server.ts`, leave the app check, and make the app surface the SQL exception message to the user instead of a generic error.
  4. **BE-AL-18:** change `leave-approval.server.ts:381` to pass `actor.userId` as the audit actor, falling back to `actor.employeeId` only when `userId` is null (copy the pattern from line ~458).
- **Test:** `tests/integration/leave-balance-floor.test.ts` (CI-only) for the SQL behaviour. Unit test for the code change in `leave-approval.server.ts` only if an existing test file for it exists; otherwise NOT RUN with reason.
- **Rollout:** apply 0152 after owner approval in staging. Rollback: re-apply the 0141 function body.
- **Forbidden:** do not change any other SQL function. Do not change the lock order.

### P08 — Comp-off expiry: no partial failures; carry-forward kept correct (BE-AL-02, BE-AL-03)
- **Claims:** `src/lib/leave-balance.server.ts`:
  - ~1400: pending update, error ignored.
  - ~1477: credit marked expired first.
  - ~1486-1500: balance reduced after, and `recalculateCarryForward` never called (BE-AL-02).
- **Target (code only, no SQL):** compensating-action pattern.
  1. Conditionally set the credit to expired: `.update({status:'expired'}).eq('id', id).eq('status','active').select()`. If no row returned, skip (another run did it).
  2. Reduce the balance. If this step returns an error, set the credit back to `active` (compensation) and throw.
  3. After a successful reduction, call the existing carry-forward recalculation helper (find it with `git grep -n "recalculateCarryForward" -- src`). If no such helper exists, stop and report.
  4. Do not ignore any error. Use `console.error` with the credit id and rethrow.
- **Test:** `tests/unit/comp-off-expiry-safety.test.ts` with a fake supabase-like client. Cases: success; balance update fails → credit restored to active and error thrown; second run finds nothing to do.
- **Acceptance:** tests pass. Existing leave-balance tests still pass (`bun test tests/unit/leave` or files matching `leave-balance`/`comp-off`).
- **Forbidden:** do not change the expiry date rule (inclusive/exclusive). BE-AL-04 is not in this packet.

### P09 — Attendance punches: double clicks and sweep safety (BE-AL-01, BE-AL-06, BE-AL-07)
- **BE-AL-01:** `worktime.server.ts:40-47` `creditCompOffForSession` uses `.maybeSingle()` on `attendance_entries`. A half-day row plus a punch gives two rows and throws. Change it to read a list, choose the row that represents paid working time, and do not throw if the comp-off step fails (log and continue). Call site: `worktime.functions.ts:370`.
- **BE-AL-06:** `worktime.server.ts:155-165` auto-logout update has no `check_out_at IS NULL` guard and ignores its error. Add `.is("check_out_at", null)`, check the error, and count and notify only when the write succeeded (`~830-840`).
- **BE-AL-07:** `worktime.functions.ts:358-366` check-out update is by id only. Add `.is("check_out_at", null)`; if no row updated, return the existing closed session instead of overwriting. Break start (`:240-256`): check-then-insert. Change to insert and rely on the error path. Do not add an index in code.
- **Test:** `tests/unit/worktime-punch-safety.test.ts` with fake client. Cases: check-out twice keeps the first time; sweep does not overwrite a closed session; sweep notification not sent when write fails; comp-off with two rows does not throw.
- **Acceptance:** tests pass. `bunx eslint` clean.
- **Forbidden:** do not change the overtime rounding (BE-AL-17) or the night-shift attribution (BE-AL-05). Do not add a database index.

### P10 — Leave submit and work-from-home punch: no lost requests, no orphan rows (BE-AL-10 minimal, BE-AL-13)
- **BE-AL-10 (minimal code fix; the full SQL function is deferred):** `approvals.functions.ts:419-560`. The notification call (~line 500) is inside the try block, so a failed notification deletes a saved request via the undo (~545-556). Move notification out of the try block so it runs after the request is saved and never triggers the undo. Change the undo to log its error (not ignore it silently) and rethrow the original error only when the request was not saved.
- **BE-AL-13:** `approvals.functions.ts:2263-2275` inserts a WFH leave request without `chain_id` or `current_stage`. Attach the same approval chain fields that the normal leave submit path sets (copy from the normal path in the same file). If the later attendance write fails (`~2296`), delete the request it just inserted and rethrow.
- **Do not change** the overlap rule (`:325-340`); P05 owns the database side.
- **Test:** `tests/unit/leave-submit-safety.test.ts` with fake client. Cases: notification failure keeps the request; attendance failure removes the WFH request; normal submit still sets chain fields.
- **Acceptance:** tests pass. `bunx eslint` clean.
- **Forbidden:** do not refactor into an SQL function (deferred, R5.7).

### P11 — Withdrawing approved leave, and the stale-session health check (BE-AL-12, BE-AL-19)
- **BE-AL-12:** `attendance-correction.server.ts:120-133`. The event insert result is unchecked. The status change runs before the balance restore. Check the insert error and throw before changing status. Make the restore keyed to the request id so a second call cannot restore twice (check whether a `restored` marker exists; if none, stop and report that the restore cannot be made idempotent without a schema change).
- **BE-AL-19:** `database-health.functions.ts:406` uses the UTC date. Use the existing IST helper (`getTodayInIst`, find it with `git grep -n "getTodayInIst" -- src/lib`).
- **Test:** `tests/unit/attendance-withdraw-safety.test.ts` (fake client). Cases: failed event insert does not change status; health check uses IST date at 00:30 IST.
- **Acceptance:** tests pass.
- **Forbidden:** do not change `restoreLeaveConsumption`'s clamp (`leave-balance.server.ts`, not owned here).

### P12 — Show a warning when statutory deductions were reduced (PY-04)
- **Claim:** `payroll.ts:584-607` (`capDeductionsInOrder`) and `:1590-1605` silently reduce PF, ESI, PT and TDS when pay is low.
- **Target:** the calculation result gains a field listing which components were reduced (e.g. `statutoryCapped: string[]`). Do not block finalize. Show the warning in the existing warnings or blockers output in `src/features/payroll/helpers.ts` (add a function that returns the warning text; the UI that renders blockers is not owned here, so report whether it renders any new list).
- **Do not change any amount.** Only add the field and the message.
- **Test:** `tests/unit/statutory-cap-warning.test.ts`. Case: pay below deductions → field lists the capped components; pay above → empty list. Use existing fixtures from `tests/unit/payroll*.test.ts` (copy the setup).
- **Acceptance:** existing payroll tests still pass with identical amounts (run `bun test tests/unit/payroll` and report that amounts are unchanged).
- **Forbidden:** no change to rounding, rates, or any stored value. No statutory figures.

### P13 — Tax: per-year table structure, never a hard failure for a new year (PY-06, structure only)
- **Claim:** `src/lib/tax.ts:14,24` hold the slab tables named `FY2025_26`. `STANDARD_DEDUCTION` and `SECTION_87A_LIMITS` (`:31-39`) do not carry the year in their names, and `tests/unit/tax-engine-invariants.test.ts` imports them. Cess and surcharge (`:140-171`, `:364`) stay where they are. Every year currently uses these values.
- **Target (structure only; the values for 2025-26 are copied unchanged):**
  1. Move only the FY2025_26 slab tables into a map keyed by financial year, e.g. `TAX_TABLES: Record<string, TaxTable>` with `'2025-26'` as the only entry. Keep `STANDARD_DEDUCTION`, `SECTION_87A_LIMITS`, cess and surcharge exported and unchanged.
  2. Add `getTaxTable(fy: string): { table: TaxTable; exact: boolean }`. If the exact year is missing, return the most recent table with `exact: false`.
  3. Payroll calls `getTaxTable`. When `exact` is false, return `taxTableFallback` from `src/lib/tax-payroll.server.ts` in that module's own result. Do **not** edit `src/lib/payroll.ts` (owned by P12). Do not render the warning. The report must say the UI does not show it yet.
  4. Financial year comes from the existing function in `tax-declarations.ts` (do not change that file).
- **Forbidden:** do **not** write any slab, rebate, standard deduction, cess, or surcharge value for any year other than the ones already in the file. Do not add a 2026-27 entry. Mark the fallback path as needing compliance verification in a code comment.
- **Test:** `tests/unit/tax-year-table.test.ts`. Cases: `2025-26` returns exact; `2026-27` returns the 2025-26 table with `exact: false`; a non-financial-year input is rejected. Existing tests in `tests/unit/tax*.test.ts` must still pass with identical numbers. Run `bun test tests/unit/tax` and report.
- **Acceptance:** identical outputs for existing tests. New tests pass.
- **Owner note (CA):** December 2026 is already in FY 2026-27. Until a CA supplies FY 2026-27 figures, every payroll run uses FY 2025-26 figures with the fallback warning. The CA must supply the figures before the next payroll run.

### P14 — CI: browser tests, coverage gate, lint ceiling, permissions (QA-03, QA-22, QA-26, QA-08)
- **Steps in `.github/workflows/ci.yml`:**
  1. Add `permissions: contents: read` at workflow top (QA-26).
  2. Lint step: change to `bunx eslint . --max-warnings N` in CI only, where N is the warnings count from P01's lint run (the `✖ … problems (0 errors, N warnings)` line). Use no other number (QA-22). If P01 has not run, stop and report.
  3. Add a `test:coverage` step to the existing check job (QA-03). Run `bun run test:coverage` locally first. If it fails locally, do NOT add the step; report the failure output.
  4. Add a Playwright job: install browsers (`bunx playwright install --with-deps chromium`), then `bun run test:e2e` and `bun run test:a11y`. First read `playwright.config.ts` to confirm whether it starts its own server; if it needs one, state it in the report and do not add the job.
- **`package.json` scripts:** QA-08. Fold `test:node` into `test:unit` only if `tests/unit/*.test.mjs` files run under `bun test` (check by running `bun test tests/unit` after change); otherwise leave it and report.
- **Acceptance:** YAML is well formed. Verify by parsing with a YAML parser if one exists in `node_modules` (e.g. `bun -e "require('yaml')"` or `js-yaml`); if none, report "YAML not parsed locally". Local runs of the new commands are pasted.
- **Forbidden:** do not change branch protection (owner action). Do not add `continue-on-error` to hide failures.

### P15 — Budget script must fail without a build; rewrite budget doc from the script (BUD-01, QA-19)
- **`scripts/check-budgets.ts:317-327`:** when no build directory exists, print an error and `process.exit(1)` instead of printing "PASS". Keep the click-count section.
- **`docs/ci-budgets.md`:** rewrite the numbers from the script's constants (`PRODUCTION_BUDGETS`, `:12-14, :37`). Remove or label as "hard-coded, not measured" any latency numbers.
- **Acceptance:** `bun scripts/check-budgets.ts` (no build present) exits non-zero and prints the error. Paste output. `bunx eslint scripts/check-budgets.ts` clean.
- **Forbidden:** do not run `bun run build`. Do not change any budget numbers.

### P16 — Backup failure alert: stale-backup check (QA-12) — retention pruning is NOT in this packet
- **Claim:** backup failure only emails the repository owner (`backup.yml:16`). Nothing checks that the newest backup is recent.
- **Target:** add a step after the backup job that lists the newest backup object and fails the job if it is older than 36 hours. Use the same storage access the backup job already uses; do not add new secrets.
- **Not in scope:** deleting old backups (QA-11). Deleting backups is irreversible, so it waits for the owner.
- **Acceptance:** YAML well formed (same check as P14). Describe the check in the report; state that it could not be run locally.
- **Forbidden:** do not add any new secret. Do not run the backup script.

### P17 — Cron: fail closed when the secret is missing; avoid a database read on bad calls (SEC-03, SEC-02, SEC-09)
- **SEC-03:** `cron-auth.ts:14-16` returns 500 for an empty secret, but `cron-job.server.ts:213-225` then falls back to the per-job database token. In production (`process.env.NODE_ENV === 'production'` or the repo's existing production check; find it with `git grep -n "production" -- src/lib/cron*`), if `CRON_SECRET` is missing, return 500 with a logged error and do not consult the database token.
- **SEC-02:** `cron-job.server.ts:173-199, 213-218`. A request with a malformed Bearer header should return 401 without calling `reject()` (which reads `cron_job_runs`).
- **SEC-09:** `src/routes/api/public/cron/leave-accrual.ts:20` says a daily GitHub job re-runs accrual. The workflow is manual only (`.github/workflows/cron.yml:3-4`). Fix the comment only.
- **Test:** `tests/unit/cron-fail-closed.test.ts`. Cases: missing secret in production → 500, no DB call; malformed bearer → 401, no DB call; correct secret → proceeds.
- **Acceptance:** tests pass. Existing cron tests still pass (`bun test tests/unit/cron`).
- **Forbidden:** do not change the constant-time comparison. Do not change secret names. Do not print any secret.

### P18 — Content security policy: add a hash for the inline theme script, keep report-only (FE-02)
- **Claim:** `src/server.ts:90-100` allows `'unsafe-inline'` for scripts and sends the policy report-only. The inline theme script is in `src/routes/__root.tsx:153`.
- **Target:** compute the SHA-256 of the exact inline script text as rendered, base64-encode it, and add `'sha256-<hash>'` to `script-src`. Keep `Content-Security-Policy-Report-Only`. Do **not** remove `'unsafe-inline'` yet (the owner enforces later after a week of clean reports). Remove the TODO only if you replace it with a comment stating the enforcement step is owner-gated.
- **How:** extract the string from `__root.tsx` into a constant that both the component and `server.ts` import (a new small module, e.g. `src/lib/theme-script.ts`, which P18 owns and creates). The hash is computed at module load with `crypto.subtle` or Node `crypto`. Confirm the rendered HTML matches (write a test that the hash equals the SHA-256 of the exported constant).
- **Test:** `tests/unit/csp-theme-hash.test.ts`: the header value contains the hash of the exported constant.
- **Acceptance:** test passes. `bunx eslint` on owned files clean.
- **Forbidden:** do not enforce the policy. Do not remove `'unsafe-inline'`.
- **Note:** P18 owns `src/lib/theme-script.ts` (new); add it to the ownership map in the report.

### P19 — HR and admin screens show an error and retry when loading fails (FE-03)
- **Claim:** the 12 route files listed in the ownership map have no error handling in the route file (no `isError`, `errorComponent`, `toast.error`). Child components may already handle it.
- **Steps, for each file:**
  1. Read the file and its direct child components.
  2. If an error from the main query is already shown to the user somewhere in the tree, record "already handled" and change nothing.
  3. Otherwise add a minimal error state using the existing shared component. Find it with `git grep -n "QueryErrorState\|QueryState" -- src/components/ui`. If none exists, stop and report; do not create a new design system component.
  4. Error text must be plain English. Include a "Try again" button that refetches.
- **Test:** no new test file required. Run `bunx eslint` on every owned file, and `bun run typecheck`. For at least one file, add `tests/unit/route-error-state.test.ts` only if an existing pattern for route tests exists; otherwise NOT RUN with reason.
- **Acceptance:** table in the report: file, "already handled" or "added", evidence line.
- **Forbidden:** do not restyle screens. Do not change data-fetching logic.

### P20 — Frontend polish: offline banner, overflow on phones, theme flash, notification rollback, label check (FE-04, FE-05, FE-07, FE-08, FE-13)
- **FE-04:** add an offline banner in `AppShell.tsx` using `navigator.onLine` plus `online`/`offline` events, rendered in an effect (not during render).
- **FE-05:** wrap the wide tables listed in the report in `overflow-x-auto` (or the existing `DataTableFrame` if it is already imported nearby) in the owned files: `ExitPolicyPanel.tsx:405`, `LeaveRulesPanel.tsx:164`, `PermissionMatrix.tsx:35`, `PeopleRolesPanel.tsx:119`, `GrantHistoryPanel.tsx:85`, `BulkUploadFlow.tsx:302`.
- **FE-07:** confirm the select-all checkbox in `TeamBlock.tsx:381` has text in its `label`. If it is empty, add an `aria-label`. Otherwise change nothing.
- **FE-08:** `ThemeToggle.tsx:11`: initialise state from the `<html>` class in the initial state function, not in an effect.
- **FE-13:** `NotificationBell.tsx:88-102` optimistic update: add a snapshot and restore it in `onError`.
- **Test:** `bunx eslint` on owned files. `bun run typecheck`. Playwright not required.
- **Acceptance:** each item marked done with the file and line. Nothing else changes.
- **Forbidden:** do not change the design system components. Do not replace raw checkboxes (FE-06 is deferred).

### P21 — Documentation that points to things that do not exist (QA-01, QA-02, QA-16, QA-17, QA-18)
- **QA-01:** `README.md:125,127` link to `docs/PRODUCT-GUIDE.md`, `docs/PROJECT-DOCUMENTATION.md`, `docs/SEEDED-ONBOARDING-GUIDE.md`, which do not exist. Replace each link with plain text and add "(not yet written)".
- **QA-02:** `tests/README.md:164-182` describes CI jobs. Rewrite that section to match the final `.github/workflows/ci.yml` (run this packet **after** P14 has merged into the branch; if P14 is not done, skip QA-02 and report).
- **QA-16:** `.github/workflows/cron.yml:3,8`: the text says 10 jobs; there are 11. Fix the number only.
- **QA-17:** remove or fix broken references in `docs/` and `README.md` (list each one you change in the report). Do not touch `docs/ci-budgets.md` (P15 owns it).
- **QA-18:** `docs/adr/0029-*.md` names `src/lib/payout.ts` and `src/lib/gl.ts`. Add a dated note: "These files were removed (see 0078 migration). This ADR is historical."
- **Forbidden:** do not invent docs. Do not change decisions in ADRs.
- **Acceptance:** `git grep` for each removed link returns nothing. Paste the grep output.

---

## 3. Deferred packets (NOT in this run)

Each needs an owner decision, a database check, or a CA check first. Do not start these.

| Finding | Why deferred | What unblocks it |
|---|---|---|
| QA-10 RPO/RTO numbers; monthly restore job | Owner must choose numbers | Owner states RPO and RTO |
| QA-11 backup pruning | Deleting backups is irreversible | Owner approves a retention rule |
| QA-14 data residency wording | Owner decides which region is the truth | Owner decision |
| QA-15 cron heartbeat required | Changes alert behaviour; needs heartbeat provider | Owner chooses provider |
| QA-20 branch protection | GitHub setting | Owner action |
| QA-21 migration runbook | Written later, needs owner's rollout process | After wave 2 |
| QA-04 real-database payroll test | Needs CI database | CI run on a pushed branch |
| QA-05 real-database e2e journeys | Needs CI database | CI run on a pushed branch |
| QA-06 replace source-text tests | Large; behaviour tests needed per area | Separate project |
| DB-03 role check archive flags | Which tables carry archive flags is unconfirmed | Check table columns against `drizzle/schema.ts` |
| DB-04 sign-up settings | Dashboard check | Owner checks Supabase dashboard |
| DB-05 regenerate types | Needs a database | Local or CI database |
| DB-07, DB-08 revoke browser grants | Must check each browser call first | Separate packet after P06 |
| DB-09 salary non-negative check | Must check existing rows | Owner or DB check |
| DB-10 cascade to restrict | Changes delete behaviour | Separate packet |
| DB-12, DB-13, DB-11 migration docs | Low value now | Later |
| BE-AL-04 comp-off minimum hours (break time) | Policy decision | HR owner decides |
| BE-AL-05 night-shift attribution | Product decision | Owner |
| BE-AL-10 full SQL function | Larger change | After wave 2 |
| BE-AL-11 attendance override as one transaction | Larger change | After wave 2 |
| BE-AL-15 leaver accrual timing | Policy decision | HR owner |
| BE-AL-16 daily rate rounding | Needs one agreed rounding rule | CA plus owner |
| BE-AL-17 overtime rounding | Needs compliance verification | CA |
| BE-AL-20 sole HR admin's leave | Policy decision | Owner |
| PY-03 part-month divisor | Owner decision | Owner decides 30-day or calendar-day |
| PY-05 PF rounding payslip vs ECR | Needs compliance verification | CA |
| PY-06 tax figures for 2026-27 | Needs compliance verification; must not be written from memory | CA supplies FY 2026-27 figures before the next payroll run. Until then, runs use FY 2025-26 figures with a warning |
| PY-07 pre-cutoff warning | Product copy and timing decision | Owner |
| PY-08 gratuity wage basis | Needs compliance verification | CA |
| PY-10 reopen after batch cancelled | Owner decision | Owner decides rule |
| PY-13 calculate vs finalize race | Unverified | Verify first |
| SEC-04 cron tokens in table | Design change | Owner |
| SEC-05 auth rate limits and CAPTCHA | Dashboard setting | Owner |
| FE-01 vercel headers | Needs live header check | Owner checks production headers |
| FE-06 raw table and checkbox components | Visual risk | Later |
| FE-09, FE-11 (weekday time zone) | Unverified | Verify first |
| FE-10 time format | Owner chooses 12- or 24-hour | Owner |
| FE-12 oversized files | Refactor | Later |
| QA-22 remaining `any` cleanup | Ratchet only after P14 | Later |
| QA-23, QA-24, QA-25 | Maintainability | Later |
| SEC-06 `_headers` (same as FE-01) | Duplicate | See FE-01 |
| DB-11b `can_access_payslip_file` path rule (`0103:256`) | Matches the old payslip path, so it stops matching after P02 | Owner approves the new path scheme. Then a SQL packet updates the rule |
| Holiday read policy (`0012:54`) | `USING (true)` kept on purpose. `0065` has no holiday policy | Owner decides the holiday read rule. P06 excludes it |

---

## 4. Waves

Packets in one wave share no files. Run the Gemini packets via `delegate_task`. Run the Claude Haiku packets via the native `Agent` tool with `model: haiku`. Each wave ends with a swarm-verifier run on that wave's packets.

| Wave | Packets | Model | Notes |
|---|---|---|---|
| 1 | P01, P03, P08, P09 | P01: haiku. P03: haiku. P08: gemini. P09: gemini. | P01 first, alone if lint hang persists. |
| 2 | P02, P10, P11, P12 | P02: gemini. P10: haiku. P11: haiku. P12: gemini. | P02 is the most complex; give it high thought level. |
| 3 | P13, P14, P15, P16, P17 | P13: gemini. P14: haiku. P15: haiku. P16: haiku. P17: gemini. | P14 needs P01's lint count. |
| 4 | P18, P19, P20 | P18: haiku. P19: gemini. P20: haiku. | Frontend; no overlap with waves 1–3. |
| 5 | P04, P05, P06, P07 | All four write SQL only. P04 and P06: haiku. P05 and P07: gemini. | No database run. |
| 6 | P21 | haiku | Needs P14 merged on the branch for QA-02. |

Total: 21 packets. This is "around 20", as asked.

Each wave: the lead runs `bun run typecheck` and `bun test` on the files each packet touched, then starts a swarm-verifier agent (native `swarm-orchestrator:swarm-verifier`, model haiku) to re-run each packet's commands and report PASS or FAIL with evidence.

---

## 5. Revision notes (why this differs from REPORT.md)

- **P02 (PY-01):** one approach chosen: per-attempt paths. The report offered two.
- **P03 (SEC-01):** the two-step check is applied as a reversible default. The owner's memory does not settle policy. The report had this as an open question.
- **P04 (DB-02):** verified that publish uses the service-role client (`admin()`), so dropping the HR storage write policies does not break publish.
- **P05 (BE-AL-09):** acceptance criteria corrected. A `(employee_id, date, slot)` index alone lets full-day and half-day rows coexist, so a trigger refuses that overlap.
- **P06 (DB-01):** the migration is written to converge whether or not production ran 0065. Q2 is no longer a blocker.
- **P08, P09:** the comp-off and punch fixes are code-only. No database change needed.
- **P13 (PY-06, previously R2.5):** structure only. The 2026-27 year falls back to the 2025-26 table with a warning. No statutory figure is written from memory. The old "refuse to calculate" rule is removed, since it would stop this year's payroll.
- **QA-11 (backup pruning):** moved to deferred. Deleting backups is irreversible.
- **LINT-01:** confirmed cause. `.vercel/output` contains 151 bundled JS files. P01 adds `.vercel` and `.swarm` to ESLint ignores.
- **Migration numbers:** fixed to 0147–0152. The latest existing migration is 0146.
- **R0.6, R0.8, R0.9 (branch protection, Supabase rate limits, sign-up settings):** owner-only, removed from the agent swarm.
- **Renumbering:** the phase-based R-numbers are replaced by packet IDs P01–P21 and waves. No cross-reference uses R-numbers any more.
- **Opus review (claudeAgent/claude-opus-5-5), verdict READY WITH FIXES.** Fixes applied in this revision:
  - P07 skips the balance floor for LWP and balance-less codes. Without this, every unpaid-leave approval would be blocked.
  - P04 0148 keeps `SET search_path = public`. Without it, a `CREATE OR REPLACE` silently drops the setting from `0143`.
  - P04 storage search targets storage calls, not table queries. The payslips table has no `updated_at` column, so that check is removed.
  - P02 acceptance proves the two paths differ. The `0103` path rule is recorded as DB-11b (deferred).
  - P06 excludes the holiday policy (owner decision).
  - P05 trigger takes an advisory lock, so two concurrent inserts cannot both pass.
  - P13 keeps standard deduction and 87A limits unchanged, and does not edit `payroll.ts`.
  - The ownership table includes the new test files and the theme-script module.
  - P14 uses the lint count from P01, not a fixed number.
  - P04 to P06 acceptance no longer says "read twice".
  - A CA note is added for FY 2026-27 payroll.
