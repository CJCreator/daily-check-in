-- 1. Refuse attendance edit/marking for settled employees or past Last Working Day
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
        public.has_role(auth.uid(), 'hr_admin')
        OR public.can_manage_team(e.team_id)
        OR public.is_team_lead_of(e.team_id)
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

-- 2. Narrow SECURITY DEFINER execute grants: revoke anon access to authorization functions
REVOKE EXECUTE ON FUNCTION public.can_edit_attendance(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.can_edit_attendance(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.can_view_employee(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.can_override(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.can_manage_team(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.is_team_lead_of(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM anon;
REVOKE EXECUTE ON FUNCTION public.current_user_roles() FROM anon;

GRANT EXECUTE ON FUNCTION public.can_edit_attendance(uuid, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_edit_attendance(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_employee(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_override(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_team(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_team_lead_of(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_roles() TO authenticated, service_role;
