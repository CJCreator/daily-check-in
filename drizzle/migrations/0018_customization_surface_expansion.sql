-- 0018_customization_surface_expansion.sql
-- Enables comprehensive self-service customization for HR/Admin:
-- 1. company_profile (legal identity, letterhead, payslip template, display aliases)
-- 2. salary_rules expansion (sparse inheritance, statutory rates, week-off pattern)
-- 3. attendance_codes expansion (payroll_treatment classification)
-- 4. leave_rules & multi-code leave_balances
-- 5. notification_templates library
-- 6. company_holidays payroll deletion guardrail

-- -----------------------------------------------------------------------------
-- 1. Company Profile (singleton table id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.company_profile (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  legal_name TEXT NOT NULL DEFAULT 'Acme Corporation',
  brand_name TEXT,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  state TEXT,
  pincode TEXT,
  cin TEXT,
  gstin TEXT,
  pan TEXT,
  signatory_name TEXT,
  signatory_designation TEXT,
  logo_url TEXT,
  payslip_title TEXT NOT NULL DEFAULT 'PAYSLIP',
  other_deductions_label TEXT NOT NULL DEFAULT 'Other deductions',
  payslip_disclaimer TEXT DEFAULT 'This is a computer-generated document and does not require a physical signature.',
  show_late_arrivals BOOLEAN NOT NULL DEFAULT true,
  show_comp_off BOOLEAN NOT NULL DEFAULT true,
  display_aliases JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.company_profile (id, legal_name) VALUES (1, 'Acme Corporation')
ON CONFLICT (id) DO NOTHING;

GRANT SELECT ON public.company_profile TO authenticated;
GRANT ALL ON public.company_profile TO service_role;
ALTER TABLE public.company_profile ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "company profile readable by all authenticated" ON public.company_profile;
CREATE POLICY "company profile readable by all authenticated" ON public.company_profile
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "company profile writable by hr only" ON public.company_profile;
CREATE POLICY "company profile writable by hr only" ON public.company_profile
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'hr_admin')) WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- -----------------------------------------------------------------------------
-- 2. Salary Rules Expansion (sparse inheritance, statutory parameters, week-offs)
-- -----------------------------------------------------------------------------
ALTER TABLE public.salary_rules
  ALTER COLUMN standard_days_per_period DROP NOT NULL,
  ALTER COLUMN cl_monthly_allowance DROP NOT NULL,
  ALTER COLUMN late_arrivals_per_lop DROP NOT NULL,
  ALTER COLUMN basic_percentage DROP NOT NULL,
  ALTER COLUMN pt_amount DROP NOT NULL,
  ALTER COLUMN pt_threshold_gross DROP NOT NULL,
  ALTER COLUMN max_cl_carry_forward DROP NOT NULL;

ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS pf_rate_percentage NUMERIC DEFAULT 12.0,
  ADD COLUMN IF NOT EXISTS pf_wage_ceiling NUMERIC DEFAULT 15000,
  ADD COLUMN IF NOT EXISTS esi_rate_percentage NUMERIC DEFAULT 0.75,
  ADD COLUMN IF NOT EXISTS esi_wage_ceiling NUMERIC DEFAULT 21000,
  ADD COLUMN IF NOT EXISTS week_off_pattern TEXT DEFAULT 'five_day',
  ADD COLUMN IF NOT EXISTS custom_week_off_days INTEGER[] DEFAULT ARRAY[0, 6];

UPDATE public.salary_rules
SET
  pf_rate_percentage = COALESCE(pf_rate_percentage, 12.0),
  pf_wage_ceiling = COALESCE(pf_wage_ceiling, 15000),
  esi_rate_percentage = COALESCE(esi_rate_percentage, 0.75),
  esi_wage_ceiling = COALESCE(esi_wage_ceiling, 21000),
  week_off_pattern = COALESCE(week_off_pattern, 'five_day'),
  custom_week_off_days = COALESCE(custom_week_off_days, ARRAY[0, 6])
WHERE team_id IS NULL;

-- -----------------------------------------------------------------------------
-- 3. Attendance Codes Payroll Treatment
-- -----------------------------------------------------------------------------
ALTER TABLE public.attendance_codes
  ADD COLUMN IF NOT EXISTS payroll_treatment TEXT NOT NULL DEFAULT 'paid_working';

UPDATE public.attendance_codes SET payroll_treatment = 'paid_working' WHERE short_code IN ('P', 'WFH', 'OD', 'LA');
UPDATE public.attendance_codes SET payroll_treatment = 'paid_non_working' WHERE short_code IN ('WO', 'PH');
UPDATE public.attendance_codes SET payroll_treatment = 'leave_deduction' WHERE short_code IN ('CL', 'HCL', 'CCL');

-- -----------------------------------------------------------------------------
-- 4. Generalized Leave Rules & Multi-Code Leave Balances
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leave_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code_id UUID NOT NULL REFERENCES public.attendance_codes(id) ON DELETE CASCADE,
  team_id UUID REFERENCES public.teams(id) ON DELETE CASCADE,
  monthly_allowance NUMERIC NOT NULL DEFAULT 0,
  annual_quota NUMERIC,
  max_carry_forward NUMERIC NOT NULL DEFAULT 0,
  requires_balance_check BOOLEAN NOT NULL DEFAULT true,
  policy_warning_threshold NUMERIC,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS leave_rules_org_code_idx ON public.leave_rules (code_id) WHERE team_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS leave_rules_team_code_idx ON public.leave_rules (code_id, team_id) WHERE team_id IS NOT NULL;

GRANT SELECT ON public.leave_rules TO authenticated;
GRANT ALL ON public.leave_rules TO service_role;
ALTER TABLE public.leave_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leave rules readable by all authenticated" ON public.leave_rules;
CREATE POLICY "leave rules readable by all authenticated" ON public.leave_rules
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "leave rules writable by hr only" ON public.leave_rules;
CREATE POLICY "leave rules writable by hr only" ON public.leave_rules
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'hr_admin')) WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

-- Seed default leave rule for CL
INSERT INTO public.leave_rules (code_id, monthly_allowance, max_carry_forward, requires_balance_check)
SELECT id, 1, 3, true FROM public.attendance_codes WHERE short_code = 'CL'
ON CONFLICT DO NOTHING;

-- Multi-Code Leave Balances
ALTER TABLE public.leave_balances
  ADD COLUMN IF NOT EXISTS code_id UUID REFERENCES public.attendance_codes(id) ON DELETE CASCADE;

UPDATE public.leave_balances
SET code_id = (SELECT id FROM public.attendance_codes WHERE short_code = 'CL' LIMIT 1)
WHERE code_id IS NULL;

-- -----------------------------------------------------------------------------
-- 5. Reusable Notification Templates Library
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  template_type TEXT NOT NULL DEFAULT 'announcement',
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT ON public.notification_templates TO authenticated;
GRANT ALL ON public.notification_templates TO service_role;
ALTER TABLE public.notification_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notification templates readable by all authenticated" ON public.notification_templates;
CREATE POLICY "notification templates readable by all authenticated" ON public.notification_templates
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "notification templates writable by hr only" ON public.notification_templates;
CREATE POLICY "notification templates writable by hr only" ON public.notification_templates
  FOR ALL TO authenticated USING (public.has_role(auth.uid(), 'hr_admin')) WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

INSERT INTO public.notification_templates (title, template_type, subject, body) VALUES
  ('Welcome Invitation', 'welcome', 'Welcome to {{company_name}} — Set Up Your Account', 'Hi {{employee_name}},\n\nWelcome to {{company_name}}! Please set up your account using the secure link below:\n\n{{invite_url}}\n\nBest regards,\nPeople Operations'),
  ('Monthly Attendance Regularization', 'announcement', 'Monthly Attendance Cutoff Reminder', 'Please ensure all your check-ins and pending leave requests are submitted and approved before the monthly payroll cutoff.'),
  ('Upcoming Public Holiday', 'announcement', 'Office Holiday Notice', 'Please note that the office will be closed on the upcoming company holiday. Enjoy your time off!')
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- 6. Holiday Deletion Guardrail Trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_company_holiday_payroll_lock()
RETURNS TRIGGER AS $$
DECLARE
  v_run_count INT;
BEGIN
  SELECT COUNT(*) INTO v_run_count
  FROM public.payroll_runs
  WHERE OLD.date >= period_start AND OLD.date <= period_end;

  IF v_run_count > 0 THEN
    RAISE EXCEPTION 'Cannot delete or alter holiday on % because a payroll run covers this period. Delete or finalize the payroll run first.', OLD.date;
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS company_holidays_payroll_guard ON public.company_holidays;
CREATE TRIGGER company_holidays_payroll_guard
  BEFORE DELETE OR UPDATE OF date ON public.company_holidays
  FOR EACH ROW EXECUTE FUNCTION public.check_company_holiday_payroll_lock();
