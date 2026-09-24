-- Migration 0037 (WP3 continued): F93 — team-lead appointment RLS hardening.

CREATE OR REPLACE FUNCTION public.can_view_employee(_target_employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    public.has_role(auth.uid(), 'hr_admin')
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _target_employee_id AND e.user_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.employees e
      JOIN public.teams t ON t.id = e.team_id
      WHERE e.id = _target_employee_id
        AND t.lead_employee_id = public.current_employee_id()
        AND public.has_role(auth.uid(), 'team_lead')
    )
    OR EXISTS (
      SELECT 1 FROM public.employees e
      JOIN public.manager_teams mt ON mt.team_id = e.team_id
      WHERE e.id = _target_employee_id
        AND mt.manager_employee_id = public.current_employee_id()
    );
$$;

CREATE OR REPLACE FUNCTION public.enforce_team_lead_hr_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.lead_employee_id IS DISTINCT FROM OLD.lead_employee_id
     AND NOT public.has_role(auth.uid(), 'hr_admin') THEN
    RAISE EXCEPTION 'Only HR / Admin can appoint a team lead.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_team_lead_hr_only ON public.teams;
CREATE TRIGGER trg_enforce_team_lead_hr_only
  BEFORE UPDATE ON public.teams
  FOR EACH ROW EXECUTE FUNCTION public.enforce_team_lead_hr_only();
