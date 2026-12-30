-- 0157: an employee may read the payslip file their payslip row points at.
--
-- Why: each publish attempt now writes its own file name, so that a refused second publish
-- cannot delete the files the first one published. The storage rule (0103) recognised only
-- "<employee>/<run>.pdf". The stored path decides now; rows with no stored path keep the old name.
--
-- Before this is applied, downloads in the app still work (the server signs the link). Only a
-- direct storage read by the employee is refused for newly published payslips.
--
-- Re-running this file is a no-op. Undo: re-run section 7 of 0103_grant_matrix_as_code.sql.

CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- _user_id is accepted for signature compatibility only. Ignoring it stops a caller from
  -- probing another user's payslip existence.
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
      AND _object_name = coalesce(
        nullif(p.pdf_url, ''),
        p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
      )
      AND public.alumni_access_active(e.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.can_access_payslip_file(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_payslip_file(uuid, text) TO authenticated, service_role;
