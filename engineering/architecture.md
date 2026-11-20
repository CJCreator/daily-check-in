# Architecture

> Maintained by AI-EOS (architecture-analyst). Describes the system **as built**, then recommendations.
> Recommendations that change architecture are proposals until approved and recorded in `decisions.md`.
>
> Task ARCHAN-001, 2026-10-30. Built from the code; `repo-analysis.md` was not used. Line numbers refer to the working
> tree on this date. Items marked **UNVERIFIED** were inferred from code but not confirmed by running anything.
> No application code, `.env`, database, or server was touched.

## Context

CheckInDaily is an internal HRMS for one Indian company (IST only): attendance, leave and approvals, payroll with
statutory deductions and TDS, onboarding and offboarding with F&F settlement, documents, letters, assets, and
reimbursements. Five roles exist in code: `employee`, `team_lead`, `manager`, `hr_admin`, `admin`
(`src/lib/roles.ts:1`).

- **Runtime:** TanStack Start (React 19, file routes, server functions) built by `@lovable.dev/vite-tanstack-config`,
  with Nitro and a Cloudflare default target (`vite.config.ts:1-15`, `package.json:63-64`).
- **Backend:** Supabase (Postgres with RLS, Auth, Storage). The browser talks to PostgREST directly, and server
  functions use either the caller's JWT or the service role.
- **External:** Zoho Cliq webhook and e-mail notifications (`.env.example:27-28`), plus scheduled HTTP cron routes
  (`src/routes/api/public/cron/*.ts`).
- **Schema source of truth:** hand-written SQL migrations `drizzle/migrations/0000-0098`. The orchestrator confirmed
  that all 99 migrations replayed cleanly on the local stack today. That makes FACT-2 in `requirements.md:59` stale:
  0050 and 0090-0095 now exist locally.

## Components and module boundaries

| Component | Responsibility | Owns data | Interfaces | Evidence |
|---|---|---|---|---|
| Root shell | HTML shell, theme bootstrap, QueryClient, root error boundary, `noindex` meta, Toaster, auth-event listener that invalidates the router and queries | none | `__root.tsx` | `src/routes/__root.tsx:82-125`, `:153-186` (auth listener `:157-169`) |
| Router and QueryClient | Router with `staleTime` 60 s, `retry` 1, intent preloading | client cache | `getRouter()` | `src/router.tsx:5-30` |
| Request pipeline | CSRF on server functions, global bearer-token attacher, SSR error page, security headers, report-only CSP | none | `startInstance`, `server.fetch` | `src/start.ts:28-35`, `src/server.ts:65-127` |
| Authenticated layout (route guard) | Client-only (`ssr:false`) `beforeLoad`: legacy redirects, `meQuery`, alumni allow-list, skip-level probe, `canReachPath`; deny means a silent redirect to `/home` | none | `/_authenticated` | `src/routes/_authenticated/route.tsx:17-57` |
| Navigation model | Four separate projections: `NAV_BY_ROLE` and `getNavForRole` (used by the guard), `getPrimaryNav` (header), `getManageHubs` (Manage launcher), and the palette's `getAllowedRoutesForRoles` | none | functions | `src/lib/nav.ts:163-176`, `:190-223`, `:229-350`, `:355-399`, `:435-549`; `src/lib/command-palette.ts:75-242` |
| Permission matrix (client) | Static role to permission to scope map. `holdsAtLeast` and `roleGrantsAtLeast` drive nav, guards and UI gating | none (mirror of DB) | `permissions.ts` | `src/lib/permissions.ts:4-5`, `:76-136`, `:189-212` |
| Permission matrix (DB) | `permissions` and `role_permissions` tables; `can(perm, employee)` and `has_org_permission(perm)` used by RLS and server functions | `permissions`, `role_permissions`, `user_roles` | SQL functions | `drizzle/migrations/0068_permissions_catalogue.sql:11-38`, `:153-186`; `0074_hr_policies_on_permissions.sql:4-35` |
| Server authz gate | `requirePermission`, `hasPermission`, `requireOrgPermission` call the DB functions as the caller. An error is never treated as allowed | none | `authz.server.ts` | `src/lib/authz.server.ts:1-78` |
| Supabase clients | Browser client (localStorage session, or the Lovable iframe broker), service-role admin client (server only), per-request user client built in `requireSupabaseAuth`, cron bearer auth | none | `supabase`, `supabaseAdmin`, middleware | `src/integrations/supabase/client.ts:37-80`; `client.server.ts:39-79`; `auth-middleware.ts:38-113`; `auth-attacher.ts:7-14`; `cron-auth.ts:1-34`; `previewAuthStorage.ts:5-18` |
| Server functions (domain services) | 165 `createServerFn` across 37 `src/lib/*.functions.ts` modules: approvals (14), employee (14), F&F (15), payroll (12), and others. Each uses `requireSupabaseAuth` plus the authz gate, and loads the admin client lazily for privileged writes | the domain tables they write | RPC over HTTP (GET/POST) | e.g. `src/lib/reimbursements.functions.ts:1-120`; counts from `grep createServerFn` |
| Domain SQL functions | State machines live in the DB: `transition_request` (0077, 0083, 0086), `finalize_payroll_run` and `publish_payroll_run` (0082, 0096), the second-person F&F guard (0084), the append-only audit trigger (0097) | the corresponding tables | RPC | `drizzle/migrations/0077_transition_request.sql:179`, `:362`; `0082_*`; `0084_*`; `0097_*:8-29` |
| Browser data layer | `queryOptions` that read PostgREST directly under RLS: `meQuery`, codes, teams, employees, requests, payslips, and others | client cache | TanStack Query | `src/lib/data.ts:92-126`, `:154-216`, `:386-420` |
| App shell (UI) | Header nav (desktop only at 1400 px and up), drawer, mobile bottom bar, command palette, notification bell, leave sheet host, idle-timeout dialog, page title and role badge, content error boundary | none | `<AppShell title wide actions>` | `src/components/AppShell.tsx:99-725` |
| Feature modules | Screen components and hooks per domain (`src/features/*`: approvals, payroll, offboarding, reports, access, documents, and others) | none | React components | directory listing `src/features/` |
| Design system | shadcn "new-york" on Tailwind 4 tokens (oklch), 4 px radius; `QueryState`, `EmptyState`, `LoadingState`, `DataTableFrame`, `StatusChip` | none | `src/components/ui/*` | `components.json:1-22`; `src/styles.css:41-158`; `src/components/QueryState.tsx:47-95`; `src/components/ui/data-table-frame.tsx:21-35`; `src/components/StatusChip.tsx:28-70` |
| Scheduled jobs | 9 POST cron routes (approval timeouts, accrual, rollover, alumni expiry, document expiry, offboarding advance, probation review, retention, work sessions) through `cronRoute` (secret check, heartbeat, HR alert on failure) | `cron_job_runs`, `cron_secrets` | `POST /api/public/cron/*` with a bearer secret | `src/routes/api/public/cron/approval-timeouts.ts:6-25`; `src/lib/cron-job.server.ts:1-131` |
| Health probe | `GET /api/public/health`, polled by `HealthGate` with a non-blocking banner | none | JSON `{ok, server, database, checkedAt}` | `src/routes/api/public/health.ts:8-44`; `src/components/HealthGate.tsx:17-77` |
| Seed tool | `scripts/seed-company.ts`: 26 personas and 4 teams with fixed UUIDs; modes `postgres_direct`, `supabase_client`, `mock_in_memory`, `sql_export`; `--verify`, `--rollback` | demo rows (`kirotech.in`) | CLI | `scripts/seed-company.ts:40-60`, `:2351-2930`, `:2940`, `:3312-3420` |
| Test harness | Playwright (one Desktop Chrome project plus quarantine), mock-JWT fixtures, global warm-up; `bun test` unit, integration and perf; `real-db.ts` for transactional Postgres tests | none | `playwright.config.ts` | `playwright.config.ts:7-59`; `tests/fixtures/*` |

## Service relationships

```mermaid
flowchart LR
  subgraph Browser
    UI[Route components + features] --> Shell[AppShell / nav / palette]
    UI --> DL[data.ts queryOptions]
    Guard[_authenticated beforeLoad] --> Nav[nav.ts + permissions.ts static matrix]
    Shell --> Nav
    UI --> SFC[serverFn client stubs]
    SFC -- attachSupabaseAuth bearer --> SF
  end
  DL -- anon key + user JWT --> PGREST[(Supabase PostgREST + RLS)]
  Guard --> DL
  subgraph Server[TanStack Start / Nitro]
    SF[*.functions.ts serverFns] --> MW[requireSupabaseAuth]
    SF --> AZ[authz.server.ts]
    AZ -- rpc can / has_org_permission --> PGREST
    SF -- user client --> PGREST
    SF -- supabaseAdmin service role --> PGREST
    SF --> AUD[recordAuditLog -> audit_logs]
    CRON[/api/public/cron/*/] --> CJ[cron-job.server.ts] -- service role --> PGREST
    HEALTH[/api/public/health/] --> PGREST
  end
  PGREST --> DB[(Postgres: RLS, can(), transition_request, payroll/F&F guards, audit append-only)]
  SEED[scripts/seed-company.ts] -- DATABASE_URL SQL --> DB
  SEED -- service role + auth.admin --> PGREST
  E2E[Playwright] --> Browser
```

No import cycles were assessed (**UNVERIFIED**). Layer rule as stated in code: `.server.ts` modules may import
`supabaseAdmin` at top level, while route files and `*.functions.ts` must import it lazily inside handlers
(`src/integrations/supabase/client.server.ts:69-70`). `reimbursements.functions.ts:40-46` follows that rule.

## API contracts

| Contract | Producer | Consumers | Format / schema | Versioning | Evidence |
|---|---|---|---|---|---|
| Server functions (165) | `src/lib/*.functions.ts` | route and feature components through TanStack Query | TanStack Start RPC, JSON-serialised return types declared in TS. Errors are a thrown `Error(message)` whose message reaches the client as-is. CSRF-filtered | none (same-deploy client and server) | `src/start.ts:28-35`; `src/lib/reimbursements.functions.ts:77-120` |
| Auth on server functions | `attachSupabaseAuth` (client) and `requireSupabaseAuth` (server) | every authed server function (38 modules use it) | `Authorization: Bearer <access_token>`, verified with `auth.getClaims`. Context is `{supabase (user-scoped), userId, claims}` | none | `src/integrations/supabase/auth-attacher.ts:7-14`; `auth-middleware.ts:54-106` |
| PostgREST tables and RPCs | Supabase | browser `data.ts`, server functions | `Database` type in `types.ts` (hand-maintained, see Data model) | migrations 0000-0098 | `src/lib/data.ts:92-216` |
| Permission RPCs | DB `can(text, uuid)`, `has_org_permission(text)` | `authz.server.ts`, RLS | boolean | migration-numbered | `0068_permissions_catalogue.sql:153-186`; `src/lib/authz.server.ts:28-78` |
| Request state machine | DB `transition_request` | `chain-flow.server.ts`, `leave-approval.server.ts` | RPC returning a transition result (0077). Called through an untyped client because it is missing from `types.ts` | migration-numbered (0077, 0083, 0086 redefine it) | `src/lib/chain-flow.server.ts:19`, `:57` |
| Cron routes | `src/routes/api/public/cron/*` | external scheduler or pg_cron | `POST`, `Authorization: Bearer <LOVABLE_CRON_SECRET>` or a `cron_secrets` row. Response JSON `{advanced …}` | none | `src/integrations/supabase/cron-auth.ts:1-34`; `src/lib/cron-job.server.ts:36-60`; `approval-timeouts.ts:9-23` |
| Health | `/api/public/health` | `HealthGate`, ops | `GET` returns 200 or 503 with `{ok, server, database, checkedAt}` | none | `src/routes/api/public/health.ts:8-44` |

## Data model

- **Identity and roles:** `auth.users` (Supabase), plus `employees.user_id uuid UNIQUE` with **no FK to `auth.users`**
  (`drizzle/migrations/0000_attendance_phase1.sql:18`), plus `user_roles(user_id, role)` with `UNIQUE (user_id, role)`
  (`:37-39`). Role enum `app_role` (`src/integrations/supabase/types.ts:3096-3098`). `has_role` applies the
  active/not-archived gate (`0068_permissions_catalogue.sql:149-152`). The signup trigger `handle_new_user` makes the
  **first** auth user on an empty `user_roles` an `hr_admin` (`0022_allow_signup_for_existing_employee_records.sql:34-36`),
  and links pending employee rows by e-mail.
- **Permissions:** `permissions` and `role_permissions(role_key, permission_key, scope)` seeded in 0068 and mirrored by
  `src/lib/permissions.ts:76-136`. A unit test keeps the two in sync (`permissions.ts:4-5`). No write path to
  `role_permissions` exists in `src`: the Access screen reads it (`src/features/access/useAccess.ts:31-33`).
- **Organisation:** `teams`, `manager_teams`, `locations` (0095), `company_profile`, `app_config`.
- **Attendance and time:** `attendance_entries`, `attendance_codes`, `work_sessions` (one per day, 0079), `work_breaks`,
  `work_session_corrections`, `work_shift_settings`, `company_holidays`.
- **Requests:** `leave_requests` (status, `current_stage`, `stage_entered_at`; cancellation 0083; `request_kind` 0086),
  `leave_request_events`, `approval_chains`, `approval_chain_stages`, `leave_balances`, `leave_rules`, `comp_off_credits`,
  `leave_accrual_log`.
- **Payroll:** `salary_rules`, `payroll_runs` (prepared and confirmed by user, 0082), `payslips`, `payroll_run_overrides`,
  `employee_tax_declarations`, `payroll_ytd_accumulators` (0050), `employee_salary_history`.
- **Lifecycle:** `fnf_settlements` (second person, 0084), `fnf_clearances`, `clearance_checkpoints_catalog`,
  `fnf_settings`; `employees.alumni_access_until` (0081); `assets` and `asset_assignments` (0091, clearance guard).
- **Records:** `employee_documents`, `document_types` (0090), `issued_letters`, `letter_templates` (0093), onboarding
  tasks (0094), `reimbursement_*` (0096), `retention_*` (0092), `notifications`, `audit_logs` (append-only, no FKs,
  `0029_*:16-30`, `0097_*:8-29`).
- **Migration strategy:** sequential raw SQL with no down-migrations. `drizzle/schema.ts` exists, but its currency is
  **UNVERIFIED**.

### `types.ts` drift against migrations (hand-edited, not regenerated)

The file is labelled "automatically generated" by Lovable (`client.ts:1`), but it is maintained by hand. All tables
from 0050 and 0090-0096 are present. Drift found:

| Missing from `types.ts` | Created in | Used by |
|---|---|---|
| RPC `transition_request` | `0077_transition_request.sql`, redefined in 0083 and 0086 | `src/lib/chain-flow.server.ts:57` |
| RPC `lock_leave_balance` | `0077_transition_request.sql:179` | server code (grep of `.rpc(` names) |
| RPC `request_regularization` | `0086_regularization.sql` | regularization server function |
| RPCs `transition_cancellation`, `can_act_on_chain`, `payroll_locked_for`, `skip_level_report_ids` | 0083, 0087, 0069 | not called from `src` by name (**UNVERIFIED**) |
| Columns `leave_requests.cancellation_requested_at`, `cancellation_requested_by` | `0083_leave_cancellation.sql` | `src/features/approvals/hooks/useApprovalsData.ts:274`; `components/CancellationSection.tsx:77-80` |
| Column `leave_requests.request_kind` | `0086_regularization.sql` | `src/features/approvals/hooks/useApprovalsData.ts:303`; `components/WaitingSection.tsx:263` |

Columns added in 0080-0082, 0084, 0091, 0094, 0095 and 0096 are present. Because the call sites compile anyway, typing
is bypassed through `any` (221 `as any` outside `components/ui`), so `bun run typecheck` cannot catch this drift.

## Cross-cutting concerns

| Concern | Current approach | Evidence | Gap |
|---|---|---|---|
| Authentication | Email and password via `supabase.auth.signInWithPassword`, with the session in `localStorage` (or the Lovable iframe broker). Authenticated routes are client-only (`ssr:false`). Server functions verify the bearer token with `getClaims` | `src/routes/auth.tsx:86-91`; `client.ts:56-65`; `previewAuthStorage.ts:18`; `route.tsx:17`; `auth-middleware.ts:60-97` | Sign-up UI remains, gated by the `signup_open` RPC (`auth.tsx:49`, `:98-108`), while D7 says no sign-up. First-user bootstrap grants `hr_admin` (`0022:34-36`). Idle timeout is client-only, and an admin-only user gets none (`AppShell.tsx:136-144`). Sign-in errors appear only as toasts (`auth.tsx:117`) |
| Authorization | Three layers. (1) Route guard plus nav from the **static** TS matrix (`nav.ts:435-549`, deny-by-default `:548`). (2) Server functions ask the **DB** `can` and `has_org_permission`. (3) RLS. The DB is the security boundary | `src/lib/authz.server.ts:1-5`; `0068:153-182`; `0074:4-35` | (a) Four nav projections disagree (findings A-1 to A-5). (b) Admin capabilities in the matrix are not reachable (C-10 confirmed). (c) Some RLS still tests roles directly, e.g. `has_role(...,'manager')` in `0074_hr_policies_on_permissions.sql:50-54`, so it is not purely permission-based. (d) The guard denies by silent redirect with no message (`route.tsx:43`, `:52`), and in-page denials use five different wordings and styles |
| Validation | Ad-hoc helpers per server function (e.g. `text()` and `claimInputError`); zod is present but not used on server-function inputs (**UNVERIFIED**, sample only) | `src/lib/reimbursements.functions.ts:69-75` | No uniform input-validator pattern on `createServerFn`. Validation is spread across many helpers |
| Error handling | Server functions throw `new Error(message)`, and 187 sites rethrow the raw DB message (`throw new Error(error.message)`). The client shows `toast.error(err.message)` in 83 of 116 `toast.error` calls. Errors in queries go through `QueryState` (55 of 64 `useQuery` files). There are root and content error boundaries | `src/components/QueryState.tsx:63-89`; `__root.tsx:43-80`, `:174-182`; `AppShell.tsx:573-580` | Raw Postgres or RLS text reaches users. `meQuery` ignores the errors of its employee and role reads (`data.ts:99-106`), so a failed read looks like "no roles". `audit-log.tsx:28` renders nothing while pending |
| Logging / audit | App-level `recordAuditLog` inserts into `audit_logs` after the business write, with a `critical` mode that fails the request. Two SQL functions write audit rows inside the transaction (0092, 0096). The table is append-only for every role (0097) | `src/lib/security.ts:88-114`; `src/lib/audit-events.server.ts:14-29`; `src/lib/payroll.functions.ts:1365-1398`; `0097_*:8-29` | App-level audit is not atomic with the change: finalize commits at `payroll.functions.ts:1365-1368` before the audit at `:1398`. Audit rows accumulate across test runs and cannot be rolled back |
| Configuration | `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (browser, baked in by Vite); `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (server); `LOVABLE_DB_MIGRATION_URL` and `DATABASE_URL` (seed and migrations); `LOVABLE_CRON_SECRET`; `APP_URL` | `client.ts:40-44`; `client.server.ts:40-41`; `auth-middleware.ts:41-42`; `scripts/seed-company.ts:2479-2480`, `:2529-2530`; `.env.example:1-28` | Four URL variables feed three consumers with no consistency check. Bun loads `.env` automatically, and `.env` points at the hosted project. See R-01 |
| Time zone | `getTodayInIst()` uses the clock of the process that runs it (browser or Node). DB timeouts use `now()` | `src/lib/timezone.ts:9-17`; `src/lib/worktime.functions.ts:97-98`; `0077_transition_request.sql:362` | Moving the browser clock does not move server or DB "today" (see Testability) |
| Security headers | X-Frame-Options, HSTS, nosniff, Referrer-Policy enforced; CSP report-only, and its `connect-src` names the server's `SUPABASE_URL` origin | `src/server.ts:65-100` | CSP not enforced (`unsafe-inline` theme script, `__root.tsx:132-143`) |

### Permission flow (DB to guard and nav)

1. `meQuery` reads `user_roles` rows for the signed-in user from the browser (`src/lib/data.ts:105`). It does **not**
   read `role_permissions`.
2. The guard and nav map those role names through the static `ROLE_PERMISSIONS` (`permissions.ts:76-136`) using
   `holdsAtLeast` and `roleGrantsAtLeast`.
3. Server functions re-check in the DB with `can()` and `has_org_permission()`, which join `user_roles` to
   `role_permissions` and apply `has_role`'s active/archived gate (`0068:153-182`).
4. RLS policies use the same functions.

As a result, a deactivated user's browser still renders nav for their roles, but every data call is denied. If
`role_permissions` changes in the DB without a code change, the UI and the DB disagree until the unit test catches it.

### Navigation inconsistencies (code-confirmed)

| ID | Finding | Evidence |
|---|---|---|
| A-1 | Alumni nav lists **My Documents**, but the guard's alumni allow-list omits `/my-documents`, so clicking it redirects to `/home` | `src/lib/nav.ts:198`, `:363`; `src/routes/_authenticated/route.tsx:36-44` |
| A-2 | Admin-only role: `NAV_BY_ROLE.admin` lacks `/settings/organization`, `/system-health` and `/data-retention`, although the matrix grants `settings.manage` and `system.health`. The guard therefore denies them (C-10 confirmed). `getManageHubs` returns `[]` for admin, so admin links appear only in the palette | `nav.ts:175`, `:230`, `:244`; `permissions.ts:129-135`; `command-palette.ts:218-240` |
| A-3 | The palette offers team leads `/employees` ("Employee Directory"), but `NAV_BY_ROLE.team_lead` has no `/employees`, so the guard redirects to `/home` | `src/lib/command-palette.ts:106-112`; `nav.ts:165` |
| A-4 | The header (`getPrimaryNav`) omits Tax Declaration, Reimbursements, Holidays and Profile for every role. The palette shows Holidays only to HR, and never shows `/profile`, `/settings/organization`, `/employees/offboarding` or `/employees/bulk-salaries` | `nav.ts:203-222`; `command-palette.ts:89-104`, `:161` |
| A-5 | The palette ignores alumni state and lists routes the guard denies | `src/components/CommandPalette.tsx:109` |
| A-6 | Desktop nav appears only at 1400 px and wider. 1024-1399 px uses the drawer, which contradicts REQ-020 AC-2 (desktop nav at 1024 px and wider) | `src/components/AppShell.tsx:368`, `:490` |
| A-7 | No idle timeout for an admin-only user (F-AUTH-05 gap): `isHr` needs `people.edit`, and admin does not approve | `AppShell.tsx:136-144` |

## UI architecture

- **Design system:** shadcn new-york (`components.json:3`) on Tailwind 4 `@theme inline` tokens. Radius is 2-8 px
  (`src/styles.css:46-49`). Only neutral, primary and destructive tokens exist, with **no success, warning or info
  tokens** (`styles.css:51-80`). As a result `StatusChip` hard-codes amber, sky and emerald (`StatusChip.tsx:28-37`),
  and 338 raw palette classes (`text-|bg-|border-<hue>-<n>`) appear in 37 non-ui files.
- **Page frame:** every screen wraps `<AppShell title wide>`. Without `wide`, content is capped at `max-w-3xl`
  (768 px) (`AppShell.tsx:551-554`). Only home, employees, report, payroll-runs and the bulk pages pass `wide`.
  Table-heavy screens such as chains, codes, holidays, locations, requests, my-payslips, onboard, access, audit-log,
  documents and salary-rules render in 768 px on desktop.
- **Page states:** `QueryState` (loading, then error with retry, then optional empty) is the standard
  (`QueryState.tsx:47-95`) and is used in 55 files. Gate-only pages render `null` while pending
  (`audit-log.tsx:28`).
- **Tables:** three wrapping patterns. (1) `DataTableFrame`: focusable `role=region` with x-scroll
  (`data-table-frame.tsx:21-35`), 12 files. (2) Ad-hoc `overflow-x-auto` divs that are not focusable, 12 files, e.g.
  `src/features/access/PermissionMatrix.tsx:27` and `src/features/payroll/components/PayslipTable.tsx:112`; axe flags
  these as `scrollable-region-focusable`. (3) **Clipping:** `src/features/employees/TeamsSection.tsx:35`
  (`overflow-hidden` around the table). `ui/table.tsx:9` (overflow-auto) is used by only 6 files.
- **Toasts:** sonner with `shadow-lg` (`src/components/ui/sonner.tsx:12`, which exceeds CONTEXT's `shadow-sm` limit
  for overlays) and no `theme` prop.

### Concrete UI inconsistencies

| ID | Inconsistency | Evidence |
|---|---|---|
| U-1 | Legacy product name "Attendance Tracker" or "Attendance & Payroll" in document titles and UI (REQ-023 AC-1) | `src/routes/_authenticated/approvals.tsx:26`; `home.tsx:16`, `:22`; `policies.tsx:20`; `settings_.organization.tsx:33`; `system-health.tsx:36`; `src/features/settings/CompanyLogoSection.tsx:150` |
| U-2 | System Health renders `<AppShell>` with no `title`, then nests its own `max-w-[1600px] p-4 md:p-6` container and `<h1>` inside the 768 px main | `src/routes/_authenticated/system-health.tsx:125-140` |
| U-3 | In-page denial copy and styling differ per screen ("Only HR / Admin can…", "You need the audit permission…", "You do not have access…", "You need HR / Admin privileges…"; `text-xs` centred against `text-sm` left-aligned) | `audit-log.tsx:31-32`; `hr-reports.tsx:24-30`; `policies.tsx:46-53`; `system-health.tsx:126-127`; `chains.tsx:174`; `codes.tsx:151`; `payroll-runs.tsx:172` |
| U-4 | Title casing and naming drift between nav, page `<h1>` and `<title>`: "Audit log" / "Audit Log"; "Go-live readiness" / "Go-live Readiness"; "Onboard Employee" / "Onboard users"; "Organization & Payslips" / "Organization Settings"; "Report" / "Organization Report" / "Attendance Report"; sentence case on some pages, Title Case on others | `nav.ts:124-159`, `:300`; `onboard.tsx:192`; `audit-log.tsx:27`; `go-live.tsx:27`; `report.tsx:218-220`; `balances-import.tsx:87` |
| U-5 | The role badge renders with literal square brackets `[HR]` and uppercase tracking | `AppShell.tsx:563-566` |
| U-6 | Two toggles for one drawer with different labels ("Toggle navigation menu" and "Toggle navigation drawer"); only one has `aria-controls`. The drawer is `role=dialog aria-modal` but inline, with no focus trap | `AppShell.tsx:325-332`, `:486-490`, `:631-642` |
| U-7 | Table clipping on narrow screens; non-focusable scroll regions (see Tables) | `TeamsSection.tsx:35`; `PermissionMatrix.tsx:27`; `PayslipTable.tsx:112`; `ReportGrid.tsx:189` |
| U-8 | Narrow content width (768 px) for wide data tables on desktop | `AppShell.tsx:551-554` together with the per-route `wide` survey above |
| U-9 | Toast elevation above the design-system limit; toasts do not follow the theme | `src/components/ui/sonner.tsx:7-20` |
| U-10 | Raw user-facing DB errors in toasts | 83 `toast.error(...err.message)` sites; e.g. `src/features/payroll/hooks/usePayrollExports.ts:90` |
| U-11 | Very few test hooks: 10 `data-testid` in 5 files, so seeded E2E must use role and label locators | `grep data-testid src` |

**Not assessed in code (left for the signed-in sweep, REQ-018):** actual rendering at 390, 820 and 1440 px, dark-mode
fills, focus visibility, and contrast at runtime.

## Dead code and removed modules

- **Unreferenced** (no import by file name anywhere in `src` or `tests`): 25 shadcn primitives (accordion, aspect-ratio,
  avatar, breadcrumb, calendar, card, carousel, chart, collapsible, context-menu, drawer, empty, form, hover-card,
  input-otp, menubar, navigation-menu, pagination, popover, radio-group, resizable, scroll-area, sidebar, slider,
  toggle-group) and `src/lib/site.ts`. `recharts`, `embla-carousel-react`, `vaul`, `input-otp` and
  `react-resizable-panels` are therefore likely unused dependencies (**UNVERIFIED**: dynamic imports not traced).
- `src/components/HrWorkHoursDashboard.tsx` is a one-line re-export shim of `src/features/work-hours/HrWorkHoursDashboard.tsx`.
- **Payout remnants after D10 / 0078:** "Export Bank Payout" xlsx (`src/features/payroll/components/RunToolbar.tsx:147`;
  `src/features/payroll/helpers.ts:153-184`) and "Net Disbursement Payout" copy (`src/features/offboarding/ImpactDialog.tsx:121`).
  These may be a legitimate bank-transfer file rather than the deleted payouts module, so the owner should confirm.
  No GL code was found.
- **AI remnants:** none found in `src` (no AI SDKs, no Sparkles icon, no risk score). `payroll-reports.ts:209-260`
  "anomalies" is deterministic variance flagging. `StatusChip.tsx:64` keeps an `auto_approved` label, which ties to C-3.

## Testability for seeded E2E (focus area 2)

**Sessions.** The browser client stores the session in `localStorage` (`client.ts:56-65`). Off Lovable hosts the
broker returns plain `localStorage` (`previewAuthStorage.ts:18`). A Playwright setup project that signs in through the
`/auth` form once per persona and saves `storageState` therefore produces real sessions (REQ-002). The storage key is
derived by supabase-js from the URL host (for a local stack, likely `sb-127-auth-token`; **UNVERIFIED**). The mock
fixtures hard-code the hosted ref `hphsehdynimpbrsciekl` (`tests/fixtures/playwright-fixtures.ts:14-18`) and intercept
only `*supabase.co*` (`:50-51`). Against the local stack they would therefore send fake JWTs to real endpoints. The mock
specs and seeded specs must be separate projects, and the global warm-up (`tests/fixtures/global-warmup.ts:13`, `:49`)
uses mock auth, so it cannot serve the seeded project.

**Backend selection: where each target comes from.**

| Consumer | Variable(s) | Evidence |
|---|---|---|
| Browser bundle | `VITE_SUPABASE_URL`, falling back to `SUPABASE_URL` | `src/integrations/supabase/client.ts:40-44` |
| Server functions (user client) | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | `auth-middleware.ts:41-42` |
| Server admin client and cron | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `client.server.ts:40-41` |
| Seed | `LOVABLE_DB_MIGRATION_URL`, then `DATABASE_URL` (SQL); otherwise `SUPABASE_URL`, then `VITE_SUPABASE_URL`, plus the service role | `scripts/seed-company.ts:2479-2480`, `:2529-2530` |
| Playwright web server | reuses whatever already runs on port 8080 (`reuseExistingServer: !CI`) | `playwright.config.ts:53-58` |

A fail-closed pin needs both a static check and a runtime check. The static check inspects the four URL variables in
the effective environment, with Bun's `.env` auto-load in mind. The runtime check works because the running server
reveals its `SUPABASE_URL` origin in the `Content-Security-Policy-Report-Only` `connect-src` header
(`src/server.ts:94-100`), and browser requests can be observed and aborted. Aborting any request to `*.supabase.co`
at the context level gives defence in depth.

**Seed design (as built).**

- Fixed UUIDs for every seeded entity (`scripts/seed-company.ts:40-60`). Request dates are relative to the IST seed day
  (`:1380-1401`). Lifecycle, settlement and payroll dates are fixed 2026 dates, so they age.
- **Mode depends on the environment.** With `DATABASE_URL` or `LOVABLE_DB_MIGRATION_URL` set, the seed runs the
  generated SQL (`:2479-2525`). That SQL **creates no `auth.users` rows**: `generateSqlScript` (`:2022-2336`) has no
  auth insert. Because `employees.user_id` and `user_roles.user_id` have no FK (`0000:18`, `:37`), it succeeds, but the
  personas cannot sign in unless auth users already exist (runtime **UNVERIFIED**). DEC-1 seeds through `DATABASE_URL`.
- **`supabase_client` mode** creates auth users (`:2639`) and upserts the seeded requests, which resets their state.
  On a freshly migrated DB it fails: the first `createUser` fires `handle_new_user`, which inserts
  `(Kavita, hr_admin)` (`0022:34-36`), and the `user_roles` upsert has no `onConflict: "user_id,role"`
  (`:2726-2732`), so it violates `UNIQUE(user_id, role)` (orchestrator-verified). **The seed is not idempotent against
  a clean stack.**
- **Reset semantics differ by mode.** The SQL mode uses `ON CONFLICT (id) DO NOTHING` for `leave_requests` and events
  (`:2248-2260`), so a re-seed does not restore a request that a test approved.
- **Rollback** runs only in `supabase_client` mode (`:3348-3352`). It ignores every delete error (`:3360-3400`) and
  deletes only seeded IDs and seeded employees' rows. Test-created runs, sessions, notifications, claims, documents and
  onboarded employees survive. `audit_logs` cannot be deleted at all (0097). A full stack reset plus seed is the only
  reliable baseline.

**Time control.** The browser clock (Playwright `page.clock`) moves only client-side `getTodayInIst()`. The check-in
date is computed **on the server** (`src/lib/worktime.functions.ts:97-98`, with injectable default parameters), and
approval timeouts use DB `now()` against `stage_entered_at` (`0077_transition_request.sql:362`). REQ-006 AC-1
(23:45 and 00:15 IST) therefore cannot be driven end to end by the browser clock. Timeout tests need
`stage_entered_at` backdated through a service-role fixture, followed by a call to the cron route with the secret
(`cron-auth.ts:5`) or a `cron_secrets` row (`cron-job.server.ts:36-60`). The privileged idle timeout is purely
client-side (`AppShell.tsx:235-311`), so `page.clock` works there.

**Isolation.** `fullyParallel: true` (`playwright.config.ts:19`) runs against one shared dataset with fixed IDs. Six
seeded requests, one published run and four lifecycle personas are each a single shared record.

## Scalability and performance

- Every navigation runs the guard. `meQuery` and the skip-level probe are cached (`staleTime` 60 s,
  `route.tsx:28`, `:47`; `router.tsx:9`). `ensureQueryData` returns cached data even when stale (TanStack semantics),
  so role changes take effect only after an auth event or a reload (`__root.tsx:157-169`).
- `employeesQuery` reads every employee row visible under RLS without paging (`src/lib/data.ts:180-190`). That is fine
  at 26 people; at scale it is unbounded (**UNVERIFIED** for other list queries; `fetch-all.server.ts` exists).
- The dev server compiles each route on first visit, taking 19 s for `/requests` (`playwright.config.ts:10-13`). Seeded
  runs need their own warm-up, or a `vite build && preview` target.

## Architectural risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R-01 | A seeded or mutating run reaches the hosted project, because `.env` holds hosted values, Bun auto-loads `.env`, the browser, server and seed each read different variables, and Playwright reuses any server on port 8080 | medium | critical | Fail-closed pre-flight on all four URL variables, plus a runtime probe (CSP `connect-src` header and observed request hosts), plus a context-level abort for `*.supabase.co` (REC-01) |
| R-02 | The seed cannot produce a usable baseline on a clean stack: the SQL mode creates no auth users, and the client mode fails on the `user_roles` conflict | high (observed) | high | Fix the seed (REC-03); verify with sign-in in the pre-flight |
| R-03 | Mutated state leaks between runs (requests approved, runs published, audit rows): rollback is partial and silent, and SQL re-seed does not restore requests | high | high | Full stack reset plus seed before each full run (REC-04) |
| R-04 | Flaky parallel tests on shared seeded records | high | medium | Serial groups per shared record, a read-only parallel project, and run-tagged entities created by tests (REC-05) |
| R-05 | Tests that assume the browser clock controls "today" or timeouts give false results | medium | medium | Server and DB time control via fixtures and cron invocation; unit-test the day-boundary logic (REC-06) |
| R-06 | Permission tests assert the wrong expectation, because the four nav projections disagree with each other and with the matrix (A-1 to A-5) | high | medium | Generate the expected-access table from `permissions.ts` and assert header, hubs, palette and guard against it (REC-07) |
| R-07 | Seed-day-relative and fixed 2026 dates age: lifecycle and alumni-window flows change outcome over time | high | medium | Seed-day check in the pre-flight; seed lifecycle dates relative to the seed day (REC-08, P2) |
| R-08 | `types.ts` drift hides schema and contract breaks, and typecheck stays green | medium | medium | Regenerate types from the local stack after 0098 (REC-09) |
| R-09 | Raw DB errors and inconsistent denial and empty patterns produce many low-level UI issues that are hard to fix one by one | high | low-medium | Shared denial component, error-message mapping, `wide` defaults (REC-10 to REC-12) |
| R-10 | A first-user bootstrap on an empty `user_roles` grants `hr_admin` to whoever signs up first while sign-up is open | low (internal) | high | Remove the bootstrap path or the sign-up UI (REC-13, P2) |
| R-11 | App-level audit is not atomic with the change it records | low | medium | Move critical audit into the same SQL transaction as the change (REC-14, P2) |

## Recommendations

| ID | Recommendation | Rationale | Requires approval (P2) | Status |
|---|---|---|---|---|
| REC-01 | Add a `tests/seeded/preflight.ts` global setup that (a) fails unless `VITE_SUPABASE_URL`, `SUPABASE_URL`, `DATABASE_URL` and `LOVABLE_DB_MIGRATION_URL` (when set) all resolve to `127.0.0.1` or `localhost`; (b) fetches `/auth` and checks that the CSP `connect-src` origin is local; (c) installs `context.route('**/*.supabase.co/**', r => r.abort())`; (d) logs hosts only. Run the dev server from a shell that exports the local values; never edit `.env` | R-01, REQ-003 | no (test code only) | proposed |
| REC-02 | Create a separate Playwright project `seeded` (its own `testDir`, no mock fixtures, its own warm-up). Add a `setup` project that signs in each persona through `/auth` and saves `storageState` per persona. Keep `e2e-chromium` (mock) apart | REQ-002, Q-06; `playwright.config.ts:40-51` | no | proposed |
| REC-03 | Fix the seed: add `onConflict: "user_id,role"` (with `ignoreDuplicates`) to the `user_roles` upsert (`seed-company.ts:2726-2732`); either provision auth users in the SQL mode or make `bun run seed` choose `supabase_client` against the local stack; make rollback check errors | R-02, REQ-004/005 | **P2**: changes the seed and data provisioning. Decision: which seed mode is canonical for local runs. Trade-off: the SQL mode is transactional but cannot create auth users; the client mode creates logins but is not transactional | proposed |
| REC-04 | Reset baseline = full local stack reset (migrations 0000-0098) + seed (+ supplementary personas from Q-01 as a separate fixture seed), then `seed:verify` and a sign-in probe. Keep rollback only for quick partial runs | R-03, Q-12; `0097` blocks audit cleanup | **P2**: infrastructure workflow. Trade-off: about a minute per full run, against deterministic results | proposed |
| REC-05 | Isolation: tag mutating specs with the seeded record they own and put those that share a record in `test.describe.configure({ mode: 'serial' })` or one worker; read-only specs stay parallel; entities that tests create carry a run tag in name or e-mail (`kirotech.in` domain, so rollback-compatible) | R-04, REQ-007 | no | proposed |
| REC-06 | Time: use `page.clock` only for client timers (idle timeout). For approval timeouts, backdate `stage_entered_at` through a service-role fixture against the local stack, then POST the cron route with a local secret. Cover the IST day boundary in unit tests through the injectable `today` and `checkInAt` parameters (`worktime.functions.ts:97-98`). Abort the run if today's IST date differs from the seed day | R-05, REQ-006 | no | proposed |
| REC-07 | Derive the expected-access table from `ROLE_PERMISSIONS` and assert, per persona, that the guard (`canReachPath`), header, hubs and palette agree; fix A-1 to A-7 in one nav refactor where all four projections come from one route registry with a required permission per route | R-06, REQ-017 AC-6 | **P2** for the refactor (module boundary of nav and guard). Trade-off: one source of truth, against touching every nav surface | proposed |
| REC-08 | Seed lifecycle, settlement and alumni dates relative to the seed day, and align the alumni window to 90 days (C-1) | R-07, REQ-006, REQ-016 | **P2**: seed data model | proposed |
| REC-09 | Regenerate `src/integrations/supabase/types.ts` from the local stack after 0098, then remove the `as any` casts around `leave_requests` and the `transition_request` callers | R-08 | **P2**: schema contract file | proposed |
| REC-10 | Add a shared `<AccessDenied>` component, and have the guard pass a reason (search param or toast) when it redirects | U-3, REQ-017 AC-5 | no (UI) | proposed |
| REC-11 | Map server errors to user messages at the server-function boundary (keep raw text in logs only) | U-10, error handling gap | no | proposed |
| REC-12 | UI foundations: success, warning and info tokens in `styles.css` used by `StatusChip`; make `DataTableFrame` the only table wrapper (replace the 12 ad-hoc `overflow-x-auto` divs and `TeamsSection.tsx:35`); default table screens to `wide`; fix U-1, U-2, U-4, U-5, U-6, U-9 | U-1 to U-9, REQ-020 to REQ-023 | no (presentation only) | proposed |
| REC-13 | Remove the sign-up path from `/auth` and the first-user `hr_admin` bootstrap in `handle_new_user` | R-10, D7 | **P2**: auth | proposed |
| REC-14 | Write critical audit rows inside the same SQL transaction as the business change | R-11 | **P2**: data and audit architecture | proposed |
| REC-15 | Delete the unreferenced ui primitives, `src/lib/site.ts` and the re-export shim after confirming nothing imports them dynamically; get the owner's decision on "Export Bank Payout" under D10 | dead code | no (owner input for bank payout) | proposed |
| REC-16 | Decide the desktop-nav breakpoint: the code uses 1400 px (F71), REQ-020 expects 1024 px | A-6 | owner decision (UX), not P2 | proposed |
