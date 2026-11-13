-- Tighten read access on shared configuration tables (security scan:
-- LOV.DB.RLS_TAUTOLOGY_PERMISSIVE.V1). Replaces USING (true) SELECT
-- policies with role- and team-scoped predicates.
--
-- Access model preserved:
--   - Employees still see the leave rules and approval chains that apply
--     to them (global rows + their own team's rows) so the leave-request
--     form and policy-warning chips keep working.
--   - Team leads and managers (approvers) can read all chains/stages and
--     leave rules, since they act on requests outside their own team
--     (skip-level overrides).
--   - F&F settings, the clearance checkpoint catalog and notification
--     templates are HR-admin only.

-- Helper: caller's own team (security definer to avoid RLS recursion).
CREATE OR REPLACE FUNCTION public.current_employee_team_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT team_id FROM public.employees WHERE user_id = auth.uid() LIMIT 1;
$$;

DROP POLICY IF EXISTS "leave rules readable by all authenticated" ON public.leave_rules;
DROP POLICY IF EXISTS "leave rules readable by scoped roles" ON public.leave_rules;
CREATE POLICY "leave rules readable by scoped roles" ON public.leave_rules
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'team_lead')
    OR team_id IS NULL
    OR team_id = public.current_employee_team_id()
  );

DROP POLICY IF EXISTS "chains readable by authenticated" ON public.approval_chains;
DROP POLICY IF EXISTS "chains readable by scoped roles" ON public.approval_chains;
CREATE POLICY "chains readable by scoped roles" ON public.approval_chains
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'team_lead')
    OR team_id IS NULL
    OR team_id = public.current_employee_team_id()
  );

DROP POLICY IF EXISTS "chain stages readable by authenticated" ON public.approval_chain_stages;
DROP POLICY IF EXISTS "chain stages readable by scoped roles" ON public.approval_chain_stages;
CREATE POLICY "chain stages readable by scoped roles" ON public.approval_chain_stages
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR public.has_role(auth.uid(), 'manager')
    OR public.has_role(auth.uid(), 'team_lead')
    OR EXISTS (
      SELECT 1 FROM public.approval_chains c
      WHERE c.id = chain_id
        AND (c.team_id IS NULL OR c.team_id = public.current_employee_team_id())
    )
  );

DROP POLICY IF EXISTS "fnf_settings_read_all" ON public.fnf_settings;
DROP POLICY IF EXISTS "fnf settings readable by hr admin" ON public.fnf_settings;
CREATE POLICY "fnf settings readable by hr admin" ON public.fnf_settings
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'));

DROP POLICY IF EXISTS "checkpoints_catalog_read_all" ON public.clearance_checkpoints_catalog;
DROP POLICY IF EXISTS "checkpoints catalog readable by hr admin" ON public.clearance_checkpoints_catalog;
CREATE POLICY "checkpoints catalog readable by hr admin" ON public.clearance_checkpoints_catalog
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'));

DROP POLICY IF EXISTS "notification templates readable by all authenticated" ON public.notification_templates;
DROP POLICY IF EXISTS "notification templates readable by hr admin" ON public.notification_templates;
CREATE POLICY "notification templates readable by hr admin" ON public.notification_templates
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'));
