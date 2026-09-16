# Wayfinder Map: Role-based access model: locked and verified

Label: `wayfinder:map`

## Destination

Role-based access model: locked and verified.
Every role's access — what they can see, do, and reach — is explicitly defined, enforced in the database (not just the UI), and verified to match reality across the whole Attendance & Payroll app.

## Notes

- **Domain**: Attendance & Leave, Payroll & Compliance, Employee Lifecycle, Role Topology (`CONTEXT.md`).
- **Core Principle**: Database-level enforcement (RLS policies, SECURITY DEFINER functions, RPC validation) is the single source of truth. UI hiding and menu filtering are ergonomics, not security boundaries.
- **Methodology**: Plan, don't do. Work one ticket at a time. Record every resolved decision directly on its ticket before moving to the next.
- **Skills to consult**: `domain-modeling`, `grilling`, `research`.

## Decisions so far

<!-- the index: one line per closed ticket, enough to judge relevance, then zoom the link for the detail the ticket holds -->

- [Enumerate RLS access by role](issues/01-enumerate-rls-access-by-role.md): 100% of 22 tables have RLS enabled; `base_salary` column access is revoked from all authenticated roles; `leave_requests` denies client UPDATEs (handled by server functions); `manager` role unexpectedly retains write privileges over `attendance_codes` due to legacy `is_admin()` policy.
- [Audit shared scoping helpers vs inline policy logic](issues/02-audit-shared-scoping-helpers.md): Canonical helpers are stable, but `can_approve` is app-only (no DB function), `is_admin()` zombie helper still leaks attendance code management and role-viewing to managers, `leave_balances` inlines owner-only access excluding managers/leads, and storage policies inline published/owner checks.
- [Verify server-side route and action blocking](issues/03-verify-server-side-route-blocking.md): No client-side route guards exist in TanStack Router (deep-linking is open, though some pages use in-component checks); backend RLS and RPCs strictly block data on most routes, but `/codes` leaks write access to managers via DB RLS, `/chains` is globally readable, and self-marking does not check `requires_approval` on today's entries.
- [Verify base_salary column-level access exclusions](issues/04-verify-base-salary-column-access.md): `base_salary` is protected by Postgres Column-Level Privileges (omitted from whitelist; `select('*')` returns 403 Forbidden); directory, reports, and exports never leak it; Team Leads cannot read salaries but have asymmetric bulk write access for their direct team.
- [Audit skip-level override interactions and audit logs](issues/05-audit-skip-level-override-interactions.md): `can_override` is purely additive with `OR` in RLS; overrides execute immediately without stage timeouts, lack atomic status checks/locks causing race conditions, attendance edits have zero audit logging, and leave override events fail to store `actor_role` (saved as `NULL`).
- [Grill Team Lead scope boundaries under prominent Home screens](issues/06-grill-team-lead-scope-prominence.md): Team Lead scope is strictly locked to operational attendance/approvals for their 1 assigned team; bulk salary write capability on `/employees/bulk-salaries` is declared an unauthorized leak and must be revoked; compensation is 100% HR-only.
- [Grill role visual modes vs access boundaries](issues/07-grill-role-visual-modes-vs-access.md): Role visual modes are purely cosmetic persona switchers to declutter viewports; backend security permissions always evaluate maximal granted role; universal 1-tap check-in hero is preserved.
- [Grill HR/Admin internal tiering](issues/08-grill-hr-admin-internal-tiering.md): `hr_admin` remains a single, un-tiered role with flat org-wide access to people operations and payroll/compensation; safeguards (2-step modal with "PUBLISH", offboarding checklists) provide operational protection.
- [Grill skip-level override notifications to direct leads](issues/09-grill-skip-level-override-notifications.md): Skip-level overrides immediately notify the employee's assigned Team Lead and direct Reporting Manager; `actor_role` bug in `leave_request_events` must be fixed to record the actor's role in the immutable audit log.
- [Fix attendance_codes RLS policy to HR only](issues/12-fix-attendance-codes-rls-policy.md): Migration `0014` drops legacy `"codes managed by admins"` policy and restricts `attendance_codes` mutation strictly to `public.has_role(auth.uid(), 'hr_admin')`.
- [Revoke Team Lead bulk salary access](issues/13-revoke-team-lead-bulk-salary-access.md): `salaryScope` in `bulk-salaries.functions.ts` and `/employees/bulk-salaries` UI gated strictly to `hr_admin`, removing Team Lead salary write capabilities.
- [Implement skip-level override notifications and audit role recording](issues/14-implement-skip-level-override-notifications-and-audit.md): `overrideLeaveRequest` explicitly records `actor_role: 'manager'` in `leave_request_events` and dispatches in-app notifications to target's Team Lead and Reporting Manager.
- [Enforce client route guards in TanStack Router](issues/15-enforce-client-route-guards.md): Layout `beforeLoad` validates requested URL against `canReachPath(roles, pathname)`, immediately redirecting unauthorized roles to `/home` before queries mount.

## Not yet specified

- How role/access verification should be re-run after the upcoming visual redesign lands, so this doesn't drift out of sync again.
- Whether future phases (if any beyond what's built) will introduce new roles or reporting relationships not covered by the current model.

## Out of scope

<!-- work ruled beyond the destination; closed, never graduates -->
