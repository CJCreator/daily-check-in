-- 0069: Leave request visibility is decided by public.can() plus the skip-level link.
--
-- Step 3.2 (leave domain). Before this migration, "requests readable in scope" (0064) read:
--   hr_admin OR employee_id IN accessible_employee_ids()
-- accessible_employee_ids() covers self, the team lead's team (team_lead role), the manager's
-- managed teams, and skip-level reports. Skip-level reports are granted by the relationship alone,
-- so the permission matrix cannot express them. They are kept here as their own helper.
--
-- After this migration:
--   employee_id = current_employee_id()                 -- self
--   OR employee_id IN skip_level_report_ids()           -- skip-level link (kept by decision)
--   OR can('people.view', employee_id)                  -- team lead (team), manager (managed), HR (org)
--
-- Access differences from 0064 (both intentional and listed in the step 3.2 notes):
--   * A manager now needs the manager role row, not only a manager_teams row. can_manage_team()
--     checks the caller's manager_teams rows; can() also requires the 'manager' role in user_roles.
--   * Deactivated or archived callers are denied by has_role() inside can(), as before.
--
-- Other policies that call accessible_employee_ids() (attendance, work sessions, breaks) are not
-- changed in this migration.

CREATE OR REPLACE FUNCTION public.skip_level_report_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.id
  FROM public.employees e
  WHERE e.skip_level_manager_id IS NOT NULL
    AND e.skip_level_manager_id = public.current_employee_id();
$$;

REVOKE ALL ON FUNCTION public.skip_level_report_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.skip_level_report_ids() FROM anon;
GRANT EXECUTE ON FUNCTION public.skip_level_report_ids() TO authenticated, service_role;

DROP POLICY IF EXISTS "requests readable in scope" ON public.leave_requests;
CREATE POLICY "requests readable in scope" ON public.leave_requests
  FOR SELECT TO authenticated
  USING (
    employee_id = public.current_employee_id()
    OR employee_id IN (SELECT public.skip_level_report_ids())
    OR public.can('people.view', employee_id)
  );

COMMENT ON FUNCTION public.skip_level_report_ids() IS
  'Employees whose skip-level manager is the caller. Relationship-based; not expressed in the permission matrix.';
