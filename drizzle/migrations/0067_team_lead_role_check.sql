-- 0067: is_team_lead_of must also require the team_lead role.
--
-- 0013 defined is_team_lead_of as "teams.lead_employee_id is the caller's
-- employee row", with no check on user_roles. A stale teams.lead_employee_id
-- therefore kept granting attendance-edit and visibility rights after the
-- team_lead role had been removed. 0064 did not redefine it.
--
-- Signature, SECURITY DEFINER, search_path and the grants from 0030 are kept.
-- CREATE OR REPLACE does not change existing grants.
-- The role check uses has_role(auth.uid(), 'team_lead'), the same condition
-- accessible_employee_ids() uses in 0064.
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
