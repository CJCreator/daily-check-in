-- -----------------------------------------------------------------------------
-- 0046. Payroll Customization Parameters (cutoff, divisor, HRA, PT slabs)
-- -----------------------------------------------------------------------------

ALTER TABLE public.salary_rules
  ADD COLUMN IF NOT EXISTS payroll_cutoff_day INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pay_divisor_strategy TEXT DEFAULT 'fixed_standard_days',
  ADD COLUMN IF NOT EXISTS hra_percentage NUMERIC DEFAULT 40,
  ADD COLUMN IF NOT EXISTS pt_slabs JSONB DEFAULT NULL;

UPDATE public.salary_rules
SET
  payroll_cutoff_day = COALESCE(payroll_cutoff_day, 0),
  pay_divisor_strategy = COALESCE(pay_divisor_strategy, 'fixed_standard_days'),
  hra_percentage = COALESCE(hra_percentage, 40)
WHERE team_id IS NULL;
