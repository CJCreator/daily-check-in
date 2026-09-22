-- Migration 0037 (WP3 continued): F93 — team-lead appointment RLS hardening.
--
-- Problem: RLS view rights follow `teams.lead_employee_id` alone
-- (can_view_employee's third branch), with no check that the pointed-at
-- person actually holds the team_lead role. Direct-writing that column
-- (e.g. through "teams updatable by their manager", which lets a team's
-- manager update *any* column on their team's row with no per-column
-- restriction) silently grants that person view rights over the team
-- without going through the new setTeamLead server function (migration
-- via employee.functions.ts), which is the only place that role is
-- granted and validated.

-- 1. can_view_employee: require the role, not just the pointer.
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

-- 2. Only HR (via the setTeamLead server function, which validates
-- membership, enforces one team per lead and grants the role) may change
-- lead_employee_id. A direct client write — including through "teams
-- updatable by their manager" — is refused for that column; every other
-- column that policy allows is untouched. Service-role writes
-- (auth.uid() IS NULL) are exempt, same pattern as migration 0036's
-- self-punch trigger.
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
