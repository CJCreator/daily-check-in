-- -----------------------------------------------------------------------------
-- 0050. Income Tax (Section 192), TDS Declarations & Form 16 Infrastructure
-- -----------------------------------------------------------------------------

-- 1. Company Profile: Add Employer TAN for Form 16 / TDS Compliance
ALTER TABLE public.company_profile
  ADD COLUMN IF NOT EXISTS tan TEXT DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'company_profile_tan_format'
  ) THEN
    ALTER TABLE public.company_profile
      ADD CONSTRAINT company_profile_tan_format
      CHECK (tan IS NULL OR tan ~ '^[A-Z]{4}[0-9]{5}[A-Z]{1}$');
  END IF;
END $$;

-- 2. Employee Tax Declarations (Section 10, Chapter VI-A, Regime Choice)
CREATE TABLE IF NOT EXISTS public.employee_tax_declarations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  financial_year TEXT NOT NULL,
  regime TEXT NOT NULL DEFAULT 'new' CHECK (regime IN ('old', 'new')),
  section_80c NUMERIC NOT NULL DEFAULT 0 CHECK (section_80c >= 0 AND section_80c <= 150000),
  section_80d NUMERIC NOT NULL DEFAULT 0 CHECK (section_80d >= 0 AND section_80d <= 100000),
  section_80ccd_1b NUMERIC NOT NULL DEFAULT 0 CHECK (section_80ccd_1b >= 0 AND section_80ccd_1b <= 50000),
  section_80e NUMERIC NOT NULL DEFAULT 0 CHECK (section_80e >= 0),
  section_80g NUMERIC NOT NULL DEFAULT 0 CHECK (section_80g >= 0),
  section_80tta NUMERIC NOT NULL DEFAULT 0 CHECK (section_80tta >= 0 AND section_80tta <= 10000),
  section_24b NUMERIC NOT NULL DEFAULT 0 CHECK (section_24b >= 0 AND section_24b <= 200000),
  annual_rent_paid NUMERIC NOT NULL DEFAULT 0 CHECK (annual_rent_paid >= 0),
  landlord_pan TEXT DEFAULT NULL CHECK (landlord_pan IS NULL OR landlord_pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$'),
  metro_city BOOLEAN NOT NULL DEFAULT false,
  other_exemptions NUMERIC NOT NULL DEFAULT 0 CHECK (other_exemptions >= 0),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft', 'submitted', 'verified', 'rejected')),
  verified_by UUID REFERENCES public.employees(id),
  verified_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT employee_tax_declarations_emp_fy_unique UNIQUE (employee_id, financial_year)
);

CREATE INDEX IF NOT EXISTS idx_employee_tax_declarations_emp_fy
  ON public.employee_tax_declarations (employee_id, financial_year);

ALTER TABLE public.employee_tax_declarations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tax declarations readable by owner or admin" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations readable by owner or admin" ON public.employee_tax_declarations
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

DROP POLICY IF EXISTS "tax declarations editable by owner or admin" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations editable by owner or admin" ON public.employee_tax_declarations
  FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR (employee_id = public.current_employee_id() AND status IN ('draft', 'submitted'))
  );

GRANT ALL ON public.employee_tax_declarations TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.employee_tax_declarations TO authenticated;

-- 3. Payroll YTD Accumulators (Cumulative Income & Tax Tracking)
CREATE TABLE IF NOT EXISTS public.payroll_ytd_accumulators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  financial_year TEXT NOT NULL,
  months_processed INTEGER NOT NULL DEFAULT 0 CHECK (months_processed >= 0 AND months_processed <= 12),
  ytd_gross_pay NUMERIC NOT NULL DEFAULT 0,
  ytd_basic_wage NUMERIC NOT NULL DEFAULT 0,
  ytd_hra NUMERIC NOT NULL DEFAULT 0,
  ytd_special_allowance NUMERIC NOT NULL DEFAULT 0,
  ytd_pf NUMERIC NOT NULL DEFAULT 0,
  ytd_esi NUMERIC NOT NULL DEFAULT 0,
  ytd_pt NUMERIC NOT NULL DEFAULT 0,
  ytd_tds NUMERIC NOT NULL DEFAULT 0,
  last_payroll_run_id UUID REFERENCES public.payroll_runs(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payroll_ytd_accumulators_emp_fy_unique UNIQUE (employee_id, financial_year)
);

CREATE INDEX IF NOT EXISTS idx_payroll_ytd_accumulators_emp_fy
  ON public.payroll_ytd_accumulators (employee_id, financial_year);

ALTER TABLE public.payroll_ytd_accumulators ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ytd accumulators readable in scope" ON public.payroll_ytd_accumulators;
CREATE POLICY "ytd accumulators readable in scope" ON public.payroll_ytd_accumulators
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR employee_id = public.current_employee_id()
  );

GRANT ALL ON public.payroll_ytd_accumulators TO service_role;
GRANT SELECT ON public.payroll_ytd_accumulators TO authenticated;
