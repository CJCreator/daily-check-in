# Findings register — full re-audit (2026-09-21)

Severity: P0 = wrong money or broken security control in normal use; P1 = real defect with a narrower trigger; P2 = gap / drift; P3 = hygiene.
"Reproduced" = I ran the real code with a script and saw the output. Everything else is read from source.

## P0

### F1. Payroll ignores admin-configured Payroll Treatment — custom unpaid codes are paid in full (Reproduced)

- Docs: `CONTEXT.md` **Payroll Treatment** — the treatment "dictates how the calculation engine evaluates payable days … without developer intervention."
- Code: `src/lib/attendance.ts:CODE_CATEGORY` hard-codes P/WO/PH/CL/WFH/LA/HCL/CCL/OD. Unknown codes fall to `"other"`, weight 1. `payroll_treatment` is written by `codes.tsx` and read by nothing in the engine (`grep` finds it only in `codes.tsx` and a type in `attendance.ts`).
- Repro: 20 × `P` + 10 × `UL` (admin-defined, treatment `unpaid_loss_of_pay`), 30 days, base 30,000 → LOP 0, payable 30, gross 30,000. Ten unpaid days paid.
- Why: `computePayslip` counts every marked code in `markedDays`, so no absent days arise; "other" is not in `PAYABLE_CATEGORIES` but payable is computed as `scopedDays − LOP`, not from the category sum.
- Fix: derive category/weight from `attendance_codes.payroll_treatment` (snapshot it into `rule_snapshot` per ADR-0021) and add tests for each treatment. Needs a decision on the seeded codes' backfill.
- Impact: overpayment; the Codes screen promises behavior that doesn't exist.

### F2. Full-attendance February is underpaid by 6.7% (Reproduced)

- Docs: `CONTEXT.md` **Payable Days** = scoped calendar days − Loss of Pay. A full month with no LOP should pay the base salary.
- Code: `payroll.ts` `computePayslip` uses proration whenever `scopedDays < standard_days_per_period`. Meant for join/exit, but a 28-day February with default standard 30 triggers it.
- Repro: 28 × `P`, scopedDays 28, base 30,000 → LOP 0, payable 28, gross **28,000**. A 31-day month correctly gives 30,000 (clamp), so the fix in production-audit ticket 06 only covered one direction.
- Fix: distinguish "full calendar period" from "mid-period join/exit" (compare `scopedDays` with the period's calendar length, not `standard_days_per_period`), and add Feb/leap-year regression tests. **Assumption to confirm:** you want full-month = full base salary in every month.

### F3. `getCompanyProfile` returns CIN/GSTIN/PAN to any signed-in user; migration 0033 is bypassed

- `src/lib/company.functions.ts` `getCompanyProfile`: `requireSupabaseAuth` only, no `requireHr`, reads `select("*")` with the service-role client. Any authenticated employee can call it and receive `cin`, `gstin`, `pan`.
- The uncommitted `0033_scope_team_and_tax_id_reads.sql` revokes those columns at the database, but the server function reads with the service role, so the leak remains through the API.
- Fix: gate with `requireHr`, or return the same column subset the browser role gets for non-HR callers. Add a test that a plain employee call yields no statutory ids.

## P1

### F4. Redirect sanitizer doesn't enforce origin — the "phishing" fix is ineffective (Reproduced)

- `src/lib/security.ts:sanitizeRedirectUrl`: the origin-mismatch `throw` is inside a `try` whose `catch {}` swallows it.
- Repro: with `APP_URL=https://app.example.com`, `https://evil.example.net/set-password` is returned unchanged. With no `APP_URL` and no host header (which is how `onboardUser`'s validator calls it, `onboarding.functions.ts`), any host passes; with host `localhost` any host passes.
- Also `sendNotificationEmails` (`notify-email.functions.ts`) only checks `^https?://`, so an invite email's `redirectTo` can point anywhere. Reachable by HR and managers.
- Existing test (`tests/unit/security.test.mjs`) covers only `javascript:` and never the mismatch case, so it stays green.
- Fix: move the throw out of the `try`; fail closed when `APP_URL` is unset in production; use the sanitizer in `sendNotificationEmails`; add mismatch tests.

### F5. `recordAuditLog` silently drops failed writes; PII access log is dead

- `security.ts:recordAuditLog` only catches thrown errors. Supabase resolves failed inserts with `{ error }`, so RLS/constraint failures vanish. This is the same bug class `cron-runs.server.ts` (your uncommitted work) was written to fix — the audit trail has it and cron history no longer does.
- `logPiiAccess` / `getRecentPiiAccessLogs` are never called outside `security.ts` and store to an in-memory array that a serverless runtime discards. NFR-4.1 PII access logging is not actually happening.
- Fix: check `error` and `console.error`/return a flag; persist PII access to `audit_logs` and call it where PAN/UAN/ESI/base salary are read.

### F6. Payroll can produce negative net pay

- Repro: base 10,000, manual `other` deduction 50,000 → net −40,675. No clamp or validation in `computePayslip` or (as far as I read) the override path. `CONTEXT.md` reserves the negative case for F&F's **Recovery Demand Notice**, not monthly payslips.
- Fix: reject or flag when deductions exceed gross at calculation/override time.

## P2

### F7. No security headers

No CSP, `X-Frame-Options`/`frame-ancestors`, HSTS, `Referrer-Policy`, or `X-Content-Type-Options`. `.output/public/_headers` only sets asset caching; nothing in `src/`, `public/`, or `vite.config.ts` sets any. The app handles payroll and PII.

### F8. Lint is unusable as a gate

Two conflicting Prettier configs (`.prettierrc`: printWidth 100, trailing commas; `.prettierrc.json`: `endOfLine: auto`, no printWidth) yield 13,274 `prettier/prettier` errors, which buries the 10 real ones. Fix: keep one config, run `prettier --write` in a dedicated formatting commit.

### F9. No CI in the repo; `.env` is tracked

`.gitignore` excludes `.github/` (comment says it needs a workflow OAuth scope), so tests, typecheck and lint are enforced by nobody. `.env` is tracked in git; it holds only URL/project id/publishable key (checked key names only), so this is low risk, but confirm no service-role key was ever committed (`git log -p -- .env`, not done).

### F10. Docs drift in the prior audit maps

`production-audit/map.md` names migrations `0029_revoke_sensitive_pii_grants.sql` and `0030_audit_logs.sql`; the repo has `0029_audit_logs_perf_indexes_pii_column_grants.sql` and `0030_block_post_exit_attendance_and_narrow_grants.sql`. It also cites "88/88 tests" (now 161). Closed-ticket claims should not be trusted without re-verification; F4 and F5 show two of them are only partly true.

### F11. Uncommitted `0033` teams policy — verify before shipping

`teams` readable "if any employee row in that team is visible to me" relies on `employees` RLS not referencing `teams`/`manager_teams` back (recursion risk), and hides empty teams from managers/TLs who don't lead them. Needs a real-DB test. (`real-db-policies.test.ts` is untracked and I did not read or run it.)

## P3

### F12. Design-convention drift

`CONTEXT.md` forbids `rounded-lg/xl/2xl` and heavy shadows: 78 matching lines in `src/routes` and `src/components` outside `components/ui`, e.g. `employees.tsx:346,367` (`rounded-xl`), `employees_.offboarding.tsx:312-341`, `home.tsx:48`, `mark.tsx:299`.

### F13. Announcements from managers and per-recipient Cliq spam

`sendNotificationEmails` lets managers send `announcement`s (glossary: published by HR) and posts one Zoho Cliq message per recipient (up to 200). Also ignores Cliq failures and reports "sent" for people without a `user_id`.

### F14. Test realism

README describes the "integration" tier as an in-memory DB simulation, so RLS enforcement is not exercised against Postgres except by the untracked real-DB test. `test:coverage` covers only 3 files.

## Not findings (checked and fine)

- `requireSupabaseAuth` is on every server function (all 14 files); CSRF middleware is registered in `start.ts`; the service-role client is only loaded server-side.
- The "type PUBLISH to confirm" modal exists (`payroll-runs.tsx:617-640`), UI-side only.
- Cron auth uses constant-time comparison; `approval-timeouts` falls back to a DB token correctly.

## Proposed order (if you approve)

1. F3 (small, closes a live leak). 2. F4 + F5 (small, security). 3. F1, F2, F6 (payroll correctness; F1 needs your backfill decision, F2 needs your policy confirmation). 4. F8 + F9 (unblock CI). 5. F7, F11, then P3.
