-- 0089: tax declarations and YTD accumulators become server-written (spec D10, WP 6.2).
--
-- Employees declare their regime and investments on /tax-declaration, and payroll keeps year-to-date
-- totals. Both are written only through server functions with the service-role client, after a
-- permission check. The browser role keeps SELECT, and RLS limits it to the owner and to HR
-- (company-wide salary.view). Direct INSERT/UPDATE/DELETE from the browser is revoked, which also
-- closes the old "owner may edit while draft or submitted" policy: an employee could previously set
-- verified_by / status on their own row.

-- 1. Reads: the owner, or company-wide salary.view (HR). Re-stated so the intent is in one place.
DROP POLICY IF EXISTS "tax declarations readable by owner or admin" ON public.employee_tax_declarations;
DROP POLICY IF EXISTS "tax declarations readable by owner or hr" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations readable by owner or hr" ON public.employee_tax_declarations
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('salary.view')
    OR employee_id = public.current_employee_id()
  );

-- 2. No browser writes: the editable policy goes and the grants are revoked.
DROP POLICY IF EXISTS "tax declarations editable by owner or admin" ON public.employee_tax_declarations;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.employee_tax_declarations FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_ytd_accumulators FROM authenticated, anon;
REVOKE SELECT ON public.employee_tax_declarations FROM anon;
REVOKE SELECT ON public.payroll_ytd_accumulators FROM anon;

GRANT SELECT ON public.employee_tax_declarations TO authenticated;
GRANT SELECT ON public.payroll_ytd_accumulators TO authenticated;
GRANT ALL ON public.employee_tax_declarations TO service_role;
GRANT ALL ON public.payroll_ytd_accumulators TO service_role;

-- 3. Financial years are written as '2026-27'. NOT VALID so rows from before this migration are not
--    rechecked; new and changed rows must match.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employee_tax_declarations_fy_format'
  ) THEN
    ALTER TABLE public.employee_tax_declarations
      ADD CONSTRAINT employee_tax_declarations_fy_format
      CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$') NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payroll_ytd_accumulators_fy_format'
  ) THEN
    ALTER TABLE public.payroll_ytd_accumulators
      ADD CONSTRAINT payroll_ytd_accumulators_fy_format
      CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$') NOT VALID;
  END IF;
END $$;
