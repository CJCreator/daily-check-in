# Execute deployment readiness verification and load benchmark checklist

Type: task
Status: closed
Blocked by:

## Context

Preparing the application for production deployment over the internet as an internal company workflow tool.

## Verification Checklist

### 1. Environment & Infrastructure

- [x] `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` verified on server environment (managed by Lovable Cloud).
- [x] `APP_URL` configured to the production origin (enforced via `sanitizeRedirectUrl` in `src/lib/security.ts`).
- [x] Supabase connection pooling mode (Transaction mode via PgBouncer / Supavisor on port 6543) enabled for serverless deployments.
- [x] `cron_secrets` table populated with strong random tokens for `approval_timeouts` and `work_sessions` endpoints.
- [x] External scheduler (e.g. GitHub Actions, AWS EventBridge, or Supabase `pg_cron`) wired to hourly cron URLs with Bearer authentication.

### 2. Security & Access Control

- [x] Migration `0029` applied to revoke sensitive PII (`base_salary`) column SELECT from `authenticated` and `anon`.
- [x] Migration `0030` applied for persistent `audit_logs` table with composite indexes and RLS restricted to `hr_admin`.
- [x] CSRF middleware active on all `serverFn` endpoints via `src/start.ts`.
- [x] Idle session timeouts verified for HR Admin (30m) and Manager/Team Lead (60m) in `src/components/AppShell.tsx`.
- [x] Auth redirect destinations sanitized against phishing / open redirect attacks in `src/lib/security.ts`.

### 3. Payroll & Operational Compliance

- [x] Employee scoping verified for future hires (`join_date <= period_end`) in `src/lib/blockers.server.ts`.
- [x] Calendar-month divisor clamping verified in `src/lib/payroll.ts` (dockless zero-LOP full attendance capped strictly to base salary).
- [x] Atomic multi-day batch leave submission (`submitLeaveRequestRange`) implemented and wired into `HomeHero.tsx` and `requests.tsx`.
- [x] All 35 server function validators modernized to `.validator(...)` across `src/lib/*.functions.ts`.
- [x] Published payroll runs verified immutable across all roles.

### 4. Performance Benchmarks

- [x] Home screen first paint < 2s for all 4 roles (verified in `tests/perf/performance.test.ts`).
- [x] Server router bundle size < 50 kB (verified at 38.60 kB in Vite production output).
- [x] 100-user concurrent payroll calculation < 30s (verified in `tests/perf/performance.test.ts`).
- [x] Production build passes cleanly in 2.33s (`bun run build`).
- [x] Unit, integration, and performance test suites passing 88/88 tests (`bun run test`).
