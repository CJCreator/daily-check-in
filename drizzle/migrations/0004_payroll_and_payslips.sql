-- 1. sensitive base salary on employees (column-level privileges) --------------
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS base_salary numeric(12,2);

REVOKE SELECT, INSERT, UPDATE ON public.employees FROM authenticated;
GRANT SELECT (id, user_id, name, email, team_id, join_date, active, created_at, status, first_login_at)
  ON public.employees TO authenticated;
GRANT UPDATE (name, email, team_id, join_date, active, status)
  ON public.employees TO authenticated;
GRANT INSERT (id, user_id, name, email, team_id, join_date, active, status)
  ON public.employees TO authenticated;
GRANT DELETE ON public.employees TO authenticated;
GRANT ALL ON public.employees TO service_role;

-- 2. salary rules ---------------------------------------------------------------
CREATE TABLE public.salary_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid REFERENCES public.teams(id) ON DELETE CASCADE,
  standard_days_per_period numeric(5,2) NOT NULL DEFAULT 30,
  cl_monthly_allowance numeric(5,2) NOT NULL DEFAULT 1,
  late_arrivals_per_lop integer NOT NULL DEFAULT 4,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT salary_rules_positive CHECK (
    standard_days_per_period > 0 AND cl_monthly_allowance >= 0 AND late_arrivals_per_lop > 0
  )
);
CREATE UNIQUE INDEX salary_rules_team_unique ON public.salary_rules (team_id) WHERE team_id IS NOT NULL;
CREATE UNIQUE INDEX salary_rules_org_unique ON public.salary_rules ((true)) WHERE team_id IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.salary_rules TO authenticated;
GRANT ALL ON public.salary_rules TO service_role;
ALTER TABLE public.salary_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY "salary rules hr only" ON public.salary_rules FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin')) WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

CREATE TRIGGER salary_rules_touch BEFORE UPDATE ON public.salary_rules
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 3. payroll runs ---------------------------------------------------------------
CREATE TABLE public.payroll_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start date NOT NULL,
  period_end date NOT NULL,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft',
  rule_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finalized_at timestamptz,
  published_at timestamptz,
  CONSTRAINT payroll_runs_status_check CHECK (status IN ('draft','finalized','published'))
);
CREATE INDEX payroll_runs_period_idx ON public.payroll_runs (period_start DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payroll_runs TO authenticated;
GRANT ALL ON public.payroll_runs TO service_role;
ALTER TABLE public.payroll_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "payroll runs hr only" ON public.payroll_runs FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin')) WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 4. forced loss-of-pay overrides -----------------------------------------------
CREATE TABLE public.payroll_run_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id uuid NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  leave_request_id uuid NOT NULL REFERENCES public.leave_requests(id) ON DELETE CASCADE,
  overridden_by uuid REFERENCES public.employees(id) ON DELETE SET NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payroll_run_id, leave_request_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payroll_run_overrides TO authenticated;
GRANT ALL ON public.payroll_run_overrides TO service_role;
ALTER TABLE public.payroll_run_overrides ENABLE ROW LEVEL SECURITY;
CREATE POLICY "payroll overrides hr only" ON public.payroll_run_overrides FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin')) WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 5. payslips -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_is_published(_run_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.id = _run_id AND r.status = 'published');
$$;

CREATE TABLE public.payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id uuid NOT NULL REFERENCES public.payroll_runs(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_name text NOT NULL DEFAULT '',
  period_start date NOT NULL,
  period_end date NOT NULL,
  present_days numeric(6,2) NOT NULL DEFAULT 0,
  paid_holidays numeric(6,2) NOT NULL DEFAULT 0,
  week_offs numeric(6,2) NOT NULL DEFAULT 0,
  on_duty_wfh_days numeric(6,2) NOT NULL DEFAULT 0,
  comp_off_days numeric(6,2) NOT NULL DEFAULT 0,
  casual_leave_days numeric(6,2) NOT NULL DEFAULT 0,
  late_arrivals numeric(6,2) NOT NULL DEFAULT 0,
  loss_of_pay_days numeric(6,2) NOT NULL DEFAULT 0,
  payable_days numeric(6,2) NOT NULL DEFAULT 0,
  base_salary numeric(12,2) NOT NULL DEFAULT 0,
  gross_pay numeric(12,2) NOT NULL DEFAULT 0,
  deductions numeric(12,2) NOT NULL DEFAULT 0,
  net_pay numeric(12,2) NOT NULL DEFAULT 0,
  pdf_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payroll_run_id, employee_id)
);
CREATE INDEX payslips_employee_idx ON public.payslips (employee_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payslips TO authenticated;
GRANT ALL ON public.payslips TO service_role;
ALTER TABLE public.payslips ENABLE ROW LEVEL SECURITY;

CREATE POLICY "payslips readable by hr or owner when published" ON public.payslips
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr_admin')
    OR (employee_id = public.current_employee_id() AND public.run_is_published(payroll_run_id))
  );
CREATE POLICY "payslips writable by hr" ON public.payslips
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- 6. org default salary rule -----------------------------------------------------
INSERT INTO public.salary_rules (team_id, standard_days_per_period, cl_monthly_allowance, late_arrivals_per_lop)
VALUES (NULL, 30, 1, 4);
