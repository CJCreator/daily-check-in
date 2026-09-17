-- Performance Optimization Indexes
-- Optimize frequent filter and join access patterns across attendance, leave requests, payroll, and work sessions

CREATE INDEX IF NOT EXISTS idx_leave_requests_emp_date
  ON public.leave_requests (employee_id, date);

CREATE INDEX IF NOT EXISTS idx_leave_requests_visible_status
  ON public.leave_requests (visible_status, date);

CREATE INDEX IF NOT EXISTS idx_leave_requests_status_stage
  ON public.leave_requests (status, current_stage);

CREATE INDEX IF NOT EXISTS idx_attendance_entries_leave_request
  ON public.attendance_entries (leave_request_id)
  WHERE leave_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_entries_date_approval
  ON public.attendance_entries (date, approval_state);

CREATE INDEX IF NOT EXISTS idx_payroll_runs_status_dates
  ON public.payroll_runs (status, period_start, period_end);

CREATE INDEX IF NOT EXISTS idx_payroll_run_overrides_run_id
  ON public.payroll_run_overrides (payroll_run_id);

CREATE INDEX IF NOT EXISTS idx_work_sessions_employee_date
  ON public.work_sessions (employee_id, date DESC);
