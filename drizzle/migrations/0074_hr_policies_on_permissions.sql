-- 0074: replace HR-role and admin checks in RLS with org-scope permission checks

-- Org-scope permission check (mirrors can() but only org-scope grants)
CREATE OR REPLACE FUNCTION public.has_org_permission(_perm text)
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
      AND rp.permission_key = _perm
      AND rp.scope = 'org'
      AND public.has_role(auth.uid(), u.role)
  );
$$;

REVOKE ALL ON FUNCTION public.has_org_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_org_permission(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_org_permission(text) TO service_role;

-- can_view_employee: self, people.view in scope, or skip-level manager
CREATE OR REPLACE FUNCTION public.can_view_employee(_target_employee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT _target_employee_id = public.current_employee_id()
    OR public.can('people.view', _target_employee_id)
    OR public.can_override(_target_employee_id);
$$;

-- app_config: settings.manage
DROP POLICY IF EXISTS "app config readable by hr" ON public.app_config;
CREATE POLICY "app config readable by hr" ON public.app_config
  FOR SELECT TO authenticated
  USING (public.has_org_permission('settings.manage'));

-- approval_chain_stages: policies.manage
DROP POLICY IF EXISTS "chain stages managed by hr admin" ON public.approval_chain_stages;
CREATE POLICY "chain stages managed by hr admin" ON public.approval_chain_stages
  FOR ALL TO authenticated
  USING (public.has_org_permission('policies.manage'))
  WITH CHECK (public.has_org_permission('policies.manage'));

-- approval_chain_stages: policies.manage replaces hr term only
DROP POLICY IF EXISTS "chain stages readable by scoped roles" ON public.approval_chain_stages;
CREATE POLICY "chain stages readable by scoped roles" ON public.approval_chain_stages
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('policies.manage')
    OR has_role(auth.uid(), 'manager'::app_role)
    OR has_role(auth.uid(), 'team_lead'::app_role)
    OR (EXISTS (
      SELECT 1
      FROM approval_chains c
      WHERE ((c.id = approval_chain_stages.chain_id) AND ((c.team_id IS NULL) OR (c.team_id = current_employee_team_id()))))
    )
  );

-- approval_chains: policies.manage
DROP POLICY IF EXISTS "chains managed by hr admin" ON public.approval_chains;
CREATE POLICY "chains managed by hr admin" ON public.approval_chains
  FOR ALL TO authenticated
  USING (public.has_org_permission('policies.manage'))
  WITH CHECK (public.has_org_permission('policies.manage'));

-- approval_chains: policies.manage replaces hr term only
DROP POLICY IF EXISTS "chains readable by scoped roles" ON public.approval_chains;
CREATE POLICY "chains readable by scoped roles" ON public.approval_chains
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('policies.manage')
    OR has_role(auth.uid(), 'manager'::app_role)
    OR has_role(auth.uid(), 'team_lead'::app_role)
    OR (team_id IS NULL)
    OR (team_id = current_employee_team_id())
  );

-- attendance_codes: policies.manage
DROP POLICY IF EXISTS "codes managed by hr admin" ON public.attendance_codes;
CREATE POLICY "codes managed by hr admin" ON public.attendance_codes
  FOR ALL TO authenticated
  USING (public.has_org_permission('policies.manage'))
  WITH CHECK (public.has_org_permission('policies.manage'));

-- audit_logs: audit.view
DROP POLICY IF EXISTS "audit_logs readable by hr_admin" ON public.audit_logs;
CREATE POLICY "audit_logs readable by hr_admin" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_org_permission('audit.view'));

-- bulk_upload_batches: people.edit replaces hr term only
DROP POLICY IF EXISTS "batches readable by hr or uploader" ON public.bulk_upload_batches;
CREATE POLICY "batches readable by hr or uploader" ON public.bulk_upload_batches
  FOR SELECT TO authenticated
  USING (public.has_org_permission('people.edit') OR (uploaded_by = auth.uid()));

-- bulk_upload_rows: people.edit replaces hr term only
DROP POLICY IF EXISTS "batch rows readable by hr or uploader" ON public.bulk_upload_rows;
CREATE POLICY "batch rows readable by hr or uploader" ON public.bulk_upload_rows
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM bulk_upload_batches b
    WHERE ((b.id = bulk_upload_rows.batch_id) AND (public.has_org_permission('people.edit') OR (b.uploaded_by = auth.uid()))))
  );

-- clearance_checkpoints_catalog: people.offboard
DROP POLICY IF EXISTS "checkpoints catalog readable by hr admin" ON public.clearance_checkpoints_catalog;
CREATE POLICY "checkpoints catalog readable by hr admin" ON public.clearance_checkpoints_catalog
  FOR SELECT TO authenticated
  USING (public.has_org_permission('people.offboard'));

-- clearance_checkpoints_catalog: people.offboard (live has no WITH CHECK)
DROP POLICY IF EXISTS "checkpoints_catalog_hr_manage" ON public.clearance_checkpoints_catalog;
CREATE POLICY "checkpoints_catalog_hr_manage" ON public.clearance_checkpoints_catalog
  FOR ALL TO authenticated
  USING (public.has_org_permission('people.offboard'));

-- company_holidays: policies.manage
DROP POLICY IF EXISTS "company holidays writable by hr only" ON public.company_holidays;
CREATE POLICY "company holidays writable by hr only" ON public.company_holidays
  FOR ALL TO authenticated
  USING (public.has_org_permission('policies.manage'))
  WITH CHECK (public.has_org_permission('policies.manage'));

-- company_profile: settings.manage
DROP POLICY IF EXISTS "company profile writable by hr only" ON public.company_profile;
CREATE POLICY "company profile writable by hr only" ON public.company_profile
  FOR ALL TO authenticated
  USING (public.has_org_permission('settings.manage'))
  WITH CHECK (public.has_org_permission('settings.manage'));

-- cron_job_runs: system.health
DROP POLICY IF EXISTS "cron job runs viewable by hr only" ON public.cron_job_runs;
CREATE POLICY "cron job runs viewable by hr only" ON public.cron_job_runs
  FOR SELECT TO authenticated
  USING (public.has_org_permission('system.health'));

-- employee_salary_history: salary.edit
DROP POLICY IF EXISTS "salary history hr admin only" ON public.employee_salary_history;
CREATE POLICY "salary history hr admin only" ON public.employee_salary_history
  FOR ALL TO authenticated
  USING (public.has_org_permission('salary.edit'))
  WITH CHECK (public.has_org_permission('salary.edit'));

-- employee_tax_declarations: salary.view replaces admin term (live has no WITH CHECK)
DROP POLICY IF EXISTS "tax declarations editable by owner or admin" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations editable by owner or admin" ON public.employee_tax_declarations
  FOR ALL TO authenticated
  USING (public.has_org_permission('salary.view') OR ((employee_id = current_employee_id()) AND (status = ANY (ARRAY['draft'::text, 'submitted'::text]))));

-- employee_tax_declarations: salary.view replaces admin term
DROP POLICY IF EXISTS "tax declarations readable by owner or admin" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations readable by owner or admin" ON public.employee_tax_declarations
  FOR SELECT TO authenticated
  USING (public.has_org_permission('salary.view') OR (employee_id = current_employee_id()));

-- fnf_clearances: fnf.settle (live has no WITH CHECK)
DROP POLICY IF EXISTS "fnf_clearances_hr_manage" ON public.fnf_clearances;
CREATE POLICY "fnf_clearances_hr_manage" ON public.fnf_clearances
  FOR ALL TO authenticated
  USING (public.has_org_permission('fnf.settle'));

-- fnf_settings: fnf.settle
DROP POLICY IF EXISTS "fnf settings readable by hr admin" ON public.fnf_settings;
CREATE POLICY "fnf settings readable by hr admin" ON public.fnf_settings
  FOR SELECT TO authenticated
  USING (public.has_org_permission('fnf.settle'));

-- fnf_settings: fnf.settle (live has no WITH CHECK)
DROP POLICY IF EXISTS "fnf_settings_hr_manage" ON public.fnf_settings;
CREATE POLICY "fnf_settings_hr_manage" ON public.fnf_settings
  FOR ALL TO authenticated
  USING (public.has_org_permission('fnf.settle'));

-- fnf_settlements: fnf.settle (live has no WITH CHECK)
DROP POLICY IF EXISTS "fnf_settlements_hr_manage" ON public.fnf_settlements;
CREATE POLICY "fnf_settlements_hr_manage" ON public.fnf_settlements
  FOR ALL TO authenticated
  USING (public.has_org_permission('fnf.settle'));

-- gl_journal_entries: payroll.run replaces admin check
DROP POLICY IF EXISTS "gl journal entries readable by admin" ON public.gl_journal_entries;
CREATE POLICY "gl journal entries readable by admin" ON public.gl_journal_entries
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run'));

-- gl_journal_lines: payroll.run replaces admin check
DROP POLICY IF EXISTS "gl journal lines readable by admin" ON public.gl_journal_lines;
CREATE POLICY "gl journal lines readable by admin" ON public.gl_journal_lines
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run'));

-- leave_accrual_log: leave.balance.adjust
DROP POLICY IF EXISTS "leave accrual log viewable by hr" ON public.leave_accrual_log;
CREATE POLICY "leave accrual log viewable by hr" ON public.leave_accrual_log
  FOR SELECT TO authenticated
  USING (public.has_org_permission('leave.balance.adjust'));

-- leave_balances: leave.balance.adjust replaces hr term only
DROP POLICY IF EXISTS "leave balances readable by hr or owner" ON public.leave_balances;
CREATE POLICY "leave balances readable by hr or owner" ON public.leave_balances
  FOR SELECT TO authenticated
  USING (public.has_org_permission('leave.balance.adjust') OR (employee_id = current_employee_id()));

-- leave_balances: leave.balance.adjust
DROP POLICY IF EXISTS "leave balances writable by hr only" ON public.leave_balances;
CREATE POLICY "leave balances writable by hr only" ON public.leave_balances
  FOR ALL TO authenticated
  USING (public.has_org_permission('leave.balance.adjust'))
  WITH CHECK (public.has_org_permission('leave.balance.adjust'));

-- leave_rules: policies.manage replaces hr term only
DROP POLICY IF EXISTS "leave rules readable by scoped roles" ON public.leave_rules;
CREATE POLICY "leave rules readable by scoped roles" ON public.leave_rules
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('policies.manage')
    OR has_role(auth.uid(), 'manager'::app_role)
    OR has_role(auth.uid(), 'team_lead'::app_role)
    OR (team_id IS NULL)
    OR (team_id = current_employee_team_id())
  );

-- leave_rules: policies.manage
DROP POLICY IF EXISTS "leave rules writable by hr only" ON public.leave_rules;
CREATE POLICY "leave rules writable by hr only" ON public.leave_rules
  FOR ALL TO authenticated
  USING (public.has_org_permission('policies.manage'))
  WITH CHECK (public.has_org_permission('policies.manage'));

-- manager_teams: teams.manage
DROP POLICY IF EXISTS "manager teams managed by hr admin" ON public.manager_teams;
CREATE POLICY "manager teams managed by hr admin" ON public.manager_teams
  FOR ALL TO authenticated
  USING (public.has_org_permission('teams.manage'))
  WITH CHECK (public.has_org_permission('teams.manage'));

-- manager_teams: teams.manage replaces hr term only
DROP POLICY IF EXISTS "manager teams readable in scope" ON public.manager_teams;
CREATE POLICY "manager teams readable in scope" ON public.manager_teams
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('teams.manage')
    OR (manager_employee_id = current_employee_id())
    OR (EXISTS (
      SELECT 1
      FROM employees e
      WHERE (e.team_id = manager_teams.team_id)))
  );

-- notification_emails_sent: announcements.send replaces hr term only
DROP POLICY IF EXISTS "email log readable by hr or recipient" ON public.notification_emails_sent;
CREATE POLICY "email log readable by hr or recipient" ON public.notification_emails_sent
  FOR SELECT TO authenticated
  USING (public.has_org_permission('announcements.send') OR (EXISTS (
    SELECT 1
    FROM employees e
    WHERE ((e.id = notification_emails_sent.employee_id) AND (e.user_id = auth.uid())))));

-- notification_templates: settings.manage
DROP POLICY IF EXISTS "notification templates readable by hr admin" ON public.notification_templates;
CREATE POLICY "notification templates readable by hr admin" ON public.notification_templates
  FOR SELECT TO authenticated
  USING (public.has_org_permission('settings.manage'));

-- notification_templates: settings.manage
DROP POLICY IF EXISTS "notification templates writable by hr only" ON public.notification_templates;
CREATE POLICY "notification templates writable by hr only" ON public.notification_templates
  FOR ALL TO authenticated
  USING (public.has_org_permission('settings.manage'))
  WITH CHECK (public.has_org_permission('settings.manage'));

-- payout_batches: payroll.run (live has no WITH CHECK)
DROP POLICY IF EXISTS "payout batches manageable by finance and admin" ON public.payout_batches;
CREATE POLICY "payout batches manageable by finance and admin" ON public.payout_batches
  FOR ALL TO authenticated
  USING (public.has_org_permission('payroll.run'));

-- payout_batches: payroll.run replaces admin check
DROP POLICY IF EXISTS "payout batches viewable by finance and admin" ON public.payout_batches;
CREATE POLICY "payout batches viewable by finance and admin" ON public.payout_batches
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run'));

-- payout_transactions: payroll.run replaces admin check only
DROP POLICY IF EXISTS "payout transactions readable by admin or employee" ON public.payout_transactions;
CREATE POLICY "payout transactions readable by admin or employee" ON public.payout_transactions
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run') OR (employee_id = current_employee_id()));

-- payroll_run_overrides: payroll.run
DROP POLICY IF EXISTS "payroll overrides hr only" ON public.payroll_run_overrides;
CREATE POLICY "payroll overrides hr only" ON public.payroll_run_overrides
  FOR ALL TO authenticated
  USING (public.has_org_permission('payroll.run'))
  WITH CHECK (public.has_org_permission('payroll.run'));

-- payroll_runs: payroll.run
DROP POLICY IF EXISTS "payroll runs hr only" ON public.payroll_runs;
CREATE POLICY "payroll runs hr only" ON public.payroll_runs
  FOR ALL TO authenticated
  USING (public.has_org_permission('payroll.run'))
  WITH CHECK (public.has_org_permission('payroll.run'));

-- payroll_ytd_accumulators: salary.view replaces admin check only
DROP POLICY IF EXISTS "ytd accumulators readable in scope" ON public.payroll_ytd_accumulators;
CREATE POLICY "ytd accumulators readable in scope" ON public.payroll_ytd_accumulators
  FOR SELECT TO authenticated
  USING (public.has_org_permission('salary.view') OR (employee_id = current_employee_id()));

-- payslips: payroll.run replaces hr term only
DROP POLICY IF EXISTS "payslips readable by hr or owner when published" ON public.payslips;
CREATE POLICY "payslips readable by hr or owner when published" ON public.payslips
  FOR SELECT TO authenticated
  USING (public.has_org_permission('payroll.run') OR ((employee_id = current_employee_id()) AND run_is_published(payroll_run_id) AND alumni_access_active(employee_id)));

-- payslips: payroll.run
DROP POLICY IF EXISTS "payslips writable by hr" ON public.payslips;
CREATE POLICY "payslips writable by hr" ON public.payslips
  FOR ALL TO authenticated
  USING (public.has_org_permission('payroll.run'))
  WITH CHECK (public.has_org_permission('payroll.run'));

-- salary_rules: payroll.run
DROP POLICY IF EXISTS "salary rules hr only" ON public.salary_rules;
CREATE POLICY "salary rules hr only" ON public.salary_rules
  FOR ALL TO authenticated
  USING (public.has_org_permission('payroll.run'))
  WITH CHECK (public.has_org_permission('payroll.run'));

-- teams: teams.manage
DROP POLICY IF EXISTS "teams managed by hr admin" ON public.teams;
CREATE POLICY "teams managed by hr admin" ON public.teams
  FOR ALL TO authenticated
  USING (public.has_org_permission('teams.manage'))
  WITH CHECK (public.has_org_permission('teams.manage'));

-- teams: teams.manage replaces hr term only
DROP POLICY IF EXISTS "teams readable in scope" ON public.teams;
CREATE POLICY "teams readable in scope" ON public.teams
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('teams.manage')
    OR (lead_employee_id = current_employee_id())
    OR (EXISTS (
      SELECT 1
      FROM manager_teams mt
      WHERE ((mt.team_id = teams.id) AND (mt.manager_employee_id = current_employee_id()))))
    OR (EXISTS (
      SELECT 1
      FROM employees e
      WHERE ((e.team_id = teams.id) AND can_view_employee(e.id))))
  );

-- user_roles: roles.assign
DROP POLICY IF EXISTS "roles managed by hr admin" ON public.user_roles;
CREATE POLICY "roles managed by hr admin" ON public.user_roles
  FOR ALL TO authenticated
  USING (public.has_org_permission('roles.assign'))
  WITH CHECK (public.has_org_permission('roles.assign'));

-- user_roles: roles.assign replaces hr term only
DROP POLICY IF EXISTS "roles readable by self or hr_admin" ON public.user_roles;
CREATE POLICY "roles readable by self or hr_admin" ON public.user_roles
  FOR SELECT TO authenticated
  USING ((user_id = auth.uid()) OR public.has_org_permission('roles.assign'));

-- work_patterns: worktime.view replaces admin check only
DROP POLICY IF EXISTS "work patterns readable in scope" ON public.work_patterns;
CREATE POLICY "work patterns readable in scope" ON public.work_patterns
  FOR SELECT TO authenticated
  USING (public.has_org_permission('worktime.view') OR can_view_employee(employee_id));

-- work_session_corrections: worktime.view replaces admin check only
DROP POLICY IF EXISTS "work session corrections readable by involved" ON public.work_session_corrections;
CREATE POLICY "work session corrections readable by involved" ON public.work_session_corrections
  FOR SELECT TO authenticated
  USING (public.has_org_permission('worktime.view') OR (requested_by = current_employee_id()) OR (approver_id = current_employee_id()) OR (EXISTS (
    SELECT 1
    FROM work_sessions s
    WHERE ((s.id = work_session_corrections.session_id) AND can_view_employee(s.employee_id)))));

-- work_shift_settings: policies.manage
DROP POLICY IF EXISTS "HR admins manage shift settings" ON public.work_shift_settings;
CREATE POLICY "HR admins manage shift settings" ON public.work_shift_settings
  FOR ALL TO authenticated
  USING (public.has_org_permission('policies.manage'))
  WITH CHECK (public.has_org_permission('policies.manage'));
