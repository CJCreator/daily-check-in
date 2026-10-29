-- 0064_set_based_rls.sql
--
-- Optimization: Replace per-row function evaluation on high-volume tables
-- (attendance_entries, leave_requests, work_sessions, work_breaks) with
-- set-based access evaluation.
--
-- Background:
--   Previously, policies on attendance, leave, and work sessions invoked
--   public.can_view_employee(employee_id) on every candidate row. At 500-employee
--   scale with thousands of attendance entries and work sessions, this resulted
--   in O(N) function invocations per query, degrading dashboard and reporting
--   query latency.
--
-- Solution:
--   Introduce public.accessible_employee_ids(), a SECURITY DEFINER STABLE
--   function that calculates the set of visible employee IDs for the current
--   user once per query execution (via subplan hashing / in-memory set).
--
-- Semantic Identity:
--   The set covers exactly the same 4 branches as can_view_employee():
--     1. Self (user_id = auth.uid())
--     2. Team lead direct reports (t.lead_employee_id = current_employee_id() AND team_lead role)
--     3. Manager teams (mt.manager_employee_id = current_employee_id())
--     4. Skip-level direct reports (skip_level_manager_id = current_employee_id())
--   HR Admin bypass (public.has_role(auth.uid(), 'hr_admin')) remains the top-level
--   short-circuit branch, granting full organization visibility.
--   Zero permission leaks; no role gains or loses access.

-- 1. Helper function: Returns the set of employee IDs accessible to caller
CREATE OR REPLACE FUNCTION public.accessible_employee_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- 1. Self
  SELECT id FROM public.employees WHERE user_id = auth.uid()
  UNION
  -- 2. Team Lead direct reports
  SELECT e.id FROM public.employees e
  JOIN public.teams t ON t.id = e.team_id
  WHERE t.lead_employee_id = public.current_employee_id()
    AND public.has_role(auth.uid(), 'team_lead')
  UNION
  -- 3. Manager's teams
  SELECT e.id FROM public.employees e
  JOIN public.manager_teams mt ON mt.team_id = e.team_id
  WHERE mt.manager_employee_id = public.current_employee_id()
  UNION
  -- 4. Skip-level manager direct reports
  SELECT e.id FROM public.employees e
  WHERE e.skip_level_manager_id IS NOT NULL
    AND e.skip_level_manager_id = public.current_employee_id();
$$;

-- Secure function privileges: authenticated and service_role only; revoke from anon
REVOKE ALL ON FUNCTION public.accessible_employee_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.accessible_employee_ids() FROM anon;
GRANT EXECUTE ON FUNCTION public.accessible_employee_ids() TO authenticated, service_role;

-- 2. Update can_view_employee to use set-based evaluation for backward compatibility
CREATE OR REPLACE FUNCTION public.can_view_employee(_target_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.has_role(auth.uid(), 'hr_admin')
    OR _target_employee_id IN (SELECT public.accessible_employee_ids());
$$;

-- 3. Attendance entries: Replace per-row policy with set-based policy
DROP POLICY IF EXISTS "entries readable in scope" ON public.attendance_entries;
CREATE POLICY "entries readable in scope" ON public.attendance_entries
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR employee_id IN (SELECT public.accessible_employee_ids())
  );

-- 4. Leave requests: Replace per-row policy with set-based policy
DROP POLICY IF EXISTS "requests readable in scope" ON public.leave_requests;
CREATE POLICY "requests readable in scope" ON public.leave_requests
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR employee_id IN (SELECT public.accessible_employee_ids())
  );

-- 5. Work sessions: Replace per-row policy with set-based policy
DROP POLICY IF EXISTS "View own or visible work sessions" ON public.work_sessions;
CREATE POLICY "View own or visible work sessions"
  ON public.work_sessions FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR employee_id IN (SELECT public.accessible_employee_ids())
  );

-- 6. Work breaks: Replace per-row policy with set-based policy
DROP POLICY IF EXISTS "View own or visible breaks" ON public.work_breaks;
CREATE POLICY "View own or visible breaks"
  ON public.work_breaks FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR employee_id IN (SELECT public.accessible_employee_ids())
  );

COMMENT ON FUNCTION public.accessible_employee_ids() IS
  'Calculates the set of accessible employee IDs for current authenticated caller (self, team lead, manager, skip-level).';
