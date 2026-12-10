-- 0145: Reopen draft. A finalized payroll run can go back to draft until it is published.
-- Publishing stays permanent.
--
-- 1. reopen_payroll_run(run, reason) is the only path. It runs as the signed-in user and needs:
--    * Two-Step Sign-In for HR and Admin (require_aal2_for_privileged, 0141);
--    * payroll.run, the same permission as finalize;
--    * a reason of at least 10 characters;
--    * a run that is finalized, not published.
--    It refuses when:
--    * a bank payment file was downloaded for the run and its Payment Batch is still active
--      (0121). Cancel the batch first.
--    * a later run with an overlapping scope is finalized or published. That run's TDS and
--      year-to-date figures were worked out from this one.
--    * a full and final settlement was completed, after this run was finalized, for someone
--      with a payslip in this run whose last working day is in this period. That settlement
--      left out the separation payslip because this run already paid the month.
--    Then, in one transaction:
--    * claims this run paid (finalize_payroll_run, 0096) go back to approved, with their run,
--      payslip and paid date cleared. Each gets a 'payment_reversed' history row.
--    * stored year-to-date totals stop pointing at the run (last_payroll_run_id), so the
--      draft can still be deleted.
--    * the run goes back to draft. finalized_at, prepared_by_user_id and confirmed_by_user_id
--      are cleared, and needs_recalc (0134) is set. Finalize then refuses until the run is
--      recalculated.
--    * one critical audit row records who did it, why and how many claims were reversed.
-- 2. guard_payroll_run_transition: the 0123 body, plus a finalized -> draft branch. The branch
--    is allowed only when the transaction carries the reopen mark for this run. It uses the
--    same mechanism as the owner-override mark. Published runs stay locked by
--    trg_payroll_runs_immutable (0012), which this file does not touch.
-- 3. guard_reimbursement_claim: the 0136 body, plus one exception. A paid claim may go back
--    to approved, with its run, payslip and paid date cleared, only inside the reopen
--    transaction for the run that paid it.
-- 4. reimbursement_events_action also allows 'payment_reversed'.
--
-- The app code shipped with this works before and after this file is applied. Before it, the
-- Reopen draft action says the feature is not switched on yet and nothing changes.
-- Re-running this file is a no-op.
--
-- Rollback (only once no run has been reopened, or after accepting the history rows):
--   re-run guard_payroll_run_transition from 0123 and guard_reimbursement_claim from 0136;
--   DROP FUNCTION IF EXISTS public.reopen_payroll_run(uuid, text);
--   the reimbursement_events_action constraint from 0136 needs no 'payment_reversed' rows
--   to exist before it is put back.

-- needs_recalc is added by 0134. Repeated here so this file stands alone.
ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS needs_recalc boolean NOT NULL DEFAULT false;

-- 1. Claim history: the reversal action ------------------------------------------
ALTER TABLE public.reimbursement_events DROP CONSTRAINT IF EXISTS reimbursement_events_action;
ALTER TABLE public.reimbursement_events
  ADD CONSTRAINT reimbursement_events_action CHECK (
    action IN ('submitted', 'first_approved', 'approved', 'rejected', 'withdrawn', 'paid', 'payment_reversed')
  );

-- 2. Run lifecycle guard: 0123 body, plus the reopen branch ------------------------
CREATE OR REPLACE FUNCTION public.guard_payroll_run_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_keys text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'finalized' THEN
      RAISE EXCEPTION 'Cannot delete a finalized payroll run.';
    END IF;
    RETURN OLD;
  END IF;

  -- Published runs are locked by trg_payroll_runs_immutable (0012).
  IF OLD.status = 'published' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'draft' THEN
    IF NEW.status = 'draft' THEN
      RETURN NEW;
    END IF;
    IF NEW.status <> 'finalized' THEN
      RAISE EXCEPTION 'A draft payroll run can only be finalized.';
    END IF;
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to finalize a payroll run.';
    END IF;
    IF NOT public.has_org_permission('payroll.run') THEN
      RAISE EXCEPTION 'Only HR / Admin can do this.';
    END IF;
    v_keys := ARRAY['status', 'finalized_at', 'prepared_by_user_id', 'confirmed_by_user_id'];
    IF (to_jsonb(NEW) - v_keys) IS DISTINCT FROM (to_jsonb(OLD) - v_keys) THEN
      RAISE EXCEPTION 'Only the status can change when a payroll run is finalized.';
    END IF;
    NEW.prepared_by_user_id := v_uid;
    NEW.confirmed_by_user_id := NULL;
    RETURN NEW;
  END IF;

  -- OLD.status = 'finalized'
  -- 0145 Reopen draft: back to draft only through reopen_payroll_run, which marks the
  -- transaction for this one run.
  IF NEW.status = 'draft' THEN
    IF coalesce(current_setting('app.payroll_reopen_run', true), '') <> OLD.id::text THEN
      RAISE EXCEPTION 'Use Reopen draft to move a finalized payroll run back to draft.';
    END IF;
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to reopen a payroll run.';
    END IF;
    IF NOT public.has_org_permission('payroll.run') THEN
      RAISE EXCEPTION 'Only HR / Admin can do this.';
    END IF;
    v_keys := ARRAY['status', 'finalized_at', 'prepared_by_user_id', 'confirmed_by_user_id', 'needs_recalc'];
    IF (to_jsonb(NEW) - v_keys) IS DISTINCT FROM (to_jsonb(OLD) - v_keys) THEN
      RAISE EXCEPTION 'Only the status can change when a payroll run is reopened.';
    END IF;
    NEW.finalized_at := NULL;
    NEW.prepared_by_user_id := NULL;
    NEW.confirmed_by_user_id := NULL;
    RETURN NEW;
  END IF;

  IF NEW.status = 'published' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to publish a payroll run.';
    END IF;
    IF NOT public.has_org_permission('payroll.publish') THEN
      RAISE EXCEPTION 'Only HR / Admin can publish payroll.';
    END IF;
    IF OLD.prepared_by_user_id IS NULL THEN
      RAISE EXCEPTION 'This payroll run was finalized before the two-person rule. Re-run payroll for this period, then finalize and publish it.';
    END IF;
    -- Owner Override: self-publish only for a flagged owner, and only through
    -- publish_payroll_run_as_owner, which marks the transaction for this run.
    IF v_uid = OLD.prepared_by_user_id
       AND NOT (
         public.is_payroll_owner(v_uid)
         AND coalesce(current_setting('app.payroll_owner_override_run', true), '') = OLD.id::text
       ) THEN
      RAISE EXCEPTION 'The person who prepared this payroll run cannot publish it. A different HR or Admin user must confirm.';
    END IF;
    v_keys := ARRAY['status', 'published_at', 'confirmed_by_user_id'];
    IF (to_jsonb(NEW) - v_keys) IS DISTINCT FROM (to_jsonb(OLD) - v_keys) THEN
      RAISE EXCEPTION 'Only the status and publish time can change when a payroll run is published.';
    END IF;
    NEW.confirmed_by_user_id := v_uid;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Cannot modify a finalized payroll run.';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_payroll_run_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payroll_runs_finalized_guard ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_finalized_guard
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_run_transition();

-- 3. Claim guard: 0136 body, plus the reopen exception ------------------------------
CREATE OR REPLACE FUNCTION public.guard_reimbursement_claim()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('approved', 'paid') THEN
      RAISE EXCEPTION 'An approved or paid reimbursement claim cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.expense_date IS DISTINCT FROM OLD.expense_date
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.receipt_document_id IS DISTINCT FROM OLD.receipt_document_id
     OR NEW.bill_number IS DISTINCT FROM OLD.bill_number
     OR NEW.vendor_gstin IS DISTINCT FROM OLD.vendor_gstin
     OR NEW.taxable IS DISTINCT FROM OLD.taxable
     OR NEW.needs_second_approval IS DISTINCT FROM OLD.needs_second_approval THEN
    RAISE EXCEPTION 'A filed reimbursement claim cannot be edited. Withdraw it and file a new one.';
  END IF;

  IF OLD.first_approved_by IS NOT NULL
     AND (NEW.first_approved_by IS DISTINCT FROM OLD.first_approved_by
          OR NEW.first_approved_at IS DISTINCT FROM OLD.first_approved_at) THEN
    RAISE EXCEPTION 'The first approval of a claim cannot change.';
  END IF;
  IF OLD.first_approved_by IS NULL AND NEW.first_approved_by IS NOT NULL
     AND (OLD.status <> 'pending' OR NEW.status <> 'pending') THEN
    RAISE EXCEPTION 'A first approval can only be recorded on a pending claim.';
  END IF;

  -- 0145 Reopen draft: the run that paid this claim is going back to draft, so the claim is
  -- approved and unpaid again. Only inside reopen_payroll_run, for that run.
  IF OLD.status = 'paid' AND NEW.status = 'approved'
     AND OLD.payroll_run_id IS NOT NULL
     AND NEW.payroll_run_id IS NULL AND NEW.payslip_id IS NULL AND NEW.paid_on IS NULL
     AND coalesce(current_setting('app.payroll_reopen_run', true), '') = OLD.payroll_run_id::text THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'paid' THEN
    RAISE EXCEPTION 'A paid reimbursement claim cannot change.';
  END IF;
  IF OLD.status IN ('rejected', 'withdrawn') THEN
    RAISE EXCEPTION 'This reimbursement claim is already resolved.';
  END IF;
  IF OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'paid') THEN
    RAISE EXCEPTION 'An approved reimbursement claim can only be paid.';
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'paid' THEN
    RAISE EXCEPTION 'A reimbursement claim must be approved before it is paid.';
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'approved'
     AND OLD.needs_second_approval AND OLD.first_approved_by IS NULL THEN
    RAISE EXCEPTION 'This claim needs two approvals.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_reimbursement_claim() FROM PUBLIC, anon, authenticated;

-- 4. The reopen RPC ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reopen_payroll_run(_run_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(_reason, ''));
  v_run public.payroll_runs%ROWTYPE;
  v_actor uuid;
  v_claim record;
  v_claims integer := 0;
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to reopen a payroll run.';
  END IF;
  IF NOT public.has_org_permission('payroll.run') THEN
    RAISE EXCEPTION 'Only HR / Admin can do this.';
  END IF;
  IF length(v_reason) < 10 THEN
    RAISE EXCEPTION 'Explain why this run is being reopened (at least 10 characters).';
  END IF;

  SELECT * INTO v_run FROM public.payroll_runs WHERE id = _run_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payroll run not found.';
  END IF;
  IF v_run.status = 'published' THEN
    RAISE EXCEPTION 'This payroll run is published. Published payroll can''t be reopened.';
  END IF;
  IF v_run.status <> 'finalized' THEN
    RAISE EXCEPTION 'Only a finalized run can be reopened.';
  END IF;

  -- A bank payment file was handed over for this run (Payment Batch, 0121).
  IF to_regclass('public.payment_batches') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.payment_batches b
      WHERE b.payroll_run_id = _run_id AND b.status = 'active'
    ) THEN
      RAISE EXCEPTION 'A bank payment file was downloaded for this run. Cancel that payment batch first, then reopen the run.';
    END IF;
  END IF;

  -- A later run with an overlapping scope built its tax figures on this one.
  IF EXISTS (
    SELECT 1 FROM public.payroll_runs r
    WHERE r.id <> _run_id
      AND r.status IN ('finalized', 'published')
      AND r.period_start > v_run.period_end
      AND (r.team_id IS NULL OR v_run.team_id IS NULL OR r.team_id = v_run.team_id)
  ) THEN
    RAISE EXCEPTION 'A later payroll run is already finalized or published, and its tax figures build on this one. This run can''t be reopened.';
  END IF;

  -- A full and final settlement relied on this run having paid the exit month.
  IF EXISTS (
    SELECT 1
    FROM public.fnf_settlements f
    JOIN public.payslips p
      ON p.employee_id = f.employee_id AND p.payroll_run_id = _run_id
    WHERE f.settled_at IS NOT NULL
      AND f.last_working_day BETWEEN v_run.period_start AND v_run.period_end
      AND (v_run.finalized_at IS NULL OR f.settled_at >= v_run.finalized_at)
  ) THEN
    RAISE EXCEPTION 'A full and final settlement was completed using this run''s pay for the exit month. This run can''t be reopened.';
  END IF;

  PERFORM set_config('app.payroll_reopen_run', _run_id::text, true);

  v_actor := public.current_employee_id();

  -- Claims this run paid are approved and unpaid again; the next finalize pays them.
  FOR v_claim IN
    SELECT id, employee_id, amount
    FROM public.reimbursement_claims
    WHERE payroll_run_id = _run_id AND status = 'paid'
    FOR UPDATE
  LOOP
    UPDATE public.reimbursement_claims
       SET status = 'approved', payroll_run_id = NULL, payslip_id = NULL, paid_on = NULL
     WHERE id = v_claim.id AND status = 'paid' AND payroll_run_id = _run_id;

    INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
    VALUES (v_claim.id, 'payment_reversed', v_actor,
            'Payroll run ' || _run_id::text || ' was reopened: ' || v_reason);
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (v_uid, 'reimbursement_payment_reversed', 'reimbursement_claims', v_claim.id::text,
            jsonb_build_object(
              'employeeId', v_claim.employee_id,
              'amount', v_claim.amount,
              'payrollRunId', _run_id));
    v_claims := v_claims + 1;
  END LOOP;

  -- Finalize pointed the stored year-to-date totals at this run (0050, no ON DELETE rule). Clear
  -- the pointer, or Delete draft would be refused later. The totals are a stored copy that the
  -- next finalize rebuilds; tax is always worked out from the payslips.
  UPDATE public.payroll_ytd_accumulators
     SET last_payroll_run_id = NULL
   WHERE last_payroll_run_id = _run_id;

  UPDATE public.payroll_runs
     SET status = 'draft',
         finalized_at = NULL,
         prepared_by_user_id = NULL,
         confirmed_by_user_id = NULL,
         needs_recalc = true
   WHERE id = _run_id AND status = 'finalized';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a finalized run can be reopened.';
  END IF;

  PERFORM set_config('app.payroll_reopen_run', '', true);

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    'reopen_payroll_run',
    'payroll_runs',
    _run_id::text,
    jsonb_build_object(
      'severity', 'critical',
      'runId', _run_id,
      'periodStart', v_run.period_start,
      'periodEnd', v_run.period_end,
      'finalizedAt', v_run.finalized_at,
      'preparedByUserId', v_run.prepared_by_user_id,
      'reason', v_reason,
      'claimsReversed', v_claims
    )
  );

  RETURN jsonb_build_object('claims_reversed', v_claims, 'needs_recalc', true);
END;
$$;

REVOKE ALL ON FUNCTION public.reopen_payroll_run(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_payroll_run(uuid, text) TO authenticated;
