-- 0068_permissions_catalogue.sql
--
-- Phase 3 foundation: a data-driven permission catalogue and the role -> permission -> scope grants,
-- plus public.can(_perm, _employee) to answer "may the caller do this, for this employee?".
--
-- Nothing here changes an existing policy, function or grant. No policy uses can() yet; that is a
-- later step. Roles stay the app_role enum in user_roles; role_permissions.role_key mirrors its labels
-- and is checked against the four known roles.

-- 1. The catalogue of capabilities. Read-only for signed-in users; written by migrations only.
CREATE TABLE public.permissions (
  key text PRIMARY KEY,
  description text NOT NULL
);
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.permissions FROM PUBLIC, anon;
GRANT SELECT ON public.permissions TO authenticated;
GRANT ALL ON public.permissions TO service_role;

CREATE POLICY "permissions readable" ON public.permissions
  FOR SELECT TO authenticated
  USING (true);

-- 2. Which role holds which capability, and over which rows.
--    scope: self (own record), team (a team the caller leads), managed (a team the caller manages),
--    org (everyone).
CREATE TABLE public.role_permissions (
  role_key text NOT NULL CHECK (role_key IN ('employee', 'team_lead', 'manager', 'hr_admin', 'admin')),
  permission_key text NOT NULL REFERENCES public.permissions(key),
  scope text NOT NULL CHECK (scope IN ('self', 'team', 'managed', 'org')),
  PRIMARY KEY (role_key, permission_key)
);
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.role_permissions FROM PUBLIC, anon;
GRANT SELECT ON public.role_permissions TO authenticated;
GRANT ALL ON public.role_permissions TO service_role;

CREATE POLICY "role permissions readable" ON public.role_permissions
  FOR SELECT TO authenticated
  USING (true);

-- 3. Catalogue rows.
INSERT INTO public.permissions (key, description) VALUES
  ('attendance.mark', 'Mark own attendance and work sessions'),
  ('leave.apply', 'Apply for leave for self'),
  ('regularization.request', 'Request attendance regularization for self'),
  ('reimbursement.claim', 'Submit reimbursement claims for self'),
  ('payslip.view', 'View own payslips'),
  ('documents.view', 'View own documents'),
  ('people.view', 'View employee profiles'),
  ('attendance.correct', 'Correct attendance entries for other employees'),
  ('request.approve', 'Approve leave, regularization and reimbursement requests'),
  ('reports.attendance', 'Run attendance reports'),
  ('worktime.view', 'View work time and session data'),
  ('worktime.edit', 'Edit or check in work sessions and breaks for others'),
  ('people.edit', 'Edit employee records'),
  ('people.onboard', 'Onboard new employees'),
  ('people.offboard', 'Start and manage employee exits'),
  ('teams.manage', 'Create and maintain teams and team membership'),
  ('leave.balance.adjust', 'Adjust leave balances'),
  ('policies.manage', 'Create and maintain company policies'),
  ('documents.manage', 'Manage employee and company documents'),
  ('letters.issue', 'Issue employment letters'),
  ('assets.manage', 'Manage company assets'),
  ('reports.hr', 'Run HR reports'),
  ('announcements.send', 'Send company announcements'),
  ('salary.view', 'View salary details'),
  ('salary.edit', 'Edit salary details'),
  ('payroll.run', 'Run payroll calculations'),
  ('payroll.publish', 'Publish payroll runs to employees'),
  ('fnf.settle', 'Compute and settle full and final payments'),
  ('statutory.export', 'Export statutory filings'),
  ('roles.assign', 'Assign and remove roles'),
  ('settings.manage', 'Change company settings'),
  ('system.health', 'View system health and scheduled job status'),
  ('audit.view', 'View audit logs');

-- 4. Role grants. One row per line; tests parse this format, so keep it exact.
INSERT INTO public.role_permissions (role_key, permission_key, scope) VALUES
  ('employee', 'attendance.mark', 'self'),
  ('employee', 'leave.apply', 'self'),
  ('employee', 'regularization.request', 'self'),
  ('employee', 'reimbursement.claim', 'self'),
  ('employee', 'payslip.view', 'self'),
  ('employee', 'documents.view', 'self'),
  ('team_lead', 'attendance.mark', 'self'),
  ('team_lead', 'leave.apply', 'self'),
  ('team_lead', 'regularization.request', 'self'),
  ('team_lead', 'reimbursement.claim', 'self'),
  ('team_lead', 'payslip.view', 'self'),
  ('team_lead', 'documents.view', 'self'),
  ('team_lead', 'people.view', 'team'),
  ('team_lead', 'attendance.correct', 'team'),
  ('team_lead', 'request.approve', 'team'),
  ('team_lead', 'reports.attendance', 'team'),
  ('team_lead', 'worktime.view', 'team'),
  ('manager', 'attendance.mark', 'self'),
  ('manager', 'leave.apply', 'self'),
  ('manager', 'regularization.request', 'self'),
  ('manager', 'reimbursement.claim', 'self'),
  ('manager', 'payslip.view', 'self'),
  ('manager', 'documents.view', 'self'),
  ('manager', 'people.view', 'managed'),
  ('manager', 'attendance.correct', 'managed'),
  ('manager', 'request.approve', 'managed'),
  ('manager', 'reports.attendance', 'managed'),
  ('manager', 'worktime.view', 'managed'),
  ('manager', 'worktime.edit', 'managed'),
  ('manager', 'people.onboard', 'managed'),
  ('hr_admin', 'attendance.mark', 'self'),
  ('hr_admin', 'leave.apply', 'self'),
  ('hr_admin', 'regularization.request', 'self'),
  ('hr_admin', 'reimbursement.claim', 'self'),
  ('hr_admin', 'payslip.view', 'self'),
  ('hr_admin', 'documents.view', 'self'),
  ('hr_admin', 'people.view', 'org'),
  ('hr_admin', 'attendance.correct', 'org'),
  ('hr_admin', 'request.approve', 'org'),
  ('hr_admin', 'reports.attendance', 'org'),
  ('hr_admin', 'worktime.view', 'org'),
  ('hr_admin', 'worktime.edit', 'org'),
  ('hr_admin', 'people.edit', 'org'),
  ('hr_admin', 'people.onboard', 'org'),
  ('hr_admin', 'people.offboard', 'org'),
  ('hr_admin', 'teams.manage', 'org'),
  ('hr_admin', 'leave.balance.adjust', 'org'),
  ('hr_admin', 'policies.manage', 'org'),
  ('hr_admin', 'documents.manage', 'org'),
  ('hr_admin', 'letters.issue', 'org'),
  ('hr_admin', 'assets.manage', 'org'),
  ('hr_admin', 'reports.hr', 'org'),
  ('hr_admin', 'announcements.send', 'org'),
  ('hr_admin', 'salary.view', 'org'),
  ('hr_admin', 'salary.edit', 'org'),
  ('hr_admin', 'payroll.run', 'org'),
  ('hr_admin', 'payroll.publish', 'org'),
  ('hr_admin', 'fnf.settle', 'org'),
  ('hr_admin', 'statutory.export', 'org'),
  ('hr_admin', 'roles.assign', 'org'),
  ('hr_admin', 'settings.manage', 'org'),
  ('hr_admin', 'system.health', 'org'),
  ('hr_admin', 'audit.view', 'org'),
  ('admin', 'announcements.send', 'org'),
  ('admin', 'roles.assign', 'org'),
  ('admin', 'settings.manage', 'org'),
  ('admin', 'system.health', 'org'),
  ('admin', 'audit.view', 'org');

-- 5. can(_perm, _employee): true when any role the caller holds grants _perm at a scope that covers
--    the target. _employee NULL asks "does the caller hold this at any scope"; row filtering stays
--    with RLS. has_role() applies the active / not-archived gate from 0042, so a deactivated user
--    is denied everything.
CREATE OR REPLACE FUNCTION public.can(_perm text, _employee uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    JOIN public.user_roles u
      ON u.role::text = rp.role_key
    WHERE u.user_id = auth.uid()
      AND public.has_role(auth.uid(), u.role)
      AND rp.permission_key = _perm
      AND CASE rp.scope
        WHEN 'org' THEN true
        WHEN 'managed' THEN _employee IS NULL OR EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = _employee AND public.can_manage_team(e.team_id)
        )
        WHEN 'team' THEN _employee IS NULL OR EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = _employee AND public.is_team_lead_of(e.team_id)
        )
        WHEN 'self' THEN _employee IS NULL OR _employee = public.current_employee_id()
        ELSE false
      END
  );
$$;

-- 6. Same EXECUTE rules as 0056: nothing for PUBLIC or anon; signed-in users and the service role only.
REVOKE EXECUTE ON FUNCTION public.can(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can(text, uuid) TO service_role;
