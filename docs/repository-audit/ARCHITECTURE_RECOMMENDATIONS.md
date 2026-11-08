# Architecture Recommendations

Audit date: 2026-11-08. This document describes the architecture as implemented, where it is weak, and what to change. It deliberately avoids recommending a rewrite: the current structure is sound and the recommended changes are consolidations, boundaries and tests, not new frameworks.

## 1. Current architecture

```
┌──────────────────────── Browser (React 19, TanStack Router + Query) ────────────────────────┐
│ routes/_authenticated/* (ssr:false)  ── beforeLoad: meQuery + canReachPath (nav.ts)         │
│ features/* + components/*            ── reads: supabase-js → PostgREST under RLS            │
│                                      ── writes: createServerFn RPC (165 functions)          │
│                                      ── files: Storage signed URLs                           │
└──────────────┬────────────────────────────────────────────────┬──────────────────────────────┘
               │ Bearer JWT                                     │ apikey (anon) + JWT
┌──────────────▼───────── TanStack Start server (Nitro → Cloudflare Workers) ─────────────────┐
│ server.ts (error page, security headers)  start.ts (CSRF, auth attacher)                    │
│ src/lib/*.functions.ts ── requireSupabaseAuth → requirePermission/requireOrgPermission      │
│       └─ either: RPC as the caller (transition_request, finalize/publish_payroll_run, …)     │
│          or:     supabaseAdmin (service role) after the permission check                     │
│ src/lib/*.server.ts   ── notify (Cliq), pdf, cron-job wrapper, leave/offboarding engines     │
│ routes/api/public/cron/* ── bearer secret or per-job DB token → sweeps                       │
└──────────────┬───────────────────────────────────────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────── Supabase ─────────────────────────────────────────────┐
│ Postgres: 63 tables (RLS), 95 policies, 81 functions (57 SECURITY DEFINER), 36 triggers      │
│   authority: can(perm, employee) / has_org_permission(perm) over permissions/role_permissions│
│   state machines & four-eyes rules in SQL; append-only audit_logs                            │
│ Auth (email/password; first sign-up becomes HR admin; handle_new_user links employees)       │
│ Storage: payslips, branding, employee-documents (private; policies on storage.objects)       │
│ pg_cron (10 jobs) → pg_net → trigger_scheduled_route → /api/public/cron/*                    │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Key design decisions that are working:

- **Database as the enforcement point.** Permissions, state transitions, immutability and two-person rules are in SQL and apply regardless of which client writes. Validation on a full replay (601/605 access tests, zero `verify-production` failures) confirms this.
- **Reads under RLS, writes through server functions.** Keeps the browser simple while centralising validation and audit.
- **Thin platform layer.** No bespoke backend service; cron, storage and auth come from Supabase; the Start server is stateless.
- **Navigation model as a single source** for guards and menus.

## 2. Weaknesses

### 2.1 Authority is defined in three places
SQL `can()` (data-driven), the TypeScript `ROLE_PERMISSIONS` matrix with `holdsAtLeast`, and hard-coded role names in both TS (`has_role` RPC, `user_roles.role === 'hr_admin'`) and SQL (`has_role(...,'hr_admin')` in storage policies and triggers; approver roles in `transition_request`). The `admin` role introduced in 0073 is therefore only partially functional, and a change in `role_permissions` does not propagate. (SRV-13, DB-13, DB-29)

### 2.2 The "writes go through the server" rule is not enforced by grants
35 tables still grant INSERT/UPDATE/DELETE to `authenticated`; for 22 of them a permissive HR policy makes the write succeed from the browser, skipping validation and `audit_logs`. One screen uses this path today. (DB-08, FE-07)

### 2.3 Business logic is embedded in framework handlers
165 handlers inline their logic; the largest exceed 500 lines; 28 of 37 files have no tests because handlers cannot be invoked outside the framework. The three P1 money defects live in this layer. (SRV-44, QA-14)

### 2.4 Lock semantics are implemented twice and incompletely
The payroll lock (`payroll_locked_for` / `payrollLockState`) is honoured by cancellation and regularization but not by `transition_request` approval nor by the TypeScript skip-level `override()`. (DB-04, SRV-12)

### 2.5 Two migration ledgers
Drizzle's journal stops at 0064; the real path to production is a generated catch-up kit. `drizzle.config.ts` still points `drizzle-kit` at a blank schema and the production URL. (DB-10)

### 2.6 Recovery path broken by later integrity triggers
`restore-db.ts` replays rows through PostgREST in table order; triggers from 0082/0084/0091 refuse or rewrite them. (DB-01, DB-16)

### 2.7 Client-side structure
`AppShell` per route, a 745-line `data.ts` with literal query keys, no form library, business rules in components. (FE-35, FE-14, FE-21, FE-46)

### 2.8 Server-only boundary by convention
`*.functions.ts` import `*.server.ts` statically and rely on the Start compiler to strip them. Safe today; not guaranteed. (SRV-45)

### 2.9 Observability
No request id, no structured logs, process-global error capture, heartbeat on three of nine jobs, pull-only health. (SRV-50, OPS-07, OPS-08)

## 3. Proposed target architecture (incremental)

### 3.1 One authority model: `can()` everywhere
- Server: replace `holdsAtLeast`/`roleGrantsAtLeast`/`has_role` usages with `requirePermission`/`requireOrgPermission`; where a role-specific stage rule is needed (team-lead stage vs manager stage), express it as a permission at a scope (`request.approve` at `team` vs `managed`) and ask `can()` with the target employee.
- SQL: `has_org_permission()` in storage policies and triggers; `transition_request` resolves approver authority with `can()` like `transition_reimbursement` already does.
- Client: `permissions.ts` becomes a generated file (from `permissions`/`role_permissions`) used only for navigation hints; a test asserts it matches the database.
- Migration strategy: one migration per surface (storage, triggers, transition_request), each with a real-DB test; existing `permissions-matrix` test continues to guard the seed.

### 3.2 Grant matrix as code
- One migration revoking INSERT/UPDATE/DELETE from `authenticated` on every table the browser does not write (pattern of 0090/0096), keeping only `work_sessions`/`work_breaks` self-punch paths if they must remain direct (or move those too).
- `real-db-write-matrix.test.ts` asserts the full matrix so a future `GRANT` fails CI.
- Move `ShiftPolicyPanel` to a server function first.

### 3.3 Handler extraction ("functions → server modules")
- For each `*.functions.ts`, create `*.server.ts` exports `doX(db, actor, input)`; the `createServerFn` becomes `validator(zod) → requirePermission → doX(admin(), actor, data)`.
- Shared `admin()` that fails fast; shared `fetchAll`; shared `dbError()`.
- Order: `fnf` (fix SRV-01/02/03 with tests), `payroll` (publish atomicity SRV-25), `employee` salary revision (SRV-26), `reimbursements`, `access`, then the rest as touched.
- Tests use `tests/fixtures/real-db.ts` so authorization and triggers are real.

### 3.4 Single lock semantics
- Add `payroll_locked_for` to `transition_request` approve/force; make TS `override()` call `assertPayrollOpen` and balance checks, or retire it in favour of a `transition_request` mode as its header already plans (WP 4.4).
- One real-DB test per entry point: approve, force, override, cancel, regularize against a finalized run.

### 3.5 Migration ledger decision (needs owner approval)
Option A (recommended): remove `drizzle-kit`, `drizzle/schema.ts`, journal and snapshots; the SQL files plus the generated catch-up kits are the ledger; `apply-migrations` replay in CI is the proof. Option B: journal all 99 and generate kits from the journal. Either way remove production credentials from tooling config.

### 3.6 Recovery path
- Primary backup: `pg_dump`/PITR (Supabase project backups) rather than PostgREST JSON.
- If the JSON path stays: restore as a role that can `SET session_replication_role = replica`, or defer status columns (insert runs as draft → payslips/overrides → set status; assets open → closed).
- Drill quarterly against the current schema with a finalized run, an assigned asset and a settled F&F.

### 3.7 Client structure
- `AppShell` in the layout route; routes render content.
- `data.ts` split into `src/lib/queries/<domain>.ts` using the `queryKeys` factory; a lint rule bans literal keys.
- Money forms on react-hook-form + zod (already installed); rules moved from components to `lib`.
- Error boundary at the client: `toUserMessage()` mapping server codes to copy.

### 3.8 Explicit server-only boundary
- ESLint `no-restricted-imports` for `*.functions.ts → *.server.ts` (allow `authz.server`); runtime guard `if (!import.meta.env.SSR) throw` at the top of server modules.

### 3.9 Observability
- Request-scoped context (`AsyncLocalStorage`) with a request id in every log line and in the error page.
- Heartbeat on all nine jobs; alert on `cron_job_runs.status = 'failure'` (a view + Cliq card already exists for HR; add an operator channel).
- Uptime probe on `/api/public/health`.

## 4. Migration strategy and sequencing

| Step | Change | Risk | Mitigation | Approval needed |
|---|---|---|---|---|
| 1 | Fix lockfile, restore CI, fix two failing tests, regenerate catch-up kit | Low | Mechanical | No |
| 2 | Restore path fix + drill | Medium (touches DR tooling only) | Drill on a copy | Owner informed |
| 3 | Lock checks in `transition_request` and `override()`; F&F fixes with tests (first handler extraction) | Medium (changes approval behaviour) | Real-DB tests; announce to HR that late approvals against finalized months are refused | Owner: confirm refusal vs next-period adjustment UX |
| 4 | Grant-matrix migration + write-matrix test; move shift save to server | Medium (may break an undiscovered direct write) | Run browser suite and real-DB suite; staged rollout | No |
| 5 | Authority consolidation (storage policies, triggers, TS checks) | Medium-High (role behaviour changes for `admin`) | Role matrix review; tests per surface | **Yes**: intended capabilities of `admin` vs `hr_admin` |
| 6 | Migration ledger decision | Low technical, process change | Document | **Yes**: Option A vs B |
| 7 | Handler extraction module by module | Low per module | Extract-then-change discipline | No |
| 8 | Client restructuring (shell, data split, forms) | Medium (UI regressions) | e2e + a11y suites in CI first | No |
| 9 | Observability | Low | — | Operator channel choice |

## 5. Risks of not acting

- Finalized payroll figures can silently diverge from attendance (2.4) — compliance exposure at the next statutory filing.
- A production incident requiring restore will fail at the first finalized run (2.6).
- Each new feature adds untested handler code (2.3) and another place where authority is spelled out by role (2.1).
- A single `GRANT` or permissive policy re-opens browser writes on money tables (2.2).

## 6. Architecture decisions requiring approval

1. **Authority model**: confirm the intended capability split between `admin` and `hr_admin` (who publishes payroll, who assigns roles, who manages storage) before consolidating on `can()`.
2. **Late approvals against finalized months**: refuse (recommended, matches ADR-0013) or auto-route to a next-period adjustment.
3. **Migration ledger**: Option A (drop drizzle-kit) or Option B (journal everything).
4. **Backup primary**: Supabase PITR/`pg_dump` versus the PostgREST JSON path.
5. **Leave encashment policy**: which codes are encashable; treatment of negative balances.
6. **FY2026-27 tax parameters** and ESI contribution-period rule.
7. **Integer paise** (deferred until a schema revision is planned).
8. **Email channel** (ADR-0007/0008 prototype decision stands or is revisited).

## 7. What not to change

- Keep Supabase + TanStack Start; the stack fits the team and the problem.
- Keep SQL as the enforcement point; do not move state machines into TypeScript.
- Keep the catch-up kit generator and its guard test; it is the strongest operational control in the repo.
- Keep the real-Postgres test fixture design; extend it rather than replacing it.
