-- 0012_operational_readiness.sql
-- 1. Employee Lifecycle & Statutory Identity Numbers -----------------------------
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS exit_date date,
  ADD COLUMN IF NOT EXISTS pan text,
  ADD COLUMN IF NOT EXISTS uan text,
  ADD COLUMN IF NOT EXISTS esi_number text,
  ADD COLUMN IF NOT EXISTS is_pf_eligible boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pf_capped boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_esi_eligible boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS monthly_tds numeric(12,2) NOT NULL DEFAULT 0;

GRANT SELECT (id, user_id, name, email, team_id, join_date, exit_date, active, created_at, status, first_login_at, pan, uan, esi_number, is_pf_eligible, pf_capped, is_esi_eligible, monthly_tds)
  ON public.employees TO authenticated;
GRANT UPDATE (name, email, team_id, join_date, exit_date, active, status, pan, uan, esi_number, is_pf_eligible, pf_capped, is_esi_eligible, monthly_tds)
  ON public.employees TO authenticated;

-- 2. Statutory Salary Rules ------------------------------------------------------
ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS basic_percentage numeric(5,2) NOT NULL DEFAULT 50.00,
  ADD COLUMN IF NOT EXISTS pt_amount numeric(12,2) NOT NULL DEFAULT 200.00,
  ADD COLUMN IF NOT EXISTS pt_threshold_gross numeric(12,2) NOT NULL DEFAULT 15000.00,
  ADD COLUMN IF NOT EXISTS max_cl_carry_forward numeric(5,2) NOT NULL DEFAULT 3.00;

-- 3. Itemized Payslip Line Items & Snapshotted Identifiers -----------------------
ALTER TABLE public.payslips
  ADD COLUMN IF NOT EXISTS pan text,
  ADD COLUMN IF NOT EXISTS uan text,
  ADD COLUMN IF NOT EXISTS esi_number text,
  ADD COLUMN IF NOT EXISTS deduction_pf numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_esi numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_pt numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_tds numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_other numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_deductions numeric(12,2) NOT NULL DEFAULT 0;

-- 4. Central Company Holidays ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.company_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL UNIQUE,
  name text NOT NULL,
  is_optional boolean NOT NULL DEFAULT false,
  year integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS company_holidays_date_idx ON public.company_holidays (date);
CREATE INDEX IF NOT EXISTS company_holidays_year_idx ON public.company_holidays (year);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_holidays TO authenticated;
GRANT ALL ON public.company_holidays TO service_role;
ALTER TABLE public.company_holidays ENABLE ROW LEVEL SECURITY;

CREATE POLICY "company holidays readable by all authenticated" ON public.company_holidays
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "company holidays writable by hr only" ON public.company_holidays
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 5. Automation Job Execution Audit Log ------------------------------------------
CREATE TABLE IF NOT EXISTS public.cron_job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  status text NOT NULL DEFAULT 'running',
  items_processed integer DEFAULT 0,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cron_job_runs_job_name_idx ON public.cron_job_runs (job_name, started_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.cron_job_runs TO authenticated;
GRANT ALL ON public.cron_job_runs TO service_role;
ALTER TABLE public.cron_job_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "cron job runs viewable by hr only" ON public.cron_job_runs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'));

-- 6. Cumulative Leave Balances ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  year integer NOT NULL,
  accrued_days numeric(5,2) NOT NULL DEFAULT 0,
  used_days numeric(5,2) NOT NULL DEFAULT 0,
  carried_forward_days numeric(5,2) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, year)
);

CREATE INDEX IF NOT EXISTS leave_balances_employee_year_idx ON public.leave_balances (employee_id, year);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.leave_balances TO authenticated;
GRANT ALL ON public.leave_balances TO service_role;
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;

CREATE POLICY "leave balances readable by hr or owner" ON public.leave_balances
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR employee_id = public.current_employee_id()
  );

CREATE POLICY "leave balances writable by hr only" ON public.leave_balances
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 7. Database-Level Post-Publish Immutability Triggers ---------------------------
CREATE OR REPLACE FUNCTION public.prevent_published_payroll_run_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'published' THEN
      RAISE EXCEPTION 'Cannot delete a published payroll run.';
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'published' THEN
      RAISE EXCEPTION 'Cannot modify a published payroll run.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_runs_immutable ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_immutable
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_published_payroll_run_mutation();

CREATE OR REPLACE FUNCTION public.prevent_published_payslip_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.run_is_published(OLD.payroll_run_id) THEN
      RAISE EXCEPTION 'Cannot delete payslips belonging to a published payroll run.';
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF public.run_is_published(OLD.payroll_run_id) THEN
      IF (OLD.pdf_url IS NULL OR OLD.pdf_url = '') AND NEW.pdf_url IS NOT NULL THEN
        -- allow updating pdf_url during finalization/publication step
        NULL;
      ELSE
        RAISE EXCEPTION 'Cannot modify payslips belonging to a published payroll run.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payslips_immutable ON public.payslips;
CREATE TRIGGER trg_payslips_immutable
  BEFORE UPDATE OR DELETE ON public.payslips
  FOR EACH ROW EXECUTE FUNCTION public.prevent_published_payslip_mutation();
