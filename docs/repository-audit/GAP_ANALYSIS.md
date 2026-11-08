# Gap Analysis

Audit date: 2026-11-08. Each gap compares what the repository's own documentation, ADRs, specs or engineering norms say should exist with what the code and database actually do. IDs reference `MASTER_FINDINGS.csv`; gap IDs are `G-nn`.

Columns: Current = what is implemented; Expected = what documentation, ADRs or standard practice require; Evidence = where both sides are visible.

## 1. Functional gaps (money, workflows)

| Gap | Category | Current | Expected | Evidence | Impact | Risk | Remediation | Depends on | Complexity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|
| G-01 | F&F settlement | Draft stores amounts computed with previous waiver flags and a TDS override that is not applied to net | Saved figures reflect the inputs HR just entered | SRV-01, SRV-02 (`fnf.functions.ts:905-947`) | Wrong settlement statements; finalize blocked until re-save | Financial error to leavers | Pass flags/TDS into the computation; tuple comparison at finalize | — | S | P1 |
| G-02 | F&F exit month | Only stored attendance entries priced; week-offs/holidays count as LOP | Exit month "priced identically to a normal payroll month" (code comment `fnf.functions.ts:736-741`) | SRV-03 vs `payroll.functions.ts:869-879` | Leavers under-paid | Financial / legal | Reuse `payrollCalendarForEmployee` | — | M | P1 |
| G-03 | Payroll lock | Leave approval (SQL) and skip-level override (TS) write attendance/balances under finalized runs | ADR-0013 and migrations 0082/0087: finalized runs immutable, adjustments go to the next period | DB-04, SRV-12 | Finalized payroll inputs change after the fact | Compliance, reconciliation | `payroll_locked_for` in `transition_request`; `assertPayrollOpen` in `override()` | — | S | P1 |
| G-04 | Leave encashment | Sum of all codes' balances, negatives included | Encash only encashable leave; non-negative per code | SRV-04 | Over/under payment | Financial | Encashable flag per code | G-01 | M | P2 |
| G-05 | Tax engine | Slabs fixed to FY2025-26 | ADR-0026 automated TDS engine; FY-aware | SRV-05 | Wrong TDS from April 2026 if rates changed | Statutory | FY-keyed tables | Owner confirmation | S | P2 |
| G-06 | Salary history | Bulk salary commit writes no history; revision is three unatomic writes | Salary history complete for `getSalaryAsOf` and audit | SRV-26 | Payroll uses wrong salary as-of; audit gaps | Financial | One SQL function for revisions | — | M | P2 |
| G-07 | Publish payroll | PDFs written and `pdf_url` set before the state transition | Publish atomic; payslips visible only when published | SRV-25 | Unpublished payslips downloadable | Confidentiality | Stage then commit | — | M | P2 |
| G-08 | Leave balances UI | HR sees every employee's balances as "Your leave balance"; projected balance taken from another employee | Viewer-scoped balances | FE-10 | Wrong data on Home/Requests/Leave sheet for HR | Trust | Filter by employee | — | S | P1 |
| G-09 | Approvals commit | Deferred 5 s commit lost on tab close | "Approve one request = 1 action (+5 s Undo)" per `docs/ci-budgets.md` must still persist | FE-11 | Lost approvals | Operational | keepalive/sendBeacon or persisted queue | — | M | P1 |
| G-10 | Approvals keyboard | Cmd/Ctrl+A approves; Ctrl+R opens Reject | Shortcuts must not shadow browser chords | FE-25 | Accidental approvals | Operational | Modifier guards | — | S | P1 |
| G-11 | F&F delete | DELETE silently ignored by trigger | DELETE either works or raises | DB-06 (live-tested) | Future discard-draft feature silently fails | Integrity | `RETURN OLD` | — | S | P2 |
| G-12 | Announcements | In-app + Cliq only; table named `notification_emails_sent` | ADR-0007/0008 accept in-app for prototype; naming implies email | SRV-42 | Misleading data model | Low | Rename or implement | — | S | P3 |
| G-13 | Alumni portal | Nav offers `/my-documents`, guard forbids it | ADR-0025: alumni access to payslips, F&F sheet, relieving letter | FE-01 | Broken alumni link | UX | One allow-list | — | S | P2 |
| G-14 | Daily-use screens | Mark/Home default to empty arrays while loading/erroring | "QueryState on every screen" (commit bb1e0a2) | FE-12 | Misleading "Not marked" | UX | Use QueryState | — | S | P2 |
| G-15 | Data volume | Seven queries unpaged (1,000-row cap) | `fetch-all.ts` header requires paging for employees | FE-16 | Silent truncation as org grows | Correctness | `fetchAll` | — | S | P2 |
| G-16 | Direct browser writes | `ShiftPolicyPanel` writes `work_shift_settings` via supabase-js | Migration 0066 / ADR-0028: all writes through server functions with audit | FE-07, DB-08 | Unaudited policy change | Audit | Server function + revoke grant | — | S | P2 |
| G-17 | Retention | Single-person irreversible purge; no concurrency guard; archive keeps PII forever | Four-eyes like publish/F&F; archive governed by a retention row | SRV-49, DB-24 | Irreversible deletion by one account | Compliance | Second-person confirm; lock; unique key | — | M | P3 |

## 2. Security and access-control gaps

| Gap | Current | Expected | Evidence | Impact | Remediation | Complexity | Priority |
|---|---|---|---|---|---|---|---|
| G-18 | Sign-up trigger re-links any matching employee email | Link only pending, unlinked employees after confirmation | DB-02 | Account takeover | Narrow trigger; unique email | S | P1 |
| G-19 | Demo seed runs against the migration URL with a repo-known password | Seed refuses non-local targets | DB-03, DOC-09 | Known-credential admin | Guards; random password | S | P1 |
| G-20 | Break-glass grants `hr_admin`, deletes other roles | ADR-0005 recovery restores the role that holds `roles.assign` (`admin`), additively, audited | DB-05 | Recovery degrades security | Fix script + ADR | S | P1 |
| G-21 | 22+ tables directly writable by `authenticated` | ADR-0028 least privilege; 0066 "browser writes revoked" | DB-08 (measured) | Validation/audit bypass | Revoke; grant-matrix test | M | P1 |
| G-22 | Two authority models (TS matrix, hard-coded roles) | `can()` single source of truth (0068 intent) | SRV-13, DB-13, DB-29 | Grants drift | Consolidate | M | P2 |
| G-23 | Cron tokens plaintext, exported, postable to any base URL | Hashed/secret-store tokens; host allow-list | DB-07, DB-09 | Token exfiltration | Hash; allow-list | M | P2 |
| G-24 | Raw DB errors to clients | Generic client errors, detail server-side | SRV-33, FE-47 | Info disclosure | Error boundary helper | M | P2 |
| G-25 | `xlsx` CVEs parse uploads client-side without size cap | Safe parser, server-side, bounded | DEP-01, FE-54 | Client compromise | Replace parser | M | P1 |
| G-26 | CSP report-only with `unsafe-inline` | Enforced CSP (TODO `server.ts:90`, F52/F7) | code | XSS mitigation incomplete | Nonce or external theme script | S | P3 |

## 3. Architectural gaps

| Gap | Current | Expected | Evidence | Remediation | Complexity | Priority |
|---|---|---|---|---|---|---|
| G-27 | 2,000-line server-function modules with 300-550-line handlers | Testable units; handlers compose pure steps | SRV-44 | Extract `*.server.ts` handlers taking `(db, actor, input)` | L (incremental) | P2 |
| G-28 | Server modules imported statically into client-shipped files; safety relies on compiler stripping | Explicit server-only boundary | SRV-45 | Guard or lint rule | S | P2 |
| G-29 | `AppShell` per route | Shell in the layout route | FE-35 | Move | M | P2 |
| G-30 | `any` database types; stale generated types; blank Drizzle schema with production URL | Typed DB client; types regenerated in CI; one migration ledger | SRV-47, DB-10, HYG-08 | Type generics; CI diff; remove drizzle-kit creds | M | P2 |
| G-31 | Query keys as 175 literals | `queryKeys` factory | FE-14 | Adopt | M | P2 |
| G-32 | Business rules in components; hand-rolled forms | Rules in `lib`; react-hook-form + zod (installed, unused) | FE-46, FE-21 | Migrate forms with money fields first | M | P2 |
| G-33 | Duplicate helpers (`admin()` x22, snapshot mapping x4, `fetchAll` x3, PDF prologue x5) | Shared modules | SRV-44 | Consolidate | S each | P3 |

## 4. Testing gaps

| Gap | Current | Expected | Evidence | Remediation | Priority |
|---|---|---|---|---|---|
| G-34 | Real-DB access tests skip silently; CI runs none | `tests/README.md` three CI jobs; `AUDIT-LEDGER.md` §H "drift guards are CI jobs" | OPS-01, QA-01 | Restore CI jobs; mandatory `TEST_DATABASE_URL` | P1 |
| G-35 | Simulator defaults to allow; 29/63 tables | Simulator either faithful or clearly secondary | QA-01 | Banner + prune; rely on real DB | P1 |
| G-36 | 28/37 server-function files untested; F&F/payroll/reimbursement glue untested | Money paths covered | QA-14 | Injectable handlers + real-DB tests | P1 |
| G-37 | E2E specs render mocked screens; payroll/offboarding not exercised | README "Create run → … → PDF", "Resignation → … → alumni vault" | QA-08 | Nightly real-backend journey | P1 |
| G-38 | Two failing unit tests; coverage gate would fail (`chain-flow` 49 %) | Green suite; 90 % on money modules | QA-21, OPS-17, QA-13 | Fix; add tests | P1 |
| G-39 | `.mjs` copies, meta-tests, batch-named files, two runners | Behavioural tests on real modules, one runner | QA-02..06 | Clean-up | P2 |
| G-40 | Perf tier is micro-benchmarks; budget harness prints constants | NFR evidence | QA-11, OPS-12 | Real synthetic run; remove fiction | P2 |
| G-41 | Browser suite needs the live Supabase gateway (health probe) | Fully mocked | QA-19 | Route the probe | P2 |
| G-42 | `tests/` and `scripts/` not type-checked | Whole repo type-checked | OPS-11 | `tsconfig.test.json` | P2 |

## 5. Operational gaps

| Gap | Current | Expected | Evidence | Remediation | Priority |
|---|---|---|---|---|---|
| G-43 | Restore fails on finalized payroll/assigned assets; drill predates guards | ADR-0011 restorable backups, drilled | DB-01, DB-16 | Status-deferred restore; new drill | P0 |
| G-44 | No scheduled backup | ADR-0011 monthly | OPS-09 | Schedule + encrypt | P1 |
| G-45 | Lockfile depends on Lovable's private mirror | Reproducible install anywhere | OPS-02 | Regenerate against npmjs | P1 |
| G-46 | Jobs never run in production; 6/9 without heartbeat; `app_base_url` unset on fresh DB | ADR-0006 dead-man snitch on every job | OPS-07 | Configure, verify, heartbeat all | P1 |
| G-47 | Catch-up kit hash drift | Kit byte-identical to migrations (guard test) | OPS-17 | Regenerate; CI | P2 |
| G-48 | No local Postgres recipe; migrations only via destructive test | Clone → run in < 1 hour | OPS-05, DOC-12 | compose + scripts + guide | P1 |
| G-49 | Deployment/rollback undocumented | Runbook | OPS-06 | Write | P2 |
| G-50 | Pull-only monitoring; preview-only error hook | Alerting on health, cron failures, errors | OPS-08, SRV-50 | Uptime + alerts + structured logs | P2 |
| G-51 | No dependency automation, `bun audit`, CODEOWNERS, SECURITY.md, LICENSE | Standard repo controls | OPS-10 | Add | P2 |
| G-52 | `.env` and a dangling gitlink committed; large unused assets; vendored skill pack | Clean tree | DB-17, HYG-09, HYG-05, HYG-02 | Remove | P2 |

## 6. Documentation gaps and contradictions

| Doc says | Repo does | IDs |
|---|---|---|
| `README.md`: Phase-1 attendance app, payroll out of scope, `npm i` | 37 screens incl. payroll, tax, F&F; Bun-only | DOC-01 |
| `tests/README.md:164-183`: three CI jobs, browser job blocking, token has workflow scope | `ci.yml`: one job (lint, typecheck, build); comment says token lacks scope | DOC-02, OPS-01 |
| `docs/ci-budgets.md`: budgets and a11y merge-blocking; latencies "Passing" | Not in CI; budgets fail; latencies are constants | DOC-03, OPS-12, PERF-01 |
| `AUDIT-LEDGER.md §H`: every drift guard is a CI job | None exist | DOC-04 |
| `PROJECT-DOCUMENTATION.md`: 11 routes, migrations to 0059, rollover unscheduled | 37 routes, 99 migrations, rollover scheduled in 0039 | DOC-05 |
| ADR-0001 "Accepted" | ADR-0026 supersedes its TDS section; 0016 amends | DOC-06 |
| ADR-0029 "Accepted" (payout/GL tables) | 0078 dropped them; no ADR for decision D10 | DOC-07 |
| ADR-0013: lock at `published` | 0082: lock at `finalized`, INSERT refused | DOC-17 |
| ADR-0028: browser keeps `UPDATE(shift_*)` on employees | 0098 revoked it | DOC-17 |
| ADR-0005 / `admin-recovery.md`: recover `hr_admin` | `admin` holds `roles.assign`; script grants `hr_admin` | DB-05, DOC-17 |
| `production-catch-up-0060-0098.md:35`: A13 "FAILs by design" | `verify-production.sql` A13 expects tables dropped (PASS) | DOC-17 |
| `backup-restore.md`: 45 tables, payout/GL two-pass restore, drill current | 64 tables; two-pass removed; drill predates 0082/0084/0091 | DOC-17, DB-01 |
| `migration-reconciliation.md`: journal ends at 60/63 | Ends at 0064 | DOC-17 |
| `staging-baseline.md`: buckets, `demo_requests` smoke test | `employee-documents` bucket omitted; `demo_requests` dropped in 0088 | DOC-17 |
| `rls-refactor-security-signoff.md`: `accessible_employee_ids()` current | Dropped in 0075 | DOC-17 |
| `tests/README.md`: `TEST_SUPABASE_URL` dual mode; 80 % thresholds; 21 journeys; 33 checks; prod build | `TEST_DATABASE_URL`; 90 %; 24 tests; 6 tests x 32 screens; dev server | DOC-15, QA-12, QA-13, QA-16 |
| `.env.example` image `17.6.1.064` | `tests/README.md` `17.6.1.178` | OPS-04 |
| `.lovable/plan.md` line references and 7 findings | Lines do not exist; findings untracked | DOC-08 |
| `hrms-cutover-2026-10-30.md` | Unfilled checklist; production at "0000-0038 plus 0052"; nothing run | DOC-10 |
| ADR-0006: sweep at 01:15 UTC | 0057: `20 1 * * *` | DOC-17 |
| `.kiro/tasks.md`: 44 Completed | Note says completed ≠ deployed; no requirement ids in tests | DOC-11 |

Missing documents: getting-started (clone → run), server-function catalogue, ERD, environment-variable reference, deployment and rollback runbook, threat model, CONTRIBUTING, SECURITY.md, LICENSE (DOC-12, DOC-13, OPS-10).

## 7. Items carried forward from previous audits (status as recorded in the repository)

| Source | Item | Recorded status | This audit |
|---|---|---|---|
| AUDIT-LEDGER F.1-F.3 | Apply 0060-0098 to production, re-run verify, set `app_base_url`, confirm `cron_job_runs` | Owner action; cutover runbook unfilled | Still open (OPS-07, DOC-10); kit hash drift adds OPS-17 |
| AUDIT-LEDGER F.4 | CI with unit/real-postgres/browser green | Done 2026-09-29 | **Regressed** 2026-10-30 (OPS-01) |
| AUDIT-LEDGER F.5/B10 | TDS greater than gross settlement decision | Owner decision | `.scratch/tax-calculation/issues/09` says closed; code still clamps net ≥ 0 — needs owner validation |
| AUDIT-LEDGER F.6 | Off-site backup destination and schedule | Owner action | Open (OPS-09); restore now broken (DB-01) |
| AUDIT-LEDGER F.7 | Real-backend browser smoke; push alerts; email dead-letter; deployed load test | Deferred | Open (QA-08, OPS-08) |
| AUDIT-2026-09-17 §"simulator fidelity" | In-memory simulator may diverge from real RLS | Answered by real-db tests | Real-db tests never run automatically (QA-01) |
| TECHNICAL-AUDIT R6 | Email dead-letter view | Not done | Open |
| `.lovable/plan.md` 1-7 (2026-10-20) | Bulk-edit lock, ledger consistency, leave weights, multi-punch, timekeeping→payroll, weak types, approval integration tests | No status | Partially overlaps SRV-47, QA-14; triage (DOC-08) |
| `.scratch/ux-performance-overhaul/issues/26-28` | Settings per-tab saves; work-hours perf; final rollout | ready-for-agent | Open |
| `src/server.ts:90` | CSP enforcement | TODO, no ticket | Open (G-26) |

## 8. Summary counts

| Category | Gaps |
|---|---|
| Functional / money / workflow | 17 (G-01..G-17) |
| Security and access control | 9 (G-18..G-26) |
| Architecture | 7 (G-27..G-33) |
| Testing | 9 (G-34..G-42) |
| Operations | 10 (G-43..G-52) |
| Documentation contradictions | 21 rows in §6 plus 9 missing documents |
| Carried forward unresolved | 10 |
