-- 0176: a draft run that needs recalculating can't be finalized.
-- What: finalize_payroll_run, as in 0141, now refuses a run marked needs_recalc.
-- Why: a salary withdrawn while a run was being finalized must not be paid.
-- Undo: re-run finalize_payroll_run from 0141.
-- Safe to run twice.

CREATE OR REPLACE FUNCTION public.finalize_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_end date;
  v_slip record;
  v_item jsonb;
  v_sum numeric;
  v_paid_on date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_rows integer;
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF NOT public.has_org_permission('payroll.run') THEN
    RAISE EXCEPTION 'Only HR / Admin can do this.';
  END IF;
  -- A change that arrives while this waits on the row is seen: the condition is checked again.
  UPDATE public.payroll_runs
     SET status = 'finalized', finalized_at = now()
   WHERE id = _run_id AND status = 'draft' AND NOT needs_recalc
   RETURNING period_end INTO v_end;
  IF NOT FOUND THEN
    IF EXISTS (
      SELECT 1 FROM public.payroll_runs
       WHERE id = _run_id AND status = 'draft' AND needs_recalc
    ) THEN
      RAISE EXCEPTION 'Something in this run changed after it was calculated. Recalculate it, then finalize.';
    END IF;
    RAISE EXCEPTION 'Only a draft run can be finalized.';
  END IF;

  v_actor := public.current_employee_id();

  FOR v_slip IN
    SELECT id, employee_id, reimbursements, reimbursement_items
    FROM public.payslips WHERE payroll_run_id = _run_id
  LOOP
    v_sum := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_slip.reimbursement_items)
    LOOP
      UPDATE public.reimbursement_claims
         SET status = 'paid', payroll_run_id = _run_id, payslip_id = v_slip.id, paid_on = v_paid_on
       WHERE id = (v_item ->> 'claim_id')::uuid
         AND status = 'approved'
         AND employee_id = v_slip.employee_id
         AND amount = (v_item ->> 'amount')::numeric
         AND expense_date <= v_end;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'A reimbursement claim in this run is no longer payable. Recalculate the run before finalizing it.';
      END IF;
      v_sum := v_sum + (v_item ->> 'amount')::numeric;

      INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
      VALUES ((v_item ->> 'claim_id')::uuid, 'paid', v_actor, 'Paid in payroll run ' || _run_id::text);
      IF v_uid IS NOT NULL THEN
        INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES (v_uid, 'reimbursement_paid', 'reimbursement_claims', v_item ->> 'claim_id',
                jsonb_build_object(
                  'employeeId', v_slip.employee_id,
                  'amount', (v_item ->> 'amount')::numeric,
                  'payrollRunId', _run_id,
                  'payslipId', v_slip.id,
                  'paidOn', v_paid_on));
      END IF;
    END LOOP;

    IF v_sum <> COALESCE(v_slip.reimbursements, 0) THEN
      RAISE EXCEPTION 'A payslip''s reimbursements do not match its claims. Recalculate the run before finalizing it.';
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_payroll_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid) TO authenticated;
