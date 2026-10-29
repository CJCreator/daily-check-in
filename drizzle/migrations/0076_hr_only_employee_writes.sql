-- 0076: Employee record writes are HR-only, except the one recorded exception (owner decision, 2026-10-29).
--
-- Before: managers could insert, update and delete employees in their managed teams, through
-- can_manage_team() and can_manage_employee(). The matrix grants no employee-record permission to managers.
-- After:
--   * insert and delete: company-wide HR only (people.edit / people.offboard).
--   * update: HR (people.edit), or the manager of the employee's team (can_manage_team). The browser
--     role holds UPDATE only on shift_start_time and shift_end_time (0055), so the recorded exception is
--     exactly "a manager sets their team's shift times"; every other employee field stays HR-only through
--     the server functions, which run on the service role.
--
-- can_manage_employee() has no callers after this, so it is dropped. can_manage_team() is kept.

DROP POLICY IF EXISTS "employees insertable in managed scope" ON public.employees;
CREATE POLICY "employees insertable in managed scope" ON public.employees
  FOR INSERT TO authenticated
  WITH CHECK (public.has_org_permission('people.edit'));

DROP POLICY IF EXISTS "employees updatable in managed scope" ON public.employees;
CREATE POLICY "employees updatable in managed scope" ON public.employees
  FOR UPDATE TO authenticated
  USING (public.has_org_permission('people.edit') OR public.can_manage_team(team_id))
  WITH CHECK (public.has_org_permission('people.edit') OR public.can_manage_team(team_id));

DROP POLICY IF EXISTS "employees deletable in managed scope" ON public.employees;
CREATE POLICY "employees deletable in managed scope" ON public.employees
  FOR DELETE TO authenticated
  USING (public.has_org_permission('people.offboard'));

DROP FUNCTION IF EXISTS public.can_manage_employee(uuid);
