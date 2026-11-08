# Enhancement Backlog

Audit date: 2026-11-08. Enhancements are improvements beyond defect fixes. Each is grounded in a finding (ID in the "Grounded in" column) or marked **strategic** when it is a forward-looking suggestion not evidenced by a defect. Effort uses relative sizes: S (≤ 1 engineering day), M (2-5 days), L (1-3 weeks), XL (more than a sprint). Estimates assume one engineer familiar with the stack and do not include review or rollout.

Priority follows the audit scale: P1 high value/urgency, P2 meaningful, P3 nice to have.

## A. Architecture

| ID | Enhancement | What changes | Why | Expected outcome / value | Engineering impact | Effort | Dependencies | Risks | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E-A1 | Testable server handlers | Move each `createServerFn` handler body into `*.server.ts` functions `(db, actor, input)`; adapters stay thin | 28/37 function files untested; the P1 money defects are in untested glue | Server logic unit-tested against real Postgres; faster safe changes | Large refactor done module by module; no behaviour change | L | none (start with fnf, payroll, reimbursements, access) | Regression during extraction; mitigated by extracting before changing | Every handler ≤ 40 lines; each extracted function has a real-DB test; coverage gate includes `*.server.ts` extracted modules | P1 | SRV-44, QA-14 |
| E-A2 | Single authority model | All server checks via `can()`/`has_org_permission()`; SQL policies/triggers via `has_org_permission()`; TS matrix generated from DB or UI-only | Three sources drift; `admin` half-supported | One place to change a grant; admin role fully usable | Medium; touches ~10 TS modules and ~8 SQL objects | M | none | Behaviour change for `admin` role; needs role matrix review with owner | Tests fail on `has_role('hr_admin')` in SQL and `roles.includes` in TS; permissions-matrix test generated from DB | P1 | SRV-13, DB-13, DB-29 |
| E-A3 | Explicit server-only boundary | ESLint rule forbidding `*.functions.ts` → `*.server.ts` static imports except `authz.server`; runtime guard in server modules | Safety relies on compiler stripping | Structural guarantee against leaking server code | Small | S | none | Rule noise; allow-list | Lint fails on new static imports; existing ones migrated to dynamic imports | P2 | SRV-45 |
| E-A4 | One migration ledger | Either remove drizzle-kit (config, journal, snapshots) and document the catch-up kit, or journal all 99 and generate kits from the journal | Two ledgers, production URL in tooling config | No destructive-diff footgun; reproducible production catch-up | Small code, medium process | M | OPS-17 fix | Team habit change | `drizzle-kit` cannot reach production; kit guard test green in CI; runbook updated | P1 | DB-10, DB-31 |
| E-A5 | Shell in the layout route | Render `AppShell` once in `_authenticated/route.tsx`; screens render content only | 35/36 screens remount the shell | Fewer remounts, consistent titles, one place for idle timers | Medium; touches every route file | M | none | Layout regressions; covered by e2e | No route imports `AppShell`; e2e green; page titles consistent | P2 | FE-35, FE-45 |
| E-A6 | Split `data.ts` by domain and adopt the query-key factory | Domain query modules; `queryKeys` used everywhere; invalidation helpers | 745-line module, 175 literal keys, 280 KB chunk | Cache bugs eliminated by construction; budget met | Medium | M | none | Missed invalidations during migration | `test:budgets` green; lint rule forbids literal keys; FE-13 class of bug covered by a test | P2 | FE-14, FE-13, PERF-01 |
| E-A7 | Typed database client | Replace `type Db = any` with `SupabaseClient<Database>`; regenerate types in CI with diff check | ~400 `any`; stale generated types | Schema drift caught at compile time | Medium-large, mechanical | L | HYG-06 CI step | Type errors surface existing drift (that is the point) | Zero `any` for DB clients in `src/lib`; CI fails on stale `types.ts` | P2 | SRV-47, DB-10 |
| E-A8 | Integer paise for money (strategic) | Store and compute money as integer paise; format at the edge | Float rounding class | Exact arithmetic | Schema and code change; XL | XL | none | Large migration; defer until a schema revision is planned anyway | Property test: sums of line items equal totals exactly | P3 | SRV-11 |

## B. Product functionality

| ID | Enhancement | What / why | Value | Effort | Dependencies | Risks | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|---|---|---|
| E-B1 | Encashable-leave flag per code | Add `encashable` to leave rules/codes; F&F sums only encashable, non-negative balances | Correct settlements | S-M | none | Policy decision with HR | Settlement for a leaver with SL and CL encashes CL only | P2 | SRV-04 |
| E-B2 | FY-aware tax tables | `SLABS_BY_FY` with explicit failure when missing; owner enters FY2026-27 rates | Statutory correctness | S | owner input | Wrong rates if entered wrong; mitigated by test vectors | Payroll run for FY2026-27 uses FY2026-27 table or raises an attention item | P1 | SRV-05 |
| E-B3 | Return-to deep links after login | Validated `returnTo` through `/auth` | Notification and email links land on the item | S | none | Open redirect if not validated; use path allow-list | Clicking a notification while signed out lands on the item after login | P2 | FE-02, FE-03 |
| E-B4 | Reliable deferred approvals | Persist pending commits (IndexedDB) or `keepalive` fetch; show "pending sync" state | No lost approvals | M | none | Complexity in undo semantics | Approve then close tab within 5 s → approval persisted | P1 | FE-11 |
| E-B5 | Notification links highlight the item | Routes read `?id=` and scroll/highlight | Bell links useful | S | none | — | `/requests?id=x` highlights request x | P2 | FE-03 |
| E-B6 | Discard F&F draft | HR can delete a draft settlement (after DB-06 fix) with audit | Recover from mistaken initiation | S | DB-06 | — | Draft deleted; audit row written; settled rows refused | P3 | DB-06 |
| E-B7 | Second-person retention purge | Prepare/confirm by two accounts like publish | Irreversible action safeguarded | M | none | Slower purge | Purge requires a different confirming user | P3 | SRV-49 |
| E-B8 | Email delivery channel (strategic) | Real transactional email for announcements and approvals (ADR-0008 deferred) | Reach people outside the app | L | provider decision | Deliverability, PII | Announcement emails sent, dead-letter visible | P3 | SRV-42, ADR-0007/0008 |
| E-B9 | Alumni documents | Align nav and guard; expose relieving letter and F&F sheet per ADR-0025 | Alumni self-service complete | S | none | — | Alumni can open `/my-documents` and download the three documents | P2 | FE-01 |

## C. Developer experience

| ID | Enhancement | What / why | Value | Effort | Dependencies | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|---|---|
| E-C1 | Reproducible local stack | `compose.yml` with Supabase Postgres image; `bun run db:reset`, `db:migrate`, `db:seed`; getting-started guide | Clone → running in under an hour | M | OPS-02 | New developer follows the guide and runs the app and the real-DB tests | P1 | OPS-05, DOC-12 |
| E-C2 | Public-registry lockfile | Regenerate `bun.lock` against npmjs | Installs anywhere | S | none | `bun install --frozen-lockfile` succeeds on a clean GitHub runner | P1 | OPS-02 |
| E-C3 | Type-check tests and scripts | `tsconfig.test.json`; `typecheck:all` in CI | Catch errors in 194 files | S | none | CI runs both typechecks | P2 | OPS-11 |
| E-C4 | Re-enable lint nets | `no-unused-vars`, `no-explicit-any` (warn then error); one-time clean-up | Dead code stops accumulating | S-M | none | Zero unused imports; `any` count tracked | P2 | FE-42, HYG-07 |
| E-C5 | One test runner and naming | Convert `node:test` to `bun:test`; delete `.mjs` copies; rename batch-named files | Coherent suite | M | none | No `node:test` imports; no `.mjs`; names describe behaviour | P2 | QA-02..06 |
| E-C6 | Repo hygiene | Untrack `.env`, remove gitlink, unused assets, vendored skills not referenced, misplaced report; extend ignores | Clean tree | S | none | `git ls-files` shows none of the listed files; `git submodule status` clean | P2 | DB-17, HYG-* |
| E-C7 | Server-function catalogue and ERD generated from code (strategic) | Script that lists `createServerFn` names, permissions, validators; ERD from the replayed schema | Living documentation | M | E-C1 | Docs regenerate in CI | P3 | DOC-13 |

## D. Performance

| ID | Enhancement | What / why | Expected impact | Effort | Dependencies | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|---|---|
| E-D1 | Index the hot foreign keys | `CREATE INDEX CONCURRENTLY` on `employees.team_id`, `employees.reporting_manager_id`, `manager_teams.team_id`, `leave_requests.code_id/chain_id`, `leave_balances.code_id`, `payroll_run_overrides.employee_id`, `fnf_clearances.settlement_id` first | RLS predicates stop scanning; measurable on orgs > 200 people | S | none | `EXPLAIN` on `people_view_ids()` shows index use; 39 → ≤ 10 unindexed FKs | P2 | DB-12 |
| E-D2 | Server-side counts for badges | RPC/view returning pending counts instead of fetching all requests with events | Home/Approvals load independent of history size | M | none | Home payload for HR with 10k requests < 50 KB | P2 | FE-18 |
| E-D3 | Fix the budget harness and meet budgets | Correct entry-chunk pattern; remove constant latencies; split `data.ts`; lazy heavy deps | Honest budgets, faster routes | M | E-A6 | `test:budgets` green and in CI | P2 | PERF-01, OPS-12 |
| E-D4 | Report grid rendering | Stable callbacks, rAF scroll, ResizeObserver viewport | Smooth 31-column grids for 200+ employees | S-M | none | No per-scroll re-render of memoised cells | P3 | FE-36 |
| E-D5 | Direct-to-storage uploads | Signed upload URL then server registration | 10 MB uploads without 13 MB JSON | M | none | Document upload bypasses server function body | P3 | FE-40 |
| E-D6 | Batch chatty queries | One RPC for code usage and job runs | Fewer round trips on Codes and System Health | S | none | ≤ 2 requests per screen load | P3 | FE-39 |

## E. Security

| ID | Enhancement | What / why | Effort | Dependencies | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|---|
| E-E1 | Grant-matrix-as-code | One revoke migration for browser writes; real-DB test asserting the exact matrix | M | FE-07 server function | `real-db-write-matrix` asserts every table's grants; no browser write succeeds on server-only tables | P1 | DB-08 |
| E-E2 | Hashed scheduler tokens and host allow-list | Store hashes; compare in `cron-job.server.ts`; `trigger_scheduled_route` validates host; exclude from backups | M | none | Backup contains no usable token; posting to a foreign host fails and is recorded | P2 | DB-07, DB-09 |
| E-E3 | Error-message boundary | `dbError()` and `toUserMessage()`; lint rule | M | none | No `error.message` thrown to clients; toasts show mapped copy | P2 | SRV-33, FE-47 |
| E-E4 | CSP enforcement | Nonce or external theme script; switch header to enforced | S | none | `Content-Security-Policy` enforced with no `unsafe-inline` | P2 | server.ts TODO |
| E-E5 | Safe spreadsheet parsing | Server-side parse with maintained library; size/row caps | M | none | Fuzzed malicious workbook rejected; `bun audit` clean for parser | P1 | DEP-01, FE-54 |
| E-E6 | Hardened ops scripts | Environment guards, random seed passwords, additive audited role grants | S | none | Seed refuses non-local; grant-admin writes audit and grants `admin` | P1 | DB-03, DB-05 |
| E-E7 | Threat model document | Roles, trust boundaries, accepted risks | S | none | Document reviewed by owner | P3 | DOC-13 |

## F. UX / UI

| ID | Enhancement | What / why | Effort | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|
| E-F1 | Loading/error states on Mark and Home | `QueryState` on the two daily screens with retry | S | Offline Mark shows an error with retry, not "Not marked" | P2 | FE-12 |
| E-F2 | Money forms on react-hook-form + zod | Controlled inputs, `inputMode="decimal"`, confirm on payroll changes | M | Clearing a deduction asks for confirmation; `1e3` rejected | P2 | FE-21 |
| E-F3 | Keyboard shortcut hardening | Ignore modifier chords; require explicit focus; respect other dialogs | S | Cmd+A selects text; Ctrl+R reloads | P1 | FE-25 |
| E-F4 | Accessibility fixes | Buttons for group headers, `aria-disabled` cells, focus traps, `<th scope>`, labels, 44 px targets | M | axe + manual keyboard pass green on Report, Work Hours, Notifications | P2 | FE-26..FE-32 |
| E-F5 | Pending states on punch buttons | `useMutation` with disabled-while-pending | S | Double-click produces one punch | P2 | FE-17 |
| E-F6 | Consistent dates, locale and terminology | Shared formatters (en-IN), glossary terms, one product title | S-M | No raw ISO dates; one title | P3 | FE-45, FE-49 |
| E-F7 | Per-query freshness for approvals | Shorter staleTime and focus refetch on the approvals queue; touch prefetch | S | Returning to Approvals after 60 s shows new items without manual refresh | P3 | FE-41 |

## G. Automation, testing and observability

| ID | Enhancement | What / why | Effort | Dependencies | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|---|---|
| E-G1 | CI restored in three jobs | unit+coverage+budgets; real-postgres (replay + access tests + verify SQL); browser (build + Playwright with health probe mocked) | M | E-C2, QA-19 | All three green on `main`; `TEST_DATABASE_URL` mandatory in job 2 | P1 | OPS-01 |
| E-G2 | Nightly real-backend smoke journey | Disposable Supabase project; onboard → mark → approve → payroll → publish → payslip | L | E-G1 | Journey green nightly; failures alert | P2 | QA-08 |
| E-G3 | Dependency automation | Renovate/Dependabot + `bun audit --audit-level high` in CI | S | none | PRs opened for updates; CI fails on new high advisories | P2 | OPS-10, DEP-06 |
| E-G4 | Observability | Structured logs with request id; uptime check on `/api/public/health`; heartbeat on all nine jobs; alert on `cron_job_runs.status='failure'` | M | OPS-07 config | Simulated job failure alerts within one tick | P2 | SRV-50, OPS-07, OPS-08 |
| E-G5 | Scheduled encrypted backups and drills | Monthly `pg_dump` to off-site storage; quarterly restore drill against current schema | M | DB-01 fix | Drill report shows restore of a finalized run succeeding | P1 | OPS-09, DB-01 |
| E-G6 | Generated-artefact freshness checks | CI diff for `types.ts`, `seed.sql`, catch-up kit | S | none | CI fails on stale artefacts | P2 | HYG-06, OPS-17 |

## H. Documentation

| ID | Enhancement | Effort | Acceptance criteria | Priority | Grounded in |
|---|---|---|---|---|---|
| E-H1 | Rewrite README (what it is, stack, getting started, scripts, links) | S | New engineer runs the app from README alone | P1 | DOC-01, DOC-12 |
| E-H2 | Reconcile tests/README, ci-budgets, AUDIT-LEDGER with reality (or supersede with this audit) | S | No statement contradicts `ci.yml` or scripts | P1 | DOC-02..04 |
| E-H3 | Regenerate PROJECT-DOCUMENTATION for 37 screens | M | Every route documented | P2 | DOC-05 |
| E-H4 | ADR hygiene: mark 0001 and 0029 superseded; record decision D10; fix 0013/0028/0005 statements | S | ADR index consistent with migrations | P2 | DOC-06, DOC-07, DOC-17 |
| E-H5 | Runbooks: deployment/rollback; fix backup-restore, migration-reconciliation, staging-baseline, cutover | M | Operators can follow each runbook on a 0098 schema | P2 | OPS-06, DOC-17, DOC-10 |
| E-H6 | Environment-variable reference; complete `.env.example` | S | Every variable read in code is documented | P2 | OPS-04 |
| E-H7 | Triage `.lovable/plan.md` and open `.scratch` items into the tracker or close them | S | No untracked review findings | P3 | DOC-08 |

## Quick wins (≤ 1 day each, high value)

E-C2 lockfile, E-E6 ops scripts, E-F3 shortcuts, E-B2 FY tables, FE-10 scoping fix, DB-04/SRV-12 lock checks, DB-06 trigger, OPS-17 kit regeneration, QA-21 date formatting, E-H1/E-H2 docs, E-C6 hygiene, E-D1 indexes.

## Items to defer

E-A8 integer paise (wait for a schema revision), E-B8 email channel (ADR decision pending), E-C7 generated docs (after E-C1), E-D5 direct uploads (after storage policy review).
