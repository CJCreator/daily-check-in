-- 0070: Attendance and work-session READ visibility decided by public.can(), set-based.
--
-- Step 3.2 (attendance domain, read side only). Write policies are unchanged: they still use
-- can_edit_attendance(), which carries the lifecycle and payroll-lock rules.
--
-- Policies changed (all SELECT):
--   "entries readable in scope"             on attendance_entries
--   "View own or visible work sessions"     on work_sessions
--   "View own or visible breaks"            on work_breaks
--
-- Before: hr_admin OR employee_id IN accessible_employee_ids()   (0064)
-- After:  employee_id = current_employee_id()
--         OR employee_id IN people_view_ids()     -- can('people.view', e.id), set-based
--         OR employee_id IN skip_level_report_ids()
--
-- Why a set-based helper here: attendance_entries is the highest-volume table (about 500 employees
-- times 31 days per month). A per-row can() call would run once per attendance row. people_view_ids()
-- runs can() once per employee, and "IN (SELECT ...)" hashes that set once per query. This is the
-- same pattern 0064 introduced for accessible_employee_ids().
--
-- Access semantics match 0064 except for the manager-role rule noted in 0069.

CREATE OR REPLACE FUNCTION public.people_view_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.id
  FROM public.employees e
  WHERE public.can('people.view', e.id);
$$;

REVOKE ALL ON FUNCTION public.people_view_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.people_view_ids() FROM anon;
GRANT EXECUTE ON FUNCTION public.people_view_ids() TO authenticated, service_role;

DROP POLICY IF EXISTS "entries readable in scope" ON public.attendance_entries;
CREATE POLICY "entries readable in scope" ON public.attendance_entries
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    OR employee_id IN (SELECT public.people_view_ids())
    OR employee_id IN (SELECT public.skip_level_report_ids())
  );

DROP POLICY IF EXISTS "View own or visible work sessions" ON public.work_sessions;
CREATE POLICY "View own or visible work sessions" ON public.work_sessions
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    OR employee_id IN (SELECT public.people_view_ids())
    OR employee_id IN (SELECT public.skip_level_report_ids())
  );

DROP POLICY IF EXISTS "View own or visible breaks" ON public.work_breaks;
CREATE POLICY "View own or visible breaks" ON public.work_breaks
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    OR employee_id IN (SELECT public.people_view_ids())
    OR employee_id IN (SELECT public.skip_level_report_ids())
  );
