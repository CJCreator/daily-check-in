-- 0158: Delete a draft payroll run in one step, or not at all.
--
-- The app deleted a run in separate calls: one-time lines, overrides, payslips, then the run. A
-- reopened run can still be referenced by a payment batch (a bank sheet that was downloaded,
-- 0121) or by the year-to-date totals (0050), so the last step was refused after the payslips
-- were already gone.
--
-- delete_payroll_run(run) does it all in one transaction and refuses, before touching anything,
-- a run that is not a draft or whose bank sheet was ever downloaded. Service role only: the
-- server checks the permission first.
--
-- Safe before and after: until this runs the app checks for a bank sheet itself and deletes in
-- separate calls as before.
--
-- Rollback: DROP FUNCTION IF EXISTS public.delete_payroll_run(uuid);

CREATE OR REPLACE FUNCTION public.delete_payroll_run(_run_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_batch boolean := false;
  v_released integer := 0;
  v_removed integer := 0;
BEGIN
  SELECT status INTO v_status FROM public.payroll_runs WHERE id = _run_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payroll run not found.';
  END IF;
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'Only a draft payroll run can be deleted.';
  END IF;

  -- payment_batches (0121) and payroll_one_time_lines (0122) may not be applied yet.
  IF to_regclass('public.payment_batches') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.payment_batches WHERE payroll_run_id = $1)'
      INTO v_batch USING _run_id;
    IF v_batch THEN
      RAISE EXCEPTION 'This run cannot be deleted because its bank sheet was downloaded. Recalculate it instead.';
    END IF;
  END IF;

  IF to_regclass('public.payroll_one_time_lines') IS NOT NULL THEN
    -- Payroll Adjustments go back to pending; lines added to this draft are removed.
    EXECUTE 'UPDATE public.payroll_one_time_lines SET payroll_run_id = NULL, claimed_at = NULL
              WHERE payroll_run_id = $1 AND source_run_id IS NOT NULL'
      USING _run_id;
    GET DIAGNOSTICS v_released = ROW_COUNT;
    EXECUTE 'DELETE FROM public.payroll_one_time_lines WHERE payroll_run_id = $1'
      USING _run_id;
    GET DIAGNOSTICS v_removed = ROW_COUNT;
  END IF;

  IF to_regclass('public.payroll_ytd_accumulators') IS NOT NULL THEN
    EXECUTE 'UPDATE public.payroll_ytd_accumulators SET last_payroll_run_id = NULL
              WHERE last_payroll_run_id = $1'
      USING _run_id;
  END IF;

  DELETE FROM public.payroll_run_overrides WHERE payroll_run_id = _run_id;
  DELETE FROM public.payslips WHERE payroll_run_id = _run_id;
  DELETE FROM public.payroll_runs WHERE id = _run_id;

  RETURN jsonb_build_object('removed', v_removed, 'released', v_released);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_payroll_run(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_payroll_run(uuid) TO service_role;
