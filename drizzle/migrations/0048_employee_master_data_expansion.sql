-- -----------------------------------------------------------------------------
-- 0048. Employee Master Data Expansion (Demographics, Classification, Tax Regime)
-- -----------------------------------------------------------------------------

-- 1. Demographics & Address
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS dob DATE DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS gender TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS emergency_contact_name TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS current_address TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS permanent_address TEXT DEFAULT NULL;

-- 2. Employment Classification & Pay Frequency
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS classification TEXT NOT NULL DEFAULT 'full_time',
  ADD COLUMN IF NOT EXISTS pay_frequency TEXT NOT NULL DEFAULT 'monthly';

-- 3. Tax Regime Election & Window
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS tax_regime TEXT NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS tax_regime_declared_at TIMESTAMPTZ DEFAULT now();

-- 4. Soft Deletion & Archival State
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT false;

-- 5. Add validation constraints safely via DO block
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_classification'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_classification
      CHECK (classification IN ('full_time', 'part_time', 'contractor', 'intern', 'hourly'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_tax_regime'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_tax_regime
      CHECK (tax_regime IN ('new', 'old'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_pan_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_pan_format
      CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_ifsc_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_ifsc_format
      CHECK (bank_ifsc IS NULL OR bank_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_uan_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_uan_format
      CHECK (uan IS NULL OR uan ~ '^[0-9]{12}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_employee_esi_format'
  ) THEN
    ALTER TABLE public.employees
      ADD CONSTRAINT chk_employee_esi_format
      CHECK (esi_number IS NULL OR esi_number ~ '^[0-9]{17}$');
  END IF;
END $$;

-- 5b. Unique Tax ID Indexes (per active/unarchived employee)
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_pan_unique
  ON public.employees (pan)
  WHERE pan IS NOT NULL AND is_archived = false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_uan_unique
  ON public.employees (uan)
  WHERE uan IS NOT NULL AND is_archived = false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_esi_unique
  ON public.employees (esi_number)
  WHERE esi_number IS NOT NULL AND is_archived = false;

-- 6. Historical Salary Tracking Table
CREATE TABLE IF NOT EXISTS public.employee_salary_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  effective_to DATE DEFAULT NULL,
  base_salary NUMERIC NOT NULL CHECK (base_salary >= 0),
  reason TEXT NOT NULL DEFAULT 'Annual Revision',
  revised_by UUID REFERENCES public.employees(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_employee_salary_history_employee_dates
  ON public.employee_salary_history (employee_id, effective_from);

-- Enable RLS on salary history
ALTER TABLE public.employee_salary_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "salary history hr admin only" ON public.employee_salary_history;
CREATE POLICY "salary history hr admin only" ON public.employee_salary_history
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));

GRANT ALL ON public.employee_salary_history TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.employee_salary_history TO authenticated;
