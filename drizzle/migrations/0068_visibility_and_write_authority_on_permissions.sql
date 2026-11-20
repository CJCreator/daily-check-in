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

CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid, _entry_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND (e.offboarding_status IS NULL OR e.offboarding_status != 'settled_and_archived')
      AND (e.last_working_day IS NULL OR _entry_date <= e.last_working_day)
      AND (e.exit_date IS NULL OR _entry_date <= e.exit_date)
      AND (
        public.can('attendance.correct', e.id)
        OR public.can_override(_employee_id)
        OR (
          e.user_id = auth.uid()
          AND _entry_date = (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.payroll_runs pr
        JOIN public.payslips ps ON ps.payroll_run_id = pr.id AND ps.employee_id = e.id
        WHERE (pr.team_id IS NULL OR pr.team_id = e.team_id)
          AND _entry_date >= pr.period_start
          AND _entry_date <= pr.period_end
          AND pr.status IN ('finalized', 'published')
      )
  );
$function$;

DROP POLICY IF EXISTS "Check in for self or managed employee" ON public.work_sessions;
CREATE POLICY "Check in for self or managed employee"
  ON public.work_sessions FOR INSERT TO authenticated
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id))
    AND public.can_edit_work_session(employee_id, date)
  );

DROP POLICY IF EXISTS "Update own or managed work session" ON public.work_sessions;
CREATE POLICY "Update own or managed work session"
  ON public.work_sessions FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id))
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id))
    AND public.can_edit_work_session(employee_id, date)
  );

DROP POLICY IF EXISTS "Log breaks for self or managed employee" ON public.work_breaks;
CREATE POLICY "Log breaks for self or managed employee"
  ON public.work_breaks FOR INSERT TO authenticated
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id))
    AND public.can_edit_work_break(session_id)
  );

DROP POLICY IF EXISTS "Update own or managed breaks" ON public.work_breaks;
CREATE POLICY "Update own or managed breaks"
  ON public.work_breaks FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id))
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id))
    AND public.can_edit_work_break(session_id)
  );

DROP POLICY IF EXISTS "Delete own or managed breaks" ON public.work_breaks;
CREATE POLICY "Delete own or managed breaks"
  ON public.work_breaks FOR DELETE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can('worktime.edit', employee_id));

CREATE OR REPLACE FUNCTION public.enforce_attendance_self_punch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_privileged boolean;
  v_requires_approval boolean;
  v_self_punchable boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT public.has_role(auth.uid(), 'hr_admin')
      OR public.can_manage_team(e.team_id)
      OR public.can_override(NEW.employee_id)
    INTO v_privileged
  FROM public.employees e WHERE e.id = NEW.employee_id;

  IF COALESCE(v_privileged, false) THEN
    RETURN NEW;
  END IF;

  SELECT requires_approval, self_punchable
    INTO v_requires_approval, v_self_punchable
  FROM public.attendance_codes WHERE id = NEW.code_id;

  IF v_requires_approval IS NULL THEN
    RAISE EXCEPTION 'Unknown attendance code.';
  END IF;

  IF v_requires_approval OR NOT v_self_punchable THEN
    RAISE EXCEPTION 'This attendance code cannot be self-marked.';
  END IF;

  RETURN NEW;
END;
$$;