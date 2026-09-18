-- 1. Performance indexes (files 0027/0028 were journalled but never reached the database)
CREATE INDEX IF NOT EXISTS idx_leave_requests_emp_date ON public.leave_requests (employee_id, date);
CREATE INDEX IF NOT EXISTS idx_leave_requests_visible_status ON public.leave_requests (visible_status, date);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status_stage ON public.leave_requests (status, current_stage);
CREATE INDEX IF NOT EXISTS idx_attendance_entries_leave_request ON public.attendance_entries (leave_request_id) WHERE leave_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attendance_entries_date_approval ON public.attendance_entries (date, approval_state);
CREATE INDEX IF NOT EXISTS idx_attendance_entries_emp_date ON public.attendance_entries (employee_id, date);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_status_dates ON public.payroll_runs (status, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_payroll_run_overrides_run_id ON public.payroll_run_overrides (payroll_run_id);
CREATE INDEX IF NOT EXISTS idx_work_sessions_employee_date ON public.work_sessions (employee_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_work_breaks_session ON public.work_breaks (session_id);
CREATE INDEX IF NOT EXISTS idx_payslips_run ON public.payslips (payroll_run_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications (user_id, read_at, created_at DESC);

-- 2. Persistent audit log (file 0030 was never applied)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created ON public.audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id);
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "audit_logs readable by hr_admin" ON public.audit_logs;
CREATE POLICY "audit_logs readable by hr_admin"
  ON public.audit_logs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'));

-- 3. Column-level lockdown of salary/statutory PII on employees.
-- A table-level GRANT cannot be narrowed by a column-level REVOKE, so the
-- table grant is withdrawn and re-issued column by column.
REVOKE ALL ON public.employees FROM anon;
REVOKE SELECT, INSERT, UPDATE ON public.employees FROM authenticated;
GRANT SELECT (
  id, user_id, name, email, team_id, join_date, active, created_at, status,
  first_login_at, phone_number, employee_code, reporting_manager_id,
  skip_level_manager_id, hr_contact_id, exit_date, is_pf_eligible, pf_capped,
  is_esi_eligible, offboarding_status, resignation_date, last_working_day,
  notice_period_days, exit_reason, shift_start_time, shift_end_time
) ON public.employees TO authenticated;
GRANT INSERT (
  user_id, name, email, team_id, join_date, active, status, phone_number,
  employee_code, reporting_manager_id, skip_level_manager_id, hr_contact_id,
  exit_date, is_pf_eligible, pf_capped, is_esi_eligible, offboarding_status,
  resignation_date, last_working_day, notice_period_days, exit_reason,
  shift_start_time, shift_end_time
) ON public.employees TO authenticated;
GRANT UPDATE (
  name, email, team_id, join_date, active, status, first_login_at,
  phone_number, employee_code, reporting_manager_id, skip_level_manager_id,
  hr_contact_id, exit_date, is_pf_eligible, pf_capped, is_esi_eligible,
  offboarding_status, resignation_date, last_working_day, notice_period_days,
  exit_reason, shift_start_time, shift_end_time
) ON public.employees TO authenticated;
GRANT ALL ON public.employees TO service_role;