-- 0126: Previous Employer Income (Form 12B, CONTEXT.md).
--
-- employee_previous_employer_income  one row per employee per financial year:
--   previous_gross  salary the employee earned from earlier employers in that year, INR, 0 or more
--   previous_tds    TDS those employers already deducted, INR, 0 or more, never above previous_gross
--   employer_name   optional note of who the earlier employer was (up to 200 characters)
--   updated_by      auth.users id of the HR user who last saved the row
--
-- Payroll adds previous_gross to the year's income once and previous_tds to the tax already
-- deducted, when it works out TDS for the rest of the year.
--
-- Reads and writes go only through server functions using the service role, after an HR
-- permission check. Browser roles hold no privileges and RLS is enabled with no policies, so a
-- signed-in browser sees nothing.
--
-- Before this runs, payroll calculates exactly as before (no previous income) and saving a
-- record is refused with a message saying this database update has to be applied first.
--
-- Rollback:
--   DROP TABLE IF EXISTS public.employee_previous_employer_income;

CREATE TABLE IF NOT EXISTS public.employee_previous_employer_income (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE RESTRICT,
  financial_year text NOT NULL,
  previous_gross numeric(14, 2) NOT NULL DEFAULT 0,
  previous_tds numeric(14, 2) NOT NULL DEFAULT 0,
  employer_name text,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_previous_employer_income_unique UNIQUE (employee_id, financial_year),
  CONSTRAINT employee_previous_employer_income_fy CHECK (
    financial_year ~ '^[0-9]{4}-[0-9]{2}$'
  ),
  CONSTRAINT employee_previous_employer_income_gross CHECK (
    previous_gross >= 0 AND previous_gross <= 1000000000
  ),
  CONSTRAINT employee_previous_employer_income_tds CHECK (
    previous_tds >= 0 AND previous_tds <= previous_gross
  ),
  CONSTRAINT employee_previous_employer_income_name CHECK (
    employer_name IS NULL OR length(employer_name) <= 200
  )
);

ALTER TABLE public.employee_previous_employer_income ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.employee_previous_employer_income FROM anon, authenticated;
GRANT ALL ON public.employee_previous_employer_income TO service_role;
