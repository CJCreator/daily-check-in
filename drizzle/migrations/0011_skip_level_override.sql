CREATE OR REPLACE FUNCTION public.can_override(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.id = _employee_id
      AND e.skip_level_manager_id IS NOT NULL
      AND e.skip_level_manager_id = public.current_employee_id()
  );
$$;

-- Additive: skip-level managers can see and edit their skip-level employees.
CREATE OR REPLACE FUNCTION public.can_view_employee(_target_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    public.has_role(auth.uid(), 'hr_admin')
    OR EXISTS (SELECT 1 FROM public.employees e WHERE e.id = _target_employee_id AND e.user_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.employees e
      JOIN public.teams t ON t.id = e.team_id
      WHERE e.id = _target_employee_id
        AND t.lead_employee_id = public.current_employee_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.employees e
      JOIN public.manager_teams mt ON mt.team_id = e.team_id
      WHERE e.id = _target_employee_id
        AND mt.manager_employee_id = public.current_employee_id()
    )
    OR public.can_override(_target_employee_id);
$$;

CREATE OR REPLACE FUNCTION public.can_edit_attendance(_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.has_role(auth.uid(), 'hr_admin')
    OR public.can_override(_employee_id)
    OR EXISTS (
      SELECT 1 FROM public.employees e
      WHERE e.id = _employee_id
        AND (e.user_id = auth.uid() OR public.can_manage_team(e.team_id))
    );
$$;