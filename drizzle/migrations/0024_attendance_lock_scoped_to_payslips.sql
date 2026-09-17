CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid, _entry_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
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