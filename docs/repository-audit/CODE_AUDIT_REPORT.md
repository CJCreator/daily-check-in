# Code Audit Report

Audit date: 2026-11-08. Scope: the whole repository at commit `4755274`. Every finding here has an entry in `MASTER_FINDINGS.csv` with the same ID; this report gives the evidence and reasoning. Severity: P0 critical, P1 high, P2 medium, P3 low. Confidence: Confirmed (read end to end or reproduced), High, Medium, Needs validation.

Method: four parallel deep reviews (database and migrations; server functions and domain logic; frontend; tests, CI, scripts and docs) plus a validation pass in which the code was built, linted, type-checked and tested, all 99 migrations were replayed onto a shimmed Postgres and the 605 integration tests were executed against it (see `TESTING_AND_VALIDATION_REPORT.md`). Line references were spot-checked by the lead auditor for every P0/P1 finding.

## 1. Headline

The codebase is far more mature than its README suggests: 165 server functions all carry authentication middleware, authorization is centralised in SQL (`can()`/`has_org_permission()`), all 63 tables have RLS, all 57 security-definer functions pin `search_path`, money is `numeric`, and state transitions run in single SQL transactions with two-person rules. Validation confirms this: 601 of 605 real-database access tests pass and `verify-production.sql` reports zero failures on a clean replay.

The material defects are concentrated in three places:

1. **Money glue code that is not covered by tests**: three confirmed defects in Full & Final settlement (`fnf.functions.ts`) mis-state what a leaver is paid (SRV-01, SRV-02, SRV-03).
2. **Lock bypasses around finalized payroll**: both the SQL approval path (DB-04) and the TypeScript skip-level override (SRV-12) can rewrite attendance and balances under a finalized run.
3. **Operational safety net removed**: CI runs no tests (OPS-01), the lockfile is not installable outside Lovable's network (OPS-02), backups cannot be restored for the current data shape (DB-01), and the real-database test tier never runs anywhere automatically (QA-01).

## 2. Architecture and design

| ID | Sev | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| SRV-13 | P2 | Two independent authorization sources | `src/lib/permissions.ts:66-135` TS matrix consumed by `holdsAtLeast`/`roleGrantsAtLeast` in `attendance-correction.server.ts:41`, `approval-authority.server.ts:21-37`, `leave-approval.server.ts:140`, `employee.functions.ts:803,909`; raw role reads in `bulk-salaries.functions.ts:77` and `fnf.functions.ts:63-66`. Changing a grant in `role_permissions` (the documented intent of migration 0068) does not change these paths. | Route every server check through `can()`/`has_org_permission()`; keep the TS matrix for navigation hints or generate it from the database. |
| DB-13, DB-29 | P2/P3 | SQL side has the same split | Storage policies and triggers use `has_role(...,'hr_admin')` (`0010:25-39`, `0045:29-40`, `0077:80,129-135`); `transition_request` hard-codes approver roles (`0077:398-412`) while `transition_reimbursement` already uses `can()` (`0096:318-320`). A pure `admin` cannot manage payslip PDFs or count as an HR-stage approver. | Replace `has_role('hr_admin')` with `has_org_permission()`; add a catalogue test forbidding the old pattern. |
| SRV-44 | P2 | God handlers and duplicated infrastructure | `calculatePayrollRun` ~550 lines (`payroll.functions.ts:503-1050`), `batchOverrideAttendanceEntries` ~350, `finalizeAndSettleFnfCore` ~300, `getDatabaseHealthReport` ~500; `admin()` helper duplicated in ~22 files with two divergent variants; `salary_rules -> buildSnapshot` mapping in four places; `fetchAll` in three; letterhead PDF prologue in five. | Extract pure steps into testable functions; one shared `admin()`/`fetchAll`; incremental. |
| SRV-45 | P2 | Server modules imported statically from client-shipped files | 28 `*.functions.ts` files import `authz.server` at top level; `approvals.functions.ts:9-29` imports four server modules. TanStack Start strips `.handler()` bodies and Rollup tree-shakes, so nothing sensitive ships today (verified: no static import of `client.server` outside `*.server.ts`), but it is a convention, not a guarantee. | Add a server-only guard (`if (!import.meta.env.SSR) throw`) or an ESLint `no-restricted-imports` rule for `*.functions.ts -> *.server.ts`. |
| SRV-46 | P3 | Cross-feature dynamic imports hide cycles | `holidays.functions.ts:449` pulls the 2,000-line approvals module for one helper; `worktime.functions.ts:160` invokes another `createServerFn` from inside a handler (re-runs middleware). | Move pure helpers to plain modules. |
| FE-35 | P2 | `AppShell` mounted per route, not in the layout | 35 of 36 screens render `<AppShell>`; header, command palette, notification bell, idle timers and BroadcastChannel listeners (`AppShell.tsx:180-305`) remount on every navigation. | Render once in `_authenticated/route.tsx`. |
| FE-46 | P3 | Business rules inside components | Punch eligibility in a `mutationFn` (`mark.tsx:155-186`), `isSoleActiveAdmin` in `employees.tsx:118-135`, `any[]` mappers in `data.ts`. | Move to `src/lib`. |
| FE-43 | P3 | No rule for `components/` vs `features/` | 593-line `CockpitHome` and 511-line `TeamBlock` live in `components/`; `components/HrWorkHoursDashboard.tsx` is a re-export shim. | Define the rule and move files. |
| DB-10, HYG-08 | P2 | Drizzle tooling is a footgun | `drizzle/schema.ts` is a blank stub while `drizzle.config.ts:5-8` points `drizzle-kit` at it and at the production migration URL; the journal ends at 0064 so 34 migrations are invisible to `drizzle-kit migrate`. | Remove `dbCredentials` or drop drizzle-kit entirely; commit to one migration ledger (the catch-up kit) and document it. |

Positive: the nav model (`src/lib/nav.ts`) is a single source for both the route guard and menus, deny-by-default; the Start compiler boundary is respected (zero static service-role imports in client-shipped files); SQL state machines (`transition_request`, `finalize_payroll_run`, `publish_payroll_run`) lock rows, compare-and-set and write events in one transaction.

## 3. Code quality

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| FE-42, HYG-07, OPS-11 | P2 | Lint and type nets switched off | `eslint.config.js:46-47` disables `no-unused-vars` and `no-explicit-any`; `tsconfig.json` has `noUnusedLocals: false` and includes only `src/`, so 184 test files and 10 scripts are never type-checked. Result: 157 unused locals in client code; nine payroll components share a byte-identical 40-line import block of which ~18 symbols are unused (`DeleteDraftDialog.tsx:1-42`). |
| SRV-47 | P3 | `any` as the database type | `type Db = any` in `leave-approval.server.ts:19`, `chain-flow.server.ts:16`, `notify.server.ts:10`, `worktime.server.ts:20`; ~260 `any` sites server-side, 141 client-side. Schema drift (DB-10 shows stale generated types) is undetectable at compile time. |
| SRV-33, FE-47 | P2 | Raw database errors surface to users | 202 `throw new Error(error.message)` sites plus 16 bare rethrows in `src/lib/*.functions.ts`; 48 `toast.error(e.message)` sites and `QueryState.tsx:43-46` render them verbatim. PostgREST messages carry constraint and column names. |
| SRV-22 | P3 | Hand-rolled validators | Only 11 of 40 server-function files use zod; the rest cast with `String()`/`Number()` and rarely cap length (`saveEmployee`, `saveCompanyProfile`, offboarding reasons, notes). |
| SRV-20 | P3 | Unescaped `ilike` | `onboarding.server.ts:237,245`, `codes.functions.ts:123`, `employee.functions.ts:642` pass user text to `ilike`; `_` and `%` are wildcards. `escapeLike` already exists in `audit-log.ts:117`. |
| FE-14, FE-13 | P2 | Query-key factory unused | `src/lib/queryKeys.ts` has zero consumers outside `data.ts`; 175 literal keys. Concrete bug: organisation settings invalidate `["company-profile"]` while the header reads `["company_profile"]` (`settings_.organization.tsx:62-65,106` vs `data.ts:129`). |
| FE-04 | P3 | Typed router bypassed | 16 `as any` on `to=` (`CommandPalette.tsx:138-235`, `AppShell.tsx:589-627`, `route.tsx:26`). |
| FE-44 | P3 | `ErrorBoundary` mutates `this.state` directly | `ErrorBoundary.tsx:50,103-108`. |
| FE-45 | P3 | Inconsistent formatting | Raw ISO dates in six dialogs; `en-US` and `en-IN` both used despite ADR-0020; page titles alternate between "CheckInDaily" and "Attendance Tracker". |
| FE-49 | P3 | Terminology drift | "HR / Admin", "HR Administrators", `[HR]`, "Management Hubs", "Cockpit" versus the `CONTEXT.md` glossary. |
| SRV-07 | P3 | `||` where `??` was meant | `fnf.functions.ts:403,641`: an explicit 0-day notice becomes the 60-day default. |
| FE-38, DEP-02, HYG-05 | P3/P2 | Dead code and assets | 25 unused `ui/*` primitives (including a 779-line `sidebar.tsx`), 943 KB of never-imported logo PNGs, 23 runtime dependencies used only by dead primitives, `@hookform/resolvers` never imported. |

The two ESLint warnings reported by `bun run lint` (`useApprovalsActions.ts:96,152`, `act` missing from `useCallback` dependencies) are real stale-closure risks in the retry callbacks and should be fixed rather than suppressed.

## 4. Functional completeness and correctness

### 4.1 Money (payroll, F&F, tax)

| ID | Sev | Conf | Finding |
|---|---|---|---|
| SRV-01 | P1 | Confirmed | `saveFnfDraft` (`fnf.functions.ts:905-947`) computes with the **previously stored** waiver flags and then writes the new flags next to the stale amounts; the first save with "waive notice" stores a non-zero recovery with `notice_waived = true`. Verified by reading `calculateFnfDraftCore` (`:646-663`) which takes flags from the row, and the handler which passes none. |
| SRV-02 | P1 | Confirmed | HR's `settlement_tds` override is stored (`:928`) but `net_settlement` comes from `computeFnfSettlement` using `employee.monthly_tds` (`:812`). Statement prints a TDS that was not subtracted. |
| SRV-03 | P1 | High | Exit-month proration feeds `computePayslip` only stored `attendance_entries` (`:786-806`), whereas payroll adds `payrollCalendarForEmployee().implicitCodes` for week-offs and holidays (`payroll.functions.ts:869-879`). Unmarked weekends in the exit month become Loss of Pay. The comment at `:736-741` claiming parity is false. |
| DB-04 | P1 | Confirmed | `transition_request` approve/force paths upsert `attendance_entries` and bump `leave_balances` with no `payroll_locked_for()` check (verified on the replayed database: the function body does not reference it; `transition_cancellation` and `request_regularization` do). A request approved after finalization changes a finalized run's inputs. |
| SRV-12 | P2 | Confirmed | The TypeScript skip-level `override()` (`leave-approval.server.ts:372-450`) likewise never calls `assertPayrollOpen` and can drive a balance negative. |
| SRV-04 | P2 | High | Leave encashment sums every code's balance, including negative ones; no encashable flag exists. |
| SRV-25 | P2 | Confirmed | `publishPayrollRun` uploads all PDFs and sets `pdf_url` **before** the `publish_payroll_run` RPC; on rejection the run stays finalized with downloadable PDFs. |
| SRV-26 | P2 | Confirmed | `recordSalaryRevision` is three independent writes with an unchecked error; `commitSalaryBatch` updates `base_salary` with no history row, so `getSalaryAsOf` falls back silently. |
| SRV-05/06/08/09/10 | P2-P3 | Needs validation | FY-fixed tax slabs, basic/HRA annualisation, gratuity 240-day rule, ESI contribution-period persistence, joiner proration under fixed divisor. These are policy or statutory interpretation questions for the owner. |
| DB-06 | P2 | Confirmed (live) | `DELETE FROM fnf_settlements` is a silent no-op: `check_fnf_settlement_lock` returns `NEW` on DELETE (`0019:112-125`). Reproduced on the replayed database: `DELETE 0`, row remains. |
| DB-33 | P3 | Confirmed | Holiday guard blocks edits while any run, including drafts, covers the date and tells HR to "finalize". |

### 4.2 Workflows and UI behaviour

| ID | Sev | Finding |
|---|---|---|
| FE-10 | P1 | `leaveBalancesQuery` (`data.ts:671-689`) has no employee filter. Employees see only their rows under RLS, but HR (org-wide `leave.balance.adjust`) receives every employee's balances; Home and Requests render one chip per row and `LeaveRequestSheet.tsx:125` `balances.find(code)` projects another person's balance into HR's own leave request. |
| FE-11 | P1 | Approvals show "Approved" and hide the row immediately, but the server call is deferred 5 s for undo; the unmount/`beforeunload` flush is a plain async fetch, so a tab close or refresh within 5 s loses the approval (`useApprovalsActions.ts:168-213,95-106`; same pattern for withdraw in `requests.tsx:103-131`). |
| FE-25 | P1 | Keyboard shortcuts ignore modifiers: Cmd/Ctrl+A approves the focused request and Ctrl+R opens Reject while blocking reload (`useApprovalsKeyboard.ts:60-100`); `focusedIndex` starts at 0 so the first row is always armed. |
| FE-08 | P2 | Unvalidated `month` search param crashes Report and Mark (`month.ts:17-27` throws `RangeError` for `2026-13`, verified). |
| FE-12 | P2 | Mark and Home default to `[]` while loading or after error, so every day reads "Not marked" with zero totals and no retry. |
| FE-15 | P2 | `meQuery` swallows errors (`data.ts:89-123`): a transient failure shows "Your account isn't linked to an employee record yet" and strips navigation; `payslipRunEmployeeKeysQuery` returns `[]` on error so finalized report cells look editable (server still rejects). |
| FE-16 | P2 | Seven queries ignore PostgREST's 1,000-row cap despite `fetch-all.ts` saying they must page (`data.ts:181,214,376,505,594,609,671`). |
| FE-17 | P2 | Start Day / Break / End Day have no pending state; double punches possible (`CockpitHome.tsx:200-283,424-476`). |
| FE-21 | P2 | No form library in use; 47 `type="number"` inputs parse with `Number()` and save on blur; clearing a payslip deduction saves `0` with no confirmation (`PayslipTable.tsx:203-218`). |
| FE-01/02/03 | P2 | Alumni nav offers a forbidden route; deep links are dropped on login; notification links pass `search: { id }` that no route reads. |
| SRV-42 | P3 | "Announcements" never send email although the table and function names say so. |
| SRV-28, SRV-29, SRV-30, SRV-31 | P3 | Idempotency gaps: re-run offboarding keeps `prepared_by`; leave submit uses manual compensation; notification debounce is per-process; auto-checkout double-closes. |

No placeholder screens, "coming soon" labels or dead buttons were found; the eight unreachable "Only HR / Admin" fallbacks (FE-09) are dead code rather than missing features.

## 5. Security (summary; full detail in `SECURITY_AUDIT.md`)

Authorization is sound at the function level: 165/165 server functions authenticate, 117 check a permission explicitly and the remainder are self-scoped or delegate to SQL. The security findings that matter are DB-02 (auth trigger re-links an existing employee to a new sign-up with a matching email), DB-03 (demo seed can create a known-password HR admin on production), DB-05 (break-glass script grants the wrong role and deletes others), DB-08/FE-07 (browser-side writes still permitted on money/config tables, used by at least one screen), DEP-01 (vulnerable `xlsx` parsing HR uploads), DB-07/DB-09 (plaintext cron tokens exportable and postable to any configured host), SRV-33 (error detail leakage) and DB-17 (`.env` tracked).

## 6. Performance and scalability

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| PERF-01 | P2 | Asset budgets fail | `QueryState-*.js` 178.1 KB and `data-*.js` 279.7 KB exceed the 150 KB core-route budget; total JS 2,057 KB (measured). |
| OPS-12 | P2 | Budget harness reports fiction | Synthetic latencies are constants (`check-budgets.ts:44-50`); the initial-entry check matches no file. |
| DB-12 | P2 | 39 foreign keys without an index | Measured on the replayed schema: `employees.team_id`, `employees.reporting_manager_id`, `leave_requests.code_id/chain_id`, `leave_balances.code_id`, `payroll_run_overrides.employee_id`, `manager_teams.team_id`, all `*_by` columns. `employees.team_id` sits under `can()`, `people_view_ids` and the teams policy. |
| FE-18 | P2 | Full request history loaded for a badge | `scopedRequestsQuery` fetch-alls every request with nested events on Home, Team, Approvals and Work Hours. |
| FE-35 | P2 | Shell remounts per route | see §2. |
| FE-36 | P2 | Report grid memo defeated | Inline `onFocusCell` closure per `memo(ReportCell)`; scroll `setState` per event; viewport measured once at mount. |
| FE-37 | P2 | Employees page eagerly loads org-wide salaries and statutory PII | `employees.tsx:139-149`; each visit is an audited org-wide PII read. |
| FE-39, FE-40, FE-41 | P3 | N+1 HEAD requests per code and per job; base64 uploads through server functions; 60 s stale approver queue with focus refetch off. |
| SRV-21 | P3 | Unbounded batch inputs on fan-out endpoints. |
| SRV-41 | P2 | Zoho Cliq webhook without timeout on the critical path of decisions, publish and cron sweeps. |

What is good: route-level code splitting with intent preload; `xlsx` always dynamically imported; `fetchAll` on the largest queries; virtualised report grid; composite and partial indexes added in 0027/0028/0031; `staleTime` and `gcTime` set deliberately. The perf test tier (QA-11) provides no evidence either way because it measures pure functions in memory.

## 7. Database and data integrity (summary; detail in `SECURITY_AUDIT.md` and `MASTER_FINDINGS.csv` DB-*)

Confirmed on a full replay: 63 tables all with RLS, 95 policies, 57 security-definer functions all with `search_path`, no float money, no naive timestamps. Defects: DB-01 restore path broken by 0082/0091 triggers (P0), DB-04 approval path ignores payroll lock (P1), DB-06 silent DELETE no-op, DB-11 `NOT VALID` constraints never validated, DB-15 duplicate table definitions with divergent types, DB-18 mixed `ON DELETE` semantics on `employees`, DB-19 non-unique email, DB-24 retention without concurrency guard or archive uniqueness, DB-25 payslips bucket never created by migration, DB-26 overlap constraint created inside `EXCEPTION WHEN OTHERS`, DB-27/28 negative balances and alumni `has_role` (needs owner validation).

## 8. Frontend and UX (summary; detail in FE-* rows)

Thirty of thirty-six screens use `QueryState`; the two daily-use screens (Mark, Home) do not (FE-12). Accessibility scans with axe report zero serious or critical violations on 30 authenticated scans, but code review found keyboard gaps the scanner cannot see: clickable `<div>` headers (FE-26), `disabled` read-only grid cells that break roving focus (FE-27), custom dialogs without focus traps (FE-28), missing `<th scope>` on 32 tables and contrast-token misuse (FE-29), unlabelled controls (FE-30), sub-44 px targets in the report grid (FE-32). Forms are hand-rolled (FE-21, FE-24). Terminology and date formatting are inconsistent (FE-45, FE-49).

## 9. Backend and API

All server functions go through `requireSupabaseAuth` and the CSRF middleware; request validation is present in 129 of 165 functions but only 11 files use zod (SRV-22); error responses leak database text (SRV-33); there is no API versioning (not needed for an internal RPC surface); rate limiting is absent on `/api/public/cron/*` (SRV-38) and relies on Supabase for auth endpoints; background jobs are well wrapped by `cron-job.server.ts` but six of nine have no heartbeat (OPS-07) and none has ever run on production per the cutover runbook; retries exist only for invites (SRV-32, acceptable); idempotency is strong in SQL and weaker in TypeScript glue (SRV-25/26/29/31).

## 10. Testing (summary; detail in `TESTING_AND_VALIDATION_REPORT.md`)

1,157 unit tests (2 failing on a clean checkout: QA-21, OPS-17), 605 integration tests of which 585 skip without a database (QA-01), 24 e2e and 30 a11y checks that pass against mocked Supabase once the health probe is reachable (QA-19). Coverage gate would fail on `chain-flow.server.ts` at 49 % (QA-13). Four `.mjs` suites test copies of the code (QA-02); 18 files are source-grep meta-tests (QA-04); 28 of 37 server-function files have no test (QA-14).

## 11. DevOps and infrastructure (summary)

OPS-01 (CI without tests), OPS-02 (private-mirror lockfile), OPS-05 (no reproducible local database), OPS-06 (deployment undocumented), OPS-07 (jobs never run in production, heartbeats missing), OPS-08 (pull-only monitoring), OPS-09 (backups unscheduled, plaintext), OPS-10 (no dependency automation), OPS-17 (catch-up kit not reproducible), DB-17/HYG-09 (`.env` and a dangling gitlink committed).

## 12. Documentation (summary; detail in `GAP_ANALYSIS.md` §6)

Seventeen documentation findings. The root README is the original Phase-1 prompt (DOC-01); `tests/README.md`, `docs/ci-budgets.md` and `docs/AUDIT-LEDGER.md` describe CI gates that do not exist (DOC-02/03/04); `PROJECT-DOCUMENTATION.md` covers 11 of 37 screens (DOC-05); ADR-0001 and ADR-0029 are superseded without being marked (DOC-06/07); twelve runbook statements contradict the SQL (DOC-17); the seeded onboarding guide publishes a shared demo password (DOC-09).

## 13. Strengths worth preserving

- Authentication and authorization discipline across 165 server functions; SQL as the single enforcement point for state machines and two-person rules.
- RLS everywhere, least-privilege function exposure (only `signup_open` callable anonymously), `search_path` pinned on every definer function.
- Critical audit writes that fail the action when the audit row cannot be written; statutory reads audited.
- Real-Postgres integration tier design (transaction per test, `SET LOCAL ROLE`, JWT claims), read/write matrices, catalogue invariants, function-exposure tests, and genuine property-based tests for the money modules.
- Generated, unit-guarded production catch-up kit with preflight and post-verification SQL.
- Security headers on every response, CSRF middleware re-enabled explicitly, timing-safe cron secret comparison, PII-free Zoho Cliq payloads, hex-encoded PDF text, magic-byte upload checks, signed 60 s storage URLs.
- Thirty numbered ADRs and a domain glossary that the code largely follows.

## 14. Assumptions and limitations

- Production state (applied migrations, Auth settings such as email confirmation, bucket existence, `app_base_url`) was not inspected; several DB findings are rated High rather than Confirmed for that reason.
- The replayed database used stub `pg_cron`/`pg_net`; three tests that need real `pg_net` could not be evaluated.
- Browser suites ran against the Vite dev server with the health probe stubbed; no production build was browser-tested.
- Roughly 40 small server functions and ~25 secondary screens were inventoried and pattern-checked rather than read line by line; SQL bodies of `can()`, `transition_request` and `finalize_payroll_run` were read for lock checks and grants but not re-derived for business correctness.
- Git history before 2026-10-09 is not in the repository, so churn and authorship analysis is limited to 58 commits.
