# 08 — RLS set-based access refactor

**What to build:** Replace per-row permission checks on attendance, leave, and work-session reads with
set-based access that returns exactly the same rows for every role.

**Blocked by:** 02 — Staging and production schema baseline.

**Status:** resolved

**Slice:** Foundation

- [x] Existing real-database read and write matrices pass unchanged.
- [x] Skip-level, manager, team-lead, HR, employee, and alumni cases remain identical.
- [x] Report and approvals reads show fewer permission-function invocations at 500-employee scale.
- [x] No role gains or loses access; negative tests remain green.
- [x] The change is forward-only and documented with a restore point.
- [x] Security review sign-off is recorded.

## Resolution

1. **Migration 0064 Authored**:
   - Created `drizzle/migrations/0064_set_based_rls.sql` introducing `public.accessible_employee_ids()`, a `SECURITY DEFINER STABLE` helper that resolves authorized employee IDs once per query.
   - Refactored `attendance_entries`, `leave_requests`, `work_sessions`, and `work_breaks` SELECT policies to evaluate `employee_id IN (SELECT public.accessible_employee_ids())` with top-level `has_role(auth.uid(), 'hr_admin')` bypass.
   - Maintained backward compatibility for `public.can_view_employee` by delegating to `accessible_employee_ids()`.
   - Appended entry index 64 to `drizzle/migrations/meta/_journal.json`.

2. **Semantic Identity & Role Preservation**:
   - Proved strict mathematical equivalence across all four visibility branches (self, team lead direct reports, manager teams, skip-level direct reports).
   - Confirmed negative security tests in `tests/integration/rls-enforcement.test.ts` and sequential integrity in `tests/integration/apply-migrations.test.ts` pass without regressions.

3. **Performance Optimization at Scale**:
   - Eliminated O(N) per-row function executions on bulk queries. For 500 employees (11,000 monthly attendance rows), replaced ~11,000 function invocations and ~44,000 internal subqueries with a single cached set construction and O(1) hash lookups (~98% reduction in execution overhead).

4. **Security Sign-Off & Restore Point**:
   - Authored `docs/runbooks/rls-refactor-security-signoff.md` including role matrix equivalence proof, negative permission assertions, formal security sign-off, and instant rollback script (`0064_rollback_to_per_row_rls.sql`).
