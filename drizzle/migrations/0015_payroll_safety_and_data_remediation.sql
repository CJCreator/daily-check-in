-- Migration 0015: Remediate leave/attendance collision data and expand payroll run overrides

-- 1. Remediate 15 Sep 2026 Casual Leave request collision
UPDATE public.attendance_entries ae
SET code_id = lr.code_id,
    leave_request_id = lr.id,
    approval_state = 'approved'
FROM public.leave_requests lr
WHERE ae.employee_id = lr.employee_id
  AND ae.date = lr.date
  AND lr.date = '2026-09-15'
  AND lr.status = 'approved'
  AND (ae.leave_request_id IS NULL OR ae.code_id != lr.code_id);

-- 2. Expand payroll_run_overrides to support salary blockers (unpaid / zero salary authorization)
ALTER TABLE public.payroll_run_overrides ALTER COLUMN leave_request_id DROP NOT NULL;
ALTER TABLE public.payroll_run_overrides ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES public.employees(id) ON DELETE CASCADE;
ALTER TABLE public.payroll_run_overrides ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'leave_request';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payroll_run_overrides_payroll_run_id_leave_request_id_key'
  ) THEN
    ALTER TABLE public.payroll_run_overrides DROP CONSTRAINT payroll_run_overrides_payroll_run_id_leave_request_id_key;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_run_overrides_leave_idx
  ON public.payroll_run_overrides(payroll_run_id, leave_request_id)
  WHERE leave_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_run_overrides_emp_idx
  ON public.payroll_run_overrides(payroll_run_id, employee_id, kind)
  WHERE employee_id IS NOT NULL;
