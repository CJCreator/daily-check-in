# Implementation Roadmap

Audit date: 2026-11-08. Phases are ordered by dependency and risk, not by calendar; no deadlines are set. Effort is in engineering days (d) for one engineer who knows the stack, excluding review and owner decisions. Finding IDs reference `MASTER_FINDINGS.csv`; enhancement IDs reference `ENHANCEMENT_BACKLOG.md`.

Definition of Done for every task: change merged with tests that fail before and pass after; relevant documentation updated in the same change; no secret values committed; validation method below executed and recorded.

## Phase 0 — Critical risks (security, data integrity, DR)

Goal: no data can be lost or silently corrupted; no known exploitable path remains.

| Task | Title | Description | Priority | Files / modules | Depends on | Effort | Risk | Acceptance criteria | Validation |
|---|---|---|---|---|---|---|---|---|---|
| R0-01 | Make restore work on the current schema | Add status deferral (runs as draft → payslips/overrides → status; assets open → closed) or a replica-mode restore path; exclude/rotate `cron_secrets`; blank `app_base_url` on restore | P0 | `scripts/restore-db.ts`, `scripts/backup-db.ts`, `scripts/dr-drill.ts`, `docs/runbooks/backup-restore.md` | — | 3 d | Medium | DR drill restores a database containing a finalized run, an assigned asset and a settled F&F with identical content hashes | Run `dr-drill.ts` against a 0098 replay; `real-db-backup-coverage` extended with a content check | DB-01, DB-16, DB-07, DB-09 |
| R0-02 | Payroll lock in both approval paths | `payroll_locked_for()` in `transition_request` approve/force; `assertPayrollOpen` + balance check in `override()` | P1 | new migration `0099_*`, `src/lib/leave-approval.server.ts` | Owner decision 2 (refuse vs adjust) | 1 d | Medium | Approving/forcing/overriding a request dated inside a finalized run raises a clear error | New real-DB tests for approve, force, override against finalized run | DB-04, SRV-12 |
| R0-03 | Narrow the sign-up linking trigger | Re-link only `user_id IS NULL AND status='pending'`; gate on confirmation; unique index on `lower(email)` | P1 | migration, `0022` successor | — | 1 d | Low | Sign-up with an existing active employee's email does not change `employees.user_id`; duplicate emails rejected | `real-db-signup-closed.test.ts` extended | DB-02, DB-19 |
| R0-04 | Harden operational scripts | `seed-company.ts`: `ALLOW_SEED` + local-host allow-list, random password printed once, never read migration URL; `grant-admin.ts`: additive `admin`+`hr_admin`, paginate, audit row, respect lifecycle; remove password from docs | P1 | `scripts/seed-company.ts`, `scripts/grant-admin.ts`, `docs/SEEDED-ONBOARDING-GUIDE.md`, `docs/runbooks/admin-recovery.md`, ADR-0005 | — | 1 d | Low | Seed refuses a non-local URL; grant-admin on a user with roles keeps them and adds `admin`; audit row present | Unit tests for both scripts' decision functions; manual run against local stack | DB-03, DB-05, DB-14, DOC-09 |
| R0-05 | Replace vulnerable spreadsheet parsing | Parse uploads server-side with a maintained library (SheetJS CDN 0.20.x or exceljs); size and row caps; keep client export | P1 | `src/lib/bulk-upload.ts`, `routes/_authenticated/holidays.tsx`, `BulkUploadFlow.tsx`, `package.json` | — | 2 d | Medium | `bun audit` shows no parser advisory; 20 MB or 100k-row file rejected before parse | Unit tests with fixtures; `bun audit` | DEP-01, FE-54, DEP-06 |
| R0-06 | Fix F&F money defects | Pass waiver flags and TDS override into the computation; reuse `payrollCalendarForEmployee` for the exit month; tuple comparison at finalize | P1 | `src/lib/fnf.functions.ts` (extract `fnf.server.ts` for the three functions) | R2-01 pattern (can start here) | 3 d | Medium | First save with waiver yields zero recovery; TDS override changes net; exit month with weekends pays like payroll | New real-DB tests on extracted functions; `fnf.test.ts` property tests extended | SRV-01, SRV-02, SRV-03 |
| R0-07 | Leave balances scoped to viewer; shortcut modifiers; deferred approval persistence | Filter `leaveBalancesQuery` by employee; ignore modifier chords and require explicit focus; `keepalive`/sendBeacon or persisted pending commits | P1 | `src/lib/data.ts`, `useApprovalsKeyboard.ts`, `useApprovalsActions.ts`, `requests.tsx` | — | 2 d | Low | HR sees only own balances; Cmd+A selects text; approve then close tab within 5 s persists | Unit tests; e2e spec 03 extended | FE-10, FE-25, FE-11 |

Phase 0 total: ~13 d.

## Phase 1 — Stabilisation (build, CI, failing checks, config)

Goal: a clean checkout installs, builds, tests green, and CI proves it.

| Task | Title | Description | Priority | Files | Depends on | Effort | Risk | Acceptance criteria | Validation |
|---|---|---|---|---|---|---|---|---|---|
| R1-01 | Public-registry lockfile | Regenerate `bun.lock` against npmjs (same versions/hashes) | P1 | `bun.lock` | — | 0.5 d | Low | `bun install --frozen-lockfile` on a clean GitHub runner | CI | OPS-02 |
| R1-02 | Fix the two red unit tests | Explicit date pattern in `formatIstTimestamp`; regenerate catch-up kit | P1 | `src/lib/audit-log.ts`, `scripts/prod-catch-up-0060-0098.sql` | — | 0.5 d | Low | `bun run test:unit` green on Bun 1.3.8 and 1.4.x | CI | QA-21, OPS-17 |
| R1-03 | Restore CI (three jobs) | unit+coverage+budgets; real-postgres (service container/GHCR mirror, replay, access tests, verify SQL, `TEST_DATABASE_URL` mandatory); browser (build, Playwright with health probe routed) | P1 | `.github/workflows/ci.yml`, `tests/fixtures/playwright-fixtures.ts` | R1-01, R1-02, R1-05 | 2 d | Medium | All jobs green on `main`; a skipped real-DB suite fails the job | Observe CI | OPS-01, QA-01, QA-19 |
| R1-04 | Coverage shortfall | Tests for `chain-flow.server.ts` (49 %), `approval.ts`, `leave-balance.server.ts` to ≥ 90 % | P1 | `tests/unit/*` | — | 2 d | Low | `test:coverage` green | CI | QA-13 |
| R1-05 | Meet asset budgets and fix harness | Correct entry-chunk pattern; remove constant latencies; split `data.ts` or lazy-load heavy deps in the `QueryState`/`data` chunks | P2 | `scripts/check-budgets.ts`, `src/lib/data.ts`, `src/components/QueryState.tsx` | — | 2 d | Low | `test:budgets` green with honest output | CI | PERF-01, OPS-12 |
| R1-06 | Configuration and hygiene | Complete `.env.example`; untrack `.env`; remove gitlink; add `.claude/` to ignore; move UX report to `docs/audits`; delete unused logo assets | P2 | `.env.example`, `.gitignore`, repo | — | 0.5 d | Low | `git ls-files` clean; every env var documented | Review | OPS-04, DB-17, HYG-01, HYG-05, HYG-09 |
| R1-07 | Reproducible local stack | `compose.yml` (Supabase Postgres image), `db:reset`/`db:migrate`/`db:seed` scripts, getting-started guide; rewrite README | P1 | `compose.yml`, `package.json`, `README.md`, `docs/GETTING_STARTED.md` | R1-01 | 2 d | Low | New engineer runs app + real-DB tests from docs alone | Dry run by a second person | OPS-05, DOC-01, DOC-12 |
| R1-08 | Scheduled jobs live | Set `app_base_url`, verify `cron_job_runs`, heartbeat on all nine routes with timeout | P1 | `src/routes/api/public/cron/*.ts`, `cron-job.server.ts`, runbook | Owner (production access) | 1 d | Low | Every job has a success row within one schedule cycle; heartbeat received | `verify-production.sql` C05-C10 | OPS-07, SRV-39 |
| R1-09 | Crash-safe search params and daily-screen states | Validate `month`; `QueryState` on Mark/Home; pending state on punch buttons; `meQuery` errors surfaced | P2 | `report.tsx`, `mark.tsx`, `CockpitHome.tsx`, `data.ts` | — | 1.5 d | Low | `/report?month=abc` falls back; offline Mark shows error+retry; one punch per click | Unit + e2e | FE-08, FE-12, FE-15, FE-17 |
| R1-10 | Unpaged queries | `fetchAll` on the seven capped queries | P2 | `src/lib/data.ts` | — | 0.5 d | Low | 1,500-row fixture fully returned | Unit test | FE-16 |

Phase 1 total: ~13 d.

## Phase 2 — Architecture and technical debt

Goal: one authority model, enforced boundaries, testable server logic, one migration ledger.

| Task | Title | Description | Priority | Files | Depends on | Effort | Risk | Acceptance criteria | Validation |
|---|---|---|---|---|---|---|---|---|---|
| R2-01 | Handler extraction pattern | `*.server.ts` functions `(db, actor, input)`; thin `createServerFn`; shared `admin()` that fails fast, shared `fetchAll`, `dbError()` | P1 | `src/lib/payroll.*`, `fnf.*`, `reimbursements.*`, `access.*`, `employee.*` first | R1-03 | 10 d (2 d per module, five modules) | Medium | Each extracted module has real-DB tests; handler ≤ 40 lines | CI coverage on extracted modules | SRV-44, QA-14, SRV-36, SRV-33 |
| R2-02 | Grant matrix as code | Revoke browser writes on server-only tables; move shift save to a server function; write-matrix assertion | P1 | migration `0100_*`, `ShiftPolicyPanel.tsx`, `shift.functions.ts`, `real-db-write-matrix.test.ts` | R1-03 | 2 d | Medium | No browser write succeeds on server-only tables; matrix test pins every table | Real-DB suite; browser suite | DB-08, FE-07, DB-22 |
| R2-03 | Single authority model | `can()`/`has_org_permission()` in TS checks, storage policies, triggers and `transition_request`; TS matrix generated or UI-only; tests forbidding old patterns | P1 | `permissions.ts`, `approval-authority.server.ts`, `attendance-correction.server.ts`, `bulk-salaries.functions.ts`, `fnf.functions.ts`, migrations for 0010/0045/0077 objects | Owner decision 1 | 5 d | Medium-High | `admin` role works everywhere its grants say; `has_role('hr_admin')` absent from policies | Real-DB tests per surface; permissions-matrix test | SRV-13, SRV-14, DB-13, DB-29 |
| R2-04 | Migration ledger decision executed | Option A: remove drizzle-kit config/journal/snapshots, document kit; markers for 0012-0038; `VALIDATE CONSTRAINT` migration; trigger fix for F&F delete; payslips bucket migration | P2 | `drizzle.config.ts`, `drizzle/meta`, `scripts/prod-catch-up/*`, new migrations | Owner decision 3 | 3 d | Low | `drizzle-kit` cannot reach production; replay + kit guard green; constraints valid | CI replay; `verify-production` | DB-10, DB-11, DB-15, DB-06, DB-25, DB-31 |
| R2-05 | Server-only boundary and type nets | ESLint rule for functions→server imports; `tsconfig.test.json`; enable `no-unused-vars`/`no-explicit-any` as warnings then errors; clean-up | P2 | `eslint.config.js`, `tsconfig*.json`, affected files | — | 3 d | Low | Lint/typecheck cover tests and scripts; zero unused imports | CI | SRV-45, OPS-11, FE-42, HYG-07 |
| R2-06 | Atomic salary revision and publish | SQL `record_salary_revision` used by both paths; staged PDF publish with commit after RPC | P2 | migration, `employee.functions.ts`, `bulk-salaries.functions.ts`, `payroll.functions.ts` | R2-01 | 3 d | Medium | History row always present; failed publish leaves no `pdf_url` | Real-DB tests | SRV-26, SRV-25 |
| R2-07 | Test-suite clean-up | Delete `.mjs` copies and `test:node`; convert `node:test` files; replace UI meta-tests; rename batch files; prune simulator | P2 | `tests/**`, `package.json` | R1-03 | 4 d | Low | One runner; no source-grep UI tests; simulator labelled | CI | QA-02..06, QA-01 |
| R2-08 | Client structure | `AppShell` in layout; `data.ts` split with key factory; money forms on react-hook-form + zod | P2 | `routes/_authenticated/route.tsx`, `src/lib/queries/*`, payroll/salary/F&F forms | R1-05 | 6 d | Medium | No route imports `AppShell`; no literal keys; money inputs validated | e2e + a11y + unit | FE-35, FE-14, FE-13, FE-21, FE-46 |
| R2-09 | Dependency pruning | Remove 23 unused deps and 25 unused `ui/*` files; document edge pins | P3 | `package.json`, `src/components/ui/*` | R2-08 | 1 d | Low | Build and tests green; audit count reduced | CI | DEP-02, DEP-03, DEP-05, FE-38 |

Phase 2 total: ~37 d.

## Phase 3 — Functional enhancements

| Task | Title | Priority | Files | Depends on | Effort | Acceptance criteria | Related |
|---|---|---|---|---|---|---|---|
| R3-01 | FY-keyed tax tables with owner-supplied FY2026-27 parameters | P1 | `src/lib/tax.ts`, tests | Owner decision 6 | 1 d | Run for FY2026-27 uses its table or raises attention item | SRV-05, E-B2 |
| R3-02 | Encashable leave flag; non-negative per-code encashment | P2 | leave rules migration, `fnf.*` | Owner decision 5 | 2 d | SL not encashed; negatives clamped | SRV-04, E-B1 |
| R3-03 | Return-to deep links and notification highlighting | P2 | `route.tsx`, `auth.tsx`, target routes | — | 1.5 d | Notification click lands on item after login | FE-02, FE-03, E-B3, E-B5 |
| R3-04 | Alumni documents aligned with ADR-0025 | P2 | `nav.ts`, `route.tsx`, `my-documents.tsx` | — | 1 d | Alumni open documents | FE-01, E-B9 |
| R3-05 | Idempotency and audit gaps | Reset `prepared_by` on re-initiation; auto-checkout null guard; DB dedup for notifications; system actor for service-role audit rows; leave submit through SQL | P3 | `fnf.functions.ts`, `worktime.server.ts`, `notify.server.ts`, migration, `approvals.functions.ts` | R2-01 | 4 d | No duplicate notices; submit atomic | SRV-28..31, DB-32 |
| R3-06 | Validation migration to zod with length caps; `ilike` escaping; batch `.max()` | P3 | `src/lib/*.functions.ts` | R2-01 | 3 d | All inputs schema-validated | SRV-15, SRV-20, SRV-21, SRV-22 |
| R3-07 | Retention safeguards | Advisory lock, archive uniqueness, second-person purge | P3 | migration, `retention.*` | — | 2 d | Concurrent runs safe; purge needs two people | DB-24, SRV-49 |
| R3-08 | Accessibility fixes | Buttons for headers, `aria-disabled` cells, focus traps, `<th scope>`, labels, 44 px targets, contrast tokens | P2 | `DashboardGroups.tsx`, `ReportCell.tsx`, `NotificationBell.tsx`, tables | — | 3 d | Manual keyboard pass + axe green | FE-26..FE-32, E-F4 |
| R3-09 | Copy, dates, terminology | Shared en-IN formatters; glossary terms; one title; user-facing error mapper | P3 | `src/lib/format.ts` (new), `QueryState.tsx`, toasts | R2-01 (`dbError`) | 3 d | No raw ISO or DB text in UI | FE-45, FE-47, FE-49 |

Phase 3 total: ~20 d.

## Phase 4 — Performance and scalability

| Task | Title | Priority | Depends on | Effort | Acceptance criteria | Related |
|---|---|---|---|---|---|---|
| R4-01 | Index hot foreign keys (`CONCURRENTLY`, outside the kit transaction) | P2 | R2-04 | 1 d | ≤ 10 unindexed FKs; `EXPLAIN` shows index use on `people_view_ids` | DB-12 |
| R4-02 | Server-side pending counts; filtered scoped-requests query | P2 | R2-01 | 2 d | HR Home payload independent of history size | FE-18 |
| R4-03 | Report grid rendering (stable callbacks, rAF, ResizeObserver) | P3 | — | 1 d | No per-scroll cell re-render | FE-36 |
| R4-04 | Batch chatty queries; per-query staleness for approvals; touch prefetch | P3 | — | 1.5 d | ≤ 2 requests per screen; queue fresh on return | FE-39, FE-41 |
| R4-05 | Direct-to-storage uploads with server registration | P3 | storage policy review | 2 d | 10 MB upload without JSON body | FE-40 |
| R4-06 | Employees page loads statutory PII on demand only | P2 | — | 1 d | No org-wide PII read on page open | FE-37, SRV-18 |
| R4-07 | Webhook and heartbeat timeouts; fire-and-forget via `waitUntil` | P2 | — | 0.5 d | Slow Cliq does not delay decisions | SRV-41, SRV-39 |

Phase 4 total: ~9 d.

## Phase 5 — Quality and automation

| Task | Title | Priority | Depends on | Effort | Acceptance criteria | Related |
|---|---|---|---|---|---|---|
| R5-01 | Nightly real-backend smoke journey (disposable Supabase project) | P2 | R1-03, R1-07 | 5 d | Onboard → mark → approve → payroll → publish → payslip green nightly | QA-08, E-G2 |
| R5-02 | Dependency automation and `bun audit` gate; secret scanning; CODEOWNERS, SECURITY.md, LICENSE | P2 | R1-03 | 1 d | PRs for updates; CI fails on high advisories or secrets | OPS-10, DEP-06 |
| R5-03 | Generated-artefact freshness checks (types, seed, kit) | P2 | R1-03 | 1 d | CI fails on stale artefacts | HYG-06, OPS-17 |
| R5-04 | Observability: request ids, structured logs, uptime probe, cron-failure alerts | P2 | R1-08 | 3 d | Simulated job failure alerts within one tick | SRV-50, OPS-08 |
| R5-05 | Scheduled encrypted backups; quarterly drill | P1 | R0-01 | 1 d + owner | Monthly backup exists off-site; drill report filed | OPS-09 |
| R5-06 | Route-level tests for cron handlers and health; authz helper tests | P2 | R2-01 | 2 d | All nine routes and four helpers covered | QA-07, QA-15 |
| R5-07 | Perf tier honesty: label micro-benchmarks; real synthetic run in browser job | P3 | R1-03 | 1 d | `docs/ci-budgets.md` matches harness output | QA-11, OPS-12 |

Phase 5 total: ~14 d.

## Phase 6 — Strategic improvements

| Task | Title | Depends on | Effort | Notes |
|---|---|---|---|---|
| R6-01 | Documentation regeneration: PROJECT-DOCUMENTATION for 37 screens; server-function catalogue and ERD generated from code; ADR hygiene (0001, 0029 superseded; D10 recorded; 0013/0028/0005 corrected); runbook reconciliation; threat model | R1-07 | 6 d | DOC-05..07, DOC-13, DOC-17, E-H* |
| R6-02 | CSP enforcement (nonce or external theme script) | — | 1 d | `server.ts:90` TODO |
| R6-03 | Hashed scheduler tokens and host allow-list | R2-04 | 2 d | DB-07, DB-09 |
| R6-04 | Email delivery channel (if ADR-0008 is revisited) | Owner decision 8 | 5-10 d | SRV-42 |
| R6-05 | Integer paise money model | Schema revision window | XL | SRV-11 |
| R6-06 | Typed database client across server modules | R2-01 | 8 d | SRV-47 |

## Dependency graph (summary)

```
R1-01 lockfile ─┬─► R1-03 CI ─┬─► R2-01 handler extraction ─┬─► R2-06 atomic salary/publish
R1-02 red tests ┘             │                             ├─► R3-05/06 idempotency, validation
R1-05 budgets ────────────────┤                             ├─► R4-02 counts
R0-01 restore ──► R5-05 backups                             └─► R5-06 route tests
R0-02 lock checks (owner decision 2)                        
R2-02 grant matrix ──► R2-03 authority model (owner decision 1)
R2-04 ledger (owner decision 3) ──► R4-01 indexes, R6-03 tokens
R1-07 local stack ──► R5-01 nightly journey, R6-01 docs
R2-08 client structure ──► R2-09 pruning
```

## Milestones

| Milestone | Exit criteria |
|---|---|
| M0 "Safe" | Phase 0 complete: DR drill passes on current schema; lock checks in both paths; sign-up trigger narrowed; ops scripts hardened; parser replaced; F&F defects fixed with tests; viewer-scoped balances. |
| M1 "Green" | Phase 1 complete: clean install anywhere; all suites green; CI three jobs enforcing; jobs running in production with heartbeats; new developer can run the stack from docs. |
| M2 "One model" | Phase 2 complete: `can()` the only authority; browser grants match the server-write rule; server logic extracted and tested for the five money/auth modules; one migration ledger. |
| M3 "Complete" | Phase 3-4 complete: FY-aware tax, encashment policy, deep links, accessibility fixes, indexes, bounded payloads. |
| M4 "Observed" | Phase 5 complete: nightly real-backend journey, alerts, scheduled backups, dependency automation. |

Total estimated effort: ~106 engineering days across all phases (Phase 0-1: ~26 d; Phase 2: ~37 d; Phase 3-4: ~29 d; Phase 5: ~14 d; Phase 6 excluded as strategic). Assumptions: one engineer per stream, owner decisions available when needed, no new feature work interleaved in Phase 0-1.
