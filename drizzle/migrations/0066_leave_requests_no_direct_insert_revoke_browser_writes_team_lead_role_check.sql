REVOKE INSERT ON public.leave_requests FROM authenticated;

ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')) NOT VALID;

REVOKE INSERT, UPDATE, DELETE ON public.user_roles FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.payroll_runs FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.payslips FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.leave_balances FROM authenticated;

CREATE OR REPLACE FUNCTION public.is_team_lead_of(_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT _team_id IS NOT NULL
    AND public.has_role(auth.uid(), 'team_lead')
    AND EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.id = _team_id
        AND t.lead_employee_id = public.current_employee_id()
    );
$$;