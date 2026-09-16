ALTER TABLE public.payroll_run_overrides
  ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES public.employees(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'leave_request';

ALTER TABLE public.payroll_run_overrides ALTER COLUMN leave_request_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_run_overrides_run_leave_uq
  ON public.payroll_run_overrides (payroll_run_id, leave_request_id)
  WHERE leave_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_run_overrides_run_employee_uq
  ON public.payroll_run_overrides (payroll_run_id, employee_id)
  WHERE employee_id IS NOT NULL AND leave_request_id IS NULL;