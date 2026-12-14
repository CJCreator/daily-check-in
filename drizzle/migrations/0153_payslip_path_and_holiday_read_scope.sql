-- 0153: two decisions from the audit remediation.
--
-- 1. Payslip PDFs are now stored at <employee>/<run>/<attempt>.pdf, and pdf_url holds that path.
--    The access helper from 0103 only knew the old <employee>/<run>.pdf path, so direct browser
--    access to new PDFs would be refused. It now accepts the stored pdf_url, and keeps the old
--    path so files already published still open. Downloads through the app use the service key
--    and are not affected by this rule.
--
-- 2. The company holiday list is readable only by employees and HR admins (same rule as company
--    profile and shift settings, see 0150). The server holiday list reads with the service key and
--    is not affected. HR's own write-side read policy from 0103 is kept.
--
-- Rollback: re-run the function body from 0103_grant_matrix_as_code.sql (section 7) and re-create
-- "company holidays readable by all authenticated" as USING (true) for authenticated users.

CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- _user_id is accepted for signature compatibility only (see 0103).
  IF v_uid IS NULL OR _object_name IS NULL THEN
    RETURN false;
  END IF;

  IF public.has_role(v_uid, 'hr_admin') THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = v_uid
      AND r.status = 'published'
      AND (
        _object_name = p.pdf_url
        OR _object_name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
      )
      AND public.alumni_access_active(e.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_payslip_file(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_payslip_file(uuid, text) TO authenticated, service_role;

DROP POLICY IF EXISTS "company holidays readable by all authenticated" ON public.company_holidays;
DROP POLICY IF EXISTS "company holidays viewable by all authenticated" ON public.company_holidays;
DROP POLICY IF EXISTS "company holidays readable by employees and hr" ON public.company_holidays;
CREATE POLICY "company holidays readable by employees and hr" ON public.company_holidays
  FOR SELECT TO authenticated
  USING (public.current_employee_id() IS NOT NULL OR public.has_role(auth.uid(), 'hr_admin'::app_role));
