-- 0075: Remove access helpers that nothing calls any more (step 4 of the RBAC refactor).
--
-- is_admin() was the combined HR check. No policy or function calls it since 0074, and the app no
-- longer reads it. accessible_employee_ids() was the set-based visibility helper. Its callers moved
-- to can() (0069, 0070), so it has no callers either. Both are dropped with no dependents.
--
-- Kept on purpose: can_manage_employee() still backs the employee write policies (decision pending),
-- and can_manage_team(), is_team_lead_of(), can_override(), can_view_employee(), has_role() and
-- current_employee_id() are the relationship primitives that can() and the matrix are built on.
DROP FUNCTION IF EXISTS public.is_admin();
DROP FUNCTION IF EXISTS public.accessible_employee_ids();
