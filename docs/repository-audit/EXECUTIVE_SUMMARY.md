# Executive Summary — Repository Audit of CheckInDaily (daily-check-in)

Audit date: 2026-11-08 · Commit `4755274` · Branch `ccr-d4ae0a39-qwpapk` · Audit mode: read-only; no application code or configuration was changed. Reports: this directory (`docs/repository-audit/`), tracker: `MASTER_FINDINGS.csv` (191 rows).

## Overall repository health: **Amber — strong core, unprotected edges**

CheckInDaily is a single-organisation Indian HRMS (attendance, leave and approvals, payroll with PF/ESI/PT/TDS, Full & Final settlement, tax declarations, documents, assets, letters, reimbursements, retention) built on TanStack Start + React 19 over Supabase, 78k lines of TypeScript, 99 SQL migrations and 184 test files. The access-control and data-integrity core is well engineered and was **verified by execution**: all 99 migrations replay cleanly, 601 of 605 real-database access tests pass (the four failures are artefacts of the audit's stub extensions), the repository's own production verification SQL reports zero failures, 1,155 of 1,157 unit tests pass, and 57 of 60 browser tests pass once a sandbox-only network condition is removed.

The risk sits around that core: money glue code that no test covers, two bypasses of the payroll lock, a backup that cannot be restored for real data, operational scripts that can plant a known-password admin or degrade recovery, a dependency lockfile that only installs inside Lovable's network, and a CI pipeline that runs no tests at all.

## Architecture in one paragraph

Browser reads go straight to PostgREST under row-level security; all writes go through 165 authenticated server functions that either call SQL functions as the user (so `auth.uid()`-based two-person rules and locks apply) or use the service role after a permission check. Authority is meant to be the SQL function `can(permission, employee)` over a data-driven catalogue (5 roles, 33 permissions, 4 scopes). Ten `pg_cron` jobs call back into the app over authenticated routes. Everything deploys as a Nitro/Cloudflare worker via Lovable Cloud.

## Major strengths

- Every table has RLS; every security-definer function pins `search_path`; only one function is callable anonymously; the service-role key never reaches client code.
- State machines (leave decisions, payroll finalize/publish, F&F confirm) run in single SQL transactions with compare-and-set and four-eyes rules; `audit_logs` is append-only and critical actions fail if the audit row cannot be written.
- Real-Postgres integration tier (transaction per test, `SET LOCAL ROLE`, JWT claims) with read/write matrices, catalogue invariants and function-exposure tests; genuine property-based tests on the money modules.
- A generated, unit-guarded production catch-up kit with preflight and post-verification SQL.
- Thirty ADRs and a domain glossary that the code largely follows.

## Critical risks (fix first)

| # | Finding | Why it matters |
|---|---|---|
| 1 | **DB-01 (P0)** Restore cannot replay finalized payroll or assigned assets; the last DR drill predates the triggers that now refuse those rows | Backups exist but are unrestorable for the current data shape |
| 2 | **DB-04 / SRV-12 (P1)** Leave approval (SQL) and skip-level override (TS) ignore the payroll lock | Finalized payroll inputs can change after the fact (ADR-0013 broken) |
| 3 | **SRV-01/02/03 (P1)** F&F settlement saves stale waiver flags, ignores the TDS override, and treats exit-month weekends as Loss of Pay | Leavers are paid the wrong amount |
| 4 | **DB-02 (P1)** Sign-up trigger re-links an existing employee to any new account with a matching email | Account takeover / lock-out, depending on Auth settings |
| 5 | **DB-03 / DB-05 (P1)** Demo seed can run against production with a repository-known HR password; break-glass script grants the wrong role and deletes others | Dangerous operational tooling |
| 6 | **DEP-01 (P1)** `xlsx@0.18.5` with prototype-pollution and ReDoS CVEs parses HR-uploaded spreadsheets | Client compromise via a crafted file |
| 7 | **OPS-01 / OPS-02 (P1)** CI runs no tests; lockfile pins 17 packages to Lovable's private mirror | No safety net; install fails outside Lovable |
| 8 | **FE-10 / FE-11 / FE-25 (P1)** HR sees other people's leave balances as their own; approvals are lost if the tab closes within 5 s; Cmd/Ctrl+A approves a request | Daily-use correctness |

## Biggest gaps

- **Authority defined three times** (SQL `can()`, TypeScript matrix, hard-coded role names in TS and SQL) so grant changes do not propagate and the `admin` role is only half-functional.
- **Browser writes still permitted** on 22 money/config tables under HR policies (one screen uses it), contradicting the "writes go through the server" rule and skipping audit.
- **Server logic untested**: 28 of 37 server-function files have no test; the always-on integration tier is a simulator that defaults to "allow"; e2e specs for payroll and offboarding state that they do not run the flow.
- **Documentation contradicts reality** in 21 places, including three documents that describe CI gates that do not exist; the README is still the Phase-1 prompt.
- **Two migration ledgers** (drizzle journal 34 behind; catch-up kit not reproducible by one hash) and drizzle-kit pointed at production with a blank schema.
- **Operations**: jobs have never run in production, backups unscheduled and plaintext, monitoring pull-only, deployment undocumented.

## Top enhancement opportunities

1. Extract server-function handlers into testable modules and cover the money paths with real-database tests (unlocks everything else).
2. Consolidate on `can()` as the only authority model; make the browser grant matrix a tested artefact.
3. Restore CI in three jobs (unit+coverage+budgets, real-Postgres replay+access tests, browser) with a public-registry lockfile.
4. Fix the restore path and schedule encrypted, drilled backups.
5. Reproducible local stack and a truthful README/getting-started guide.
6. FY-aware tax tables and an encashable-leave policy flag.
7. Observability: heartbeats on all jobs, cron-failure alerts, request-scoped logs.

## Findings at a glance

| | Count |
|---|---|
| Total findings | 191 |
| P0 / P1 / P2 / P3 | 1 / 22 / 78 / 90 |
| Confirmed / High / Needs validation | 168 / 14 / 9 |
| Security-related | 40 (5 P1, 17 P2, 18 P3) |
| Functional / money / workflow gaps | 17 |
| Enhancements catalogued | 52 |
| Documentation contradictions | 21 |

## Recommended priorities and sequence

**Phase 0 — Critical risks (~13 d)**: restore path + drill; payroll lock in both approval paths; narrow the sign-up trigger; harden seed and break-glass scripts; replace the spreadsheet parser; fix the three F&F defects with tests; viewer-scoped balances, shortcut modifiers, persisted approvals.

**Phase 1 — Stabilisation (~13 d)**: public-registry lockfile; fix the two red tests and the budget harness; CI in three jobs with the real-DB tier mandatory; coverage shortfall; local stack and README; scheduled jobs live with heartbeats; crash-safe params and daily-screen states.

**Phase 2 — Architecture (~37 d)**: handler extraction for the five money/auth modules; grant matrix as code; single authority model (needs an owner decision on `admin` vs `hr_admin`); migration ledger decision; lint/type nets; atomic salary revision and publish; test-suite clean-up; client structure.

**Phases 3-5 (~43 d)**: FY-keyed tax, encashment policy, deep links, accessibility, indexes, bounded payloads, nightly real-backend journey, dependency automation, observability, scheduled backups.

Decisions needed from the owner before Phase 2: intended capabilities of `admin` vs `hr_admin`; refuse vs auto-adjust for late approvals against finalized months; drizzle-kit removal vs full journal; backup primary (PITR vs JSON); encashable codes; FY2026-27 tax parameters.

## Overall assessment

This is a serious, security-conscious codebase whose database layer would pass most reviews. Its weaknesses are the predictable ones of rapid agent-assisted delivery: logic accumulated in large framework handlers without tests, controls documented but not enforced by CI, and operational tooling that lagged behind the schema. None of the critical items requires architectural change; all of Phase 0 is small, well-located fixes. **Implementation should begin with Phase 0, task R0-01 (make restore work) in parallel with R0-02 (payroll lock) and R0-06 (F&F fixes), because together they protect money already paid and money about to be paid.**

## Scope, assumptions and limitations

- Production state (applied migrations, Auth settings, buckets, `app_base_url`) was not inspected; several database findings are rated High rather than Confirmed for that reason.
- The real-database validation used a local Postgres 16 with stub `pg_cron`/`pg_net`; three tests that need real `pg_net` were not evaluated.
- Browser suites ran against the Vite dev server with the health probe stubbed; a production build was not browser-tested.
- Roughly 40 small server functions and 25 secondary screens were inventoried and pattern-checked rather than read line by line.
- Git history before 2026-10-09 is not in the repository.
- Dependencies were installed in a scratch copy with the lockfile URLs rewritten to the public registry (identical versions and integrity hashes); the repository's own lockfile was not modified.
