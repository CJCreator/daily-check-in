-- Employees: statutory identifiers, eligibility flags, offboarding date
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS exit_date date,
  ADD COLUMN IF NOT EXISTS pan text,
  ADD COLUMN IF NOT EXISTS uan text,
  ADD COLUMN IF NOT EXISTS esi_number text,
  ADD COLUMN IF NOT EXISTS is_pf_eligible boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pf_capped boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_esi_eligible boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS monthly_tds numeric NOT NULL DEFAULT 0;

-- Salary rules: statutory parameters
ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS basic_percentage numeric NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS pt_amount numeric NOT NULL DEFAULT 200,
  ADD COLUMN IF NOT EXISTS pt_threshold_gross numeric NOT NULL DEFAULT 15000,
  ADD COLUMN IF NOT EXISTS max_cl_carry_forward numeric NOT NULL DEFAULT 3;

-- Payslips: statutory breakdown
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS pan text,
  ADD COLUMN IF NOT EXISTS uan text,
  ADD COLUMN IF NOT EXISTS esi_number text,
  ADD COLUMN IF NOT EXISTS basic_wage numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_pf numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_esi numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_pt numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_tds numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_other numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_deductions numeric NOT NULL DEFAULT 0;

-- Company holiday calendar
CREATE TABLE IF NOT EXISTS public.company_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL UNIQUE,
  name text NOT NULL,
  is_optional boolean NOT NULL DEFAULT false,
  year integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.company_holidays TO authenticated;
GRANT ALL ON public.company_holidays TO service_role;
ALTER TABLE public.company_holidays ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Signed-in users read holidays" ON public.company_holidays;
CREATE POLICY "Signed-in users read holidays" ON public.company_holidays
  FOR SELECT TO authenticated USING (true);

-- Cumulative leave balances
CREATE TABLE IF NOT EXISTS public.leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  year integer NOT NULL,
  carried_forward_days numeric NOT NULL DEFAULT 0,
  accrued_days numeric NOT NULL DEFAULT 0,
  used_days numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, year)
);
GRANT SELECT ON public.leave_balances TO authenticated;
GRANT ALL ON public.leave_balances TO service_role;
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Visible leave balances" ON public.leave_balances;
CREATE POLICY "Visible leave balances" ON public.leave_balances
  FOR SELECT TO authenticated USING (public.can_view_employee(employee_id));

-- Scheduled job run log
CREATE TABLE IF NOT EXISTS public.cron_job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name text NOT NULL,
  status text NOT NULL,
  items_processed integer NOT NULL DEFAULT 0,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  finished_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.cron_job_runs TO authenticated;
GRANT ALL ON public.cron_job_runs TO service_role;
ALTER TABLE public.cron_job_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read cron runs" ON public.cron_job_runs;
CREATE POLICY "Admins read cron runs" ON public.cron_job_runs
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'hr_admin'));