-- 0017_cron_and_storage_hardening.sql
-- 1. Security definer helper for storage RLS to eliminate inline SQL subqueries in policies
-- 2. Stale bulk upload retention policy and purge function
-- 3. Conditional pg_cron scheduling for bulk cleanup

-- 1. Payslip file access security-definer helper ------------------------------
CREATE OR REPLACE FUNCTION public.can_access_payslip_file(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
BEGIN
  IF _user_id IS NULL OR _object_name IS NULL THEN
    RETURN false;
  END IF;

  -- HR Admins can read any payslip PDF in the bucket
  IF public.has_role(_user_id, 'hr_admin') THEN
    RETURN true;
  END IF;

  -- Employees can read only their own published payslips
  RETURN EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    JOIN public.employees e ON e.id = p.employee_id
    WHERE e.user_id = _user_id
      AND r.status = 'published'
      AND _object_name = p.employee_id::text || '/' || p.payroll_run_id::text || '.pdf'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_access_payslip_file(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_payslip_file(uuid, text) TO service_role;

-- Replace inline storage SELECT policies with the security-definer helper
DROP POLICY IF EXISTS "payslips readable by hr admin" ON storage.objects;
DROP POLICY IF EXISTS "payslips readable by owner when published" ON storage.objects;
DROP POLICY IF EXISTS "payslips readable by authorized users" ON storage.objects;

CREATE POLICY "payslips readable by authorized users"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'payslips'
  AND public.can_access_payslip_file(auth.uid(), storage.objects.name)
);

-- 2. Stale bulk upload cleanup function ----------------------------------------
CREATE OR REPLACE FUNCTION public.purge_stale_bulk_uploads()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  -- Staged batches older than 7 days and committed batches older than 90 days
  WITH deleted AS (
    DELETE FROM public.bulk_upload_batches
    WHERE (status = 'staged' AND created_at < now() - interval '7 days')
       OR (status = 'committed' AND created_at < now() - interval '90 days')
    RETURNING id
  )
  SELECT count(*) INTO v_deleted FROM deleted;

  RETURN v_deleted;
END;
$$;

GRANT EXECUTE ON FUNCTION public.purge_stale_bulk_uploads() TO authenticated;
GRANT EXECUTE ON FUNCTION public.purge_stale_bulk_uploads() TO service_role;

-- 3. Register pg_cron daily cleanup if pg_cron is present ----------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-stale-bulk-uploads') THEN
      PERFORM cron.unschedule('purge-stale-bulk-uploads');
    END IF;

    PERFORM cron.schedule(
      'purge-stale-bulk-uploads',
      '0 3 * * *',
      'SELECT public.purge_stale_bulk_uploads()'
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron registration skipped: %', SQLERRM;
END $$;
