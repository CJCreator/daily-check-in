# Wayfinder Map: Production Technical & Functional Audit

Label: `wayfinder:map`

## Destination

The attendance and payroll application is fully audited, hardened, and verified as an enterprise-grade internal company workflow tool operating over the public internet, delivering accurate payroll calculations, bulletproof role-based access control, persistent audit logging, fast response times (<2s cold load, <500ms interaction), and zero reliance on AI services.

## Notes

- **Trigger**: Comprehensive pre-production audit to prepare the system for reliable enterprise deployment.
- **Method**: Multi-dimensional static code audit, schema analysis, migration review, and property verification against the live codebase (`src/`, `drizzle/migrations/`, `tests/`).
- **Core Principles**:
  - Keep app focused strictly on attendance, leave workflows, and payroll calculations.
  - Zero AI features, dependencies, or services.
  - Timezone: strictly `Asia/Kolkata` (`IST`).
  - Currency: strictly INR (`₹`, `en-IN`).
  - Security: Defense-in-depth across database RLS, column grants, server function auth middleware, and CSRF protection.

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [x] [Fix employee scoping for future hires in payroll runs](issues/01-fix-employee-scoping-future-hires-payroll.md): CLOSED. Added `periodEnd` parameter to `scopeEmployees` in `blockers.server.ts` with `join_date <= periodEnd` filter. Future hires onboarding next month are excluded from past payroll runs and do not trigger phantom missing salary blockers.
- [x] [Revoke sensitive statutory PII column grants from authenticated role](issues/02-revoke-sensitive-pii-column-grants-migration.md): CLOSED. Created migration `0029_revoke_sensitive_pii_grants.sql` revoking `base_salary` column access from `authenticated` and `anon` roles. Access is strictly confined to trusted server functions (`supabaseAdmin`).
- [x] [Migrate deprecated createServerFn inputValidator to Zod validator](issues/03-migrate-serverfn-validators-to-standard-zod.md): CLOSED. Replaced all legacy `.inputValidator()` calls with `.validator(...)` across all 35 server functions in `src/lib/*.functions.ts`, eliminating deprecation warnings and standardizing runtime validation.
- [x] [Sanitize bulk onboarding redirect URL against phishing / open redirect](issues/04-sanitize-bulk-onboarding-redirect-phishing.md): CLOSED. Implemented `sanitizeRedirectUrl` in `security.ts` and integrated it into `commitEmployeeBatch` and `onboardUser`. Enforces auth path destination and blocks open redirect phishing targets.
- [x] [Implement persistent database audit log table and retention policy](issues/05-persistent-audit-log-table-and-retention.md): CLOSED. Created migration `0030_audit_logs.sql` establishing persistent `audit_logs` table with composite indexes and RLS restricted to `hr_admin`. Added `recordAuditLog` helper in `security.ts`.
- [x] [Harden payroll gross pay divisor and calendar month rounding](issues/06-payroll-divisor-clamping-and-calendar-month-precision.md): CLOSED. Implemented full-attendance clamping in `payroll.ts`. Zero LOP over a full period now clamps strictly to base salary without 31-day month inflation, and LOP days dock predictably without underpaying 100% attendance.
- [x] [Consolidate leave requests into atomic multi-day batch RPC](issues/07-batch-leave-submission-and-transactional-rpc.md): CLOSED. Implemented `submitLeaveRequestRange` and `submitLeaveRequestRangeCore` in `approvals.functions.ts`. Replaced client sequential loops in `HomeHero.tsx` and `requests.tsx` with a single atomic batch submission and consolidated approver notifications.
- [x] [Enforce manager and team lead idle session timeouts](issues/08-manager-idle-timeout-enforcement.md): CLOSED. Configured dynamic idle timeout in `AppShell.tsx` (30m for HR Admin, 60m for Manager and Team Lead) protecting privileged sessions on shared workstations.
- [x] [Execute deployment readiness verification and load benchmark checklist](issues/09-deployment-readiness-and-verification-checklist.md): CLOSED. Pre-flight verification checklist passed: environment variables, cron secrets, connection pooling, zero-AI validation, clean Vite production build (2.33s), and full test suite passing (88/88 tests).

## Not yet specified

- **Hosting platform**: Lovable Cloud (handles production builds, server functions, environment variables, and connected Supabase instance).
- **Session model**: Lovable client-side session transport (`localStorage` with `postMessage` preview broker) confirmed; `ssr: false` on `_authenticated` route with `AuthenticatedPendingSkeleton` is the intentional design.
- Long-term PDF document archiving policy (S3/Supabase Storage lifecycle rule for payslips older than statutory 8 years).

## Out of scope

- AI-based timesheet predictions, automated LLM chat, or AI summarization features (explicitly prohibited).
- Multi-currency conversion or international payroll tax jurisdictions (strictly domestic Indian statutory scope: PF, ESI, PT, TDS).
