-- 0071: Attendance and work-session WRITE authority decided by public.can().
--
-- Step 3.2 (write side). The lifecycle and payroll-lock rules are unchanged and are copied verbatim
-- from 0030. Only the authority clauses change.
--
-- 1. can_edit_attendance(employee, date)
--    Before: hr_admin OR can_manage_team(team) OR is_team_lead_of(team) OR can_override(employee)
--            OR (self AND date is today in Asia/Kolkata)
--    After:  can('attendance.correct', employee) OR can_override(employee)
--            OR (self AND date is today in Asia/Kolkata)
--    attendance.correct covers HR (org), team lead of the team (team scope) and manager of the team
--    (managed scope). Managers now need the manager role row (see 0069).
--
-- 2. Work sessions and breaks: the manager-or-HR clause becomes can('worktime.edit', employee).
--    worktime.edit is granted to manager (managed) and hr_admin (org) only, so team leads keep
--    their current access: they can NOT edit work sessions or breaks for teammates.
--    The four write policies from 0026 and 0042 are recreated; the delete policy from 0026 too.

-- 1. Attendance write authority
CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid, _entry_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      -- Refuse if employee is settled and archived
      AND (e.offboarding_status IS NULL OR e.offboarding_status != 'settled_and_archived')
      -- Refuse if date is strictly after last_working_day or exit_date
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
      -- Locked only when this employee is actually covered by a finalized/published run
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

-- 2. Work sessions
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

-- 3. Work breaks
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
