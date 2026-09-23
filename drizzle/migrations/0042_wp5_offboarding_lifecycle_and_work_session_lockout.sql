-- WP5: F57/F94 (offboarding does not remove operational access), F95 (alumni
-- can still write work_sessions/work_breaks), F21 (alumni payslip access
-- outlives the 90-day window, decision D9).

-- 1. F57/F94: has_role() ignored employees.active/offboarding_status, so an
-- archived alumnus who still had an hr_admin/manager row in user_roles kept
-- every server-side and RLS check that gates on that role. A user with no
-- matching employees row (e.g. mid-onboarding) is left unaffected — only a
-- *known* inactive/archived employee loses the role.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.user_id = _user_id
      AND (e.active = false OR e.offboarding_status = 'settled_and_archived')
  );
$$;

-- 2. F95: no policy on work_sessions/work_breaks checked whether the
-- employee is still active, not archived, and on-or-before their last
-- working day. can_edit_work_session mirrors the same gate punchAttendance
-- already applies to attendance_entries (migration 0030/0036).
CREATE OR REPLACE FUNCTION public.can_edit_work_session(_employee_id uuid, _date date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND e.active = true
      AND e.offboarding_status IS DISTINCT FROM 'settled_and_archived'
      AND (e.last_working_day IS NULL OR _date <= e.last_working_day)
      AND (e.exit_date IS NULL OR _date <= e.exit_date)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_edit_work_break(_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.can_edit_work_session(ws.employee_id, ws.date)
  FROM public.work_sessions ws
  WHERE ws.id = _session_id;
$$;

DROP POLICY IF EXISTS "Check in for self or managed employee" ON public.work_sessions;
CREATE POLICY "Check in for self or managed employee"
  ON public.work_sessions FOR INSERT TO authenticated
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_session(employee_id, date)
  );

DROP POLICY IF EXISTS "Update own or managed work session" ON public.work_sessions;
CREATE POLICY "Update own or managed work session"
  ON public.work_sessions FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_session(employee_id, date)
  );

DROP POLICY IF EXISTS "Log breaks for self or managed employee" ON public.work_breaks;
CREATE POLICY "Log breaks for self or managed employee"
  ON public.work_breaks FOR INSERT TO authenticated
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_break(session_id)
  );

DROP POLICY IF EXISTS "Update own or managed breaks" ON public.work_breaks;
CREATE POLICY "Update own or managed breaks"
  ON public.work_breaks FOR UPDATE TO authenticated
  USING (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
  WITH CHECK (
    (employee_id = public.current_employee_id() OR public.can_manage_employee(employee_id))
    AND public.can_edit_work_break(session_id)
  );

-- 3. F21/D9: the 90-day alumni window was enforced only in the
-- getMyFnfSettlement server function. Apply it directly in the payslips
-- RLS policy and the payslip storage helper so it holds regardless of
-- caller. A non-alumni's access is untouched (the CASE short-circuits true).
CREATE OR REPLACE FUNCTION public.alumni_access_active(_employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN e.offboarding_status IS DISTINCT FROM 'settled_and_archived' THEN true
    WHEN COALESCE(e.last_working_day, e.exit_date) IS NULL THEN false
    ELSE now() <= (
      COALESCE(e.last_working_day, e.exit_date)::timestamptz
      + (COALESCE(fs.alumni_portal_days, 90) || ' days')::interval
    )
  END
  FROM public.employees e
  LEFT JOIN public.fnf_settings fs ON fs.id = 1
  WHERE e.id = _employee_id;
$$;

DROP POLICY IF EXISTS "payslips readable by hr or owner when published" ON public.payslips;
CREATE POLICY "payslips readable by hr or owner when published" ON public.payslips
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR (
      employee_id = public.current_employee_id()
      AND public.run_is_published(payroll_run_id)
      AND public.alumni_access_active(employee_id)
    )
  );

CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
BEGIN
  IF _user_id IS NULL OR _object_name IS NULL THEN
    RETURN false;
  END IF;

  -- HR Admins can read any payslip PDF in the bucket
  IF public.has_role(_user_id, 'hr_admin') THEN
    RETURN true;
  END IF;

  -- Employees can read only their own published payslips, and only while
  -- their alumni access window (D9) is still active.
  RETURN EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = _user_id
      AND r.status = 'published'
      AND _object_name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
      AND public.alumni_access_active(e.id)
  );
END;
$$;
