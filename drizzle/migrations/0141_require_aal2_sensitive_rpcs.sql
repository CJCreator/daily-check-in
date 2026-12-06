-- 0141: Two-Step Sign-In is enforced inside the database for sensitive functions.
--
-- requireTwoStepSession (src/lib/mfa.server.ts) only guards server functions. These SECURITY
-- DEFINER functions are granted to `authenticated`, so an HR or Admin user with a password-only
-- (aal1) token could call them straight through the database API and skip the check.
--
-- 1. require_aal2_for_privileged(): the same rule as assertTwoStepSession in src/lib/mfa.ts.
--    * No signed-in user (auth.uid() is null) or the service role: passes (schedulers, server).
--    * Caller holds neither hr_admin nor admin: passes (employees, team leads, managers).
--    * Caller holds hr_admin or admin: refuses unless the token's aal claim is 'aal2'.
-- 2. One PERFORM line is added at the top of each function below. Every other line is the latest
--    body, copied unchanged:
--      set_payroll_owner              (0123)
--      publish_payroll_run_as_owner   (0123)
--      publish_payroll_run            (0082)
--      finalize_payroll_run           (0096)
--      transition_request             (0135; keeps the 0133 escalation block and 0135 slot weight)
--      transition_reimbursement       (0136; reimbursement claim approval moves money)
--    In transition_request the check sits before the cancellation hand-off, so the cancellation
--    path (transition_cancellation is not granted to browsers) is covered too. Plain employees
--    and managers are never blocked by it.
--
-- Not changed, and why:
--   * Bank Detail Change approval (0120) has no database function; the table is closed to browser
--     roles and only the server (service role, behind requireTwoStepSession) writes it.
--   * Role changes: user_roles is read-only to browser roles since 0103; only the server writes it.
--
-- APPLY ONLY AFTER every HR and Admin user has set up Two-Step Sign-In. The app already sends HR
-- and Admin to the set-up page, so their sessions are aal2; a password-only HR or Admin session
-- gets "Two-Step Sign-In is required" from these functions once this runs. The app code works the
-- same before and after: the function signatures do not change.
--
-- Rollback: re-run the blocks named above from 0123, 0082, 0096 and 0135, then
--   DROP FUNCTION IF EXISTS public.require_aal2_for_privileged();

CREATE OR REPLACE FUNCTION public.require_aal2_for_privileged()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_claims jsonb := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb;
BEGIN
  IF v_uid IS NULL OR coalesce(v_claims ->> 'role', '') = 'service_role' THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = v_uid AND ur.role::text IN ('hr_admin', 'admin')
  ) THEN
    RETURN;
  END IF;
  IF coalesce(v_claims ->> 'aal', '') <> 'aal2' THEN
    RAISE EXCEPTION 'Two-Step Sign-In is required for HR and Admin. Sign in again and enter the code from your authenticator app.'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.require_aal2_for_privileged() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.require_aal2_for_privileged() TO authenticated, service_role;

-- set_payroll_owner (0123) -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_payroll_owner(_user_id uuid, _is_owner boolean, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(_reason, ''));
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'admin') THEN
    RAISE EXCEPTION 'Only an Admin can choose the payroll owner.';
  END IF;
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'Choose a user.';
  END IF;
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Give a reason for this change.';
  END IF;

  IF _is_owner THEN
    INSERT INTO public.payroll_owners (user_id, set_by_user_id, reason)
    VALUES (_user_id, v_uid, v_reason)
    ON CONFLICT (user_id) DO UPDATE
      SET set_by_user_id = EXCLUDED.set_by_user_id,
          reason = EXCLUDED.reason,
          created_at = now();
  ELSE
    DELETE FROM public.payroll_owners WHERE user_id = _user_id;
  END IF;

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    CASE WHEN _is_owner THEN 'payroll_owner_set' ELSE 'payroll_owner_cleared' END,
    'payroll_owners',
    _user_id::text,
    jsonb_build_object('severity', 'critical', 'userId', _user_id, 'reason', v_reason)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_payroll_owner(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_payroll_owner(uuid, boolean, text) TO authenticated;

-- publish_payroll_run_as_owner (0123) --------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_payroll_run_as_owner(_run_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(_reason, ''));
  v_run public.payroll_runs%ROWTYPE;
  v_other_approvers integer;
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to publish a payroll run.';
  END IF;
  IF NOT public.has_org_permission('payroll.publish') THEN
    RAISE EXCEPTION 'Only HR / Admin can publish payroll.';
  END IF;
  IF NOT public.is_payroll_owner(v_uid) THEN
    RAISE EXCEPTION 'Only the designated payroll owner can publish as owner. Ask an Admin to set the owner, or ask a different HR or Admin user to confirm.';
  END IF;
  IF length(v_reason) < 10 THEN
    RAISE EXCEPTION 'Explain why no second approver can confirm this run (at least 10 characters).';
  END IF;

  SELECT * INTO v_run FROM public.payroll_runs WHERE id = _run_id;
  IF NOT FOUND OR v_run.status <> 'finalized' THEN
    RAISE EXCEPTION 'Finalize the run before publishing it.';
  END IF;
  -- Owner Override is only for a run the owner prepared. Anyone else's run uses publish_payroll_run.
  IF v_run.prepared_by_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Publishing as owner is only for a run you prepared yourself. Use the normal Publish button.';
  END IF;

  -- Other signed-up users who could confirm instead (recorded, not enforced).
  SELECT count(DISTINCT ur.user_id) INTO v_other_approvers
    FROM public.user_roles ur
    JOIN public.role_permissions rp
      ON rp.role_key = ur.role::text
     AND rp.permission_key = 'payroll.publish'
   WHERE ur.user_id <> v_uid;

  PERFORM set_config('app.payroll_owner_override_run', _run_id::text, true);

  UPDATE public.payroll_runs
     SET status = 'published', published_at = now()
   WHERE id = _run_id AND status = 'finalized';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Finalize the run before publishing it.';
  END IF;

  PERFORM set_config('app.payroll_owner_override_run', '', true);

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_uid,
    'payroll_owner_override_publish',
    'payroll_runs',
    _run_id::text,
    jsonb_build_object(
      'severity', 'critical',
      'runId', _run_id,
      'periodStart', v_run.period_start,
      'periodEnd', v_run.period_end,
      'preparedByUserId', v_run.prepared_by_user_id,
      'reason', v_reason,
      'otherApprovers', v_other_approvers
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_payroll_run_as_owner(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_payroll_run_as_owner(uuid, text) TO authenticated;

-- publish_payroll_run (0082) -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.publish_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF NOT public.has_org_permission('payroll.publish') THEN
    RAISE EXCEPTION 'Only HR / Admin can publish payroll.';
  END IF;
  UPDATE public.payroll_runs
     SET status = 'published', published_at = now()
   WHERE id = _run_id AND status = 'finalized';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Finalize the run before publishing it.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_payroll_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_payroll_run(uuid) TO authenticated;

-- finalize_payroll_run (0096) ----------------------------------------------------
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
  UPDATE public.payroll_runs
     SET status = 'finalized', finalized_at = now()
   WHERE id = _run_id AND status = 'draft'
   RETURNING period_end INTO v_end;
  IF NOT FOUND THEN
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


-- transition_request (0135) ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_request(_request_id uuid, _action text, _comment text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.leave_requests%ROWTYPE;
  v_stage public.approval_chain_stages%ROWTYPE;
  v_cur public.approval_chain_stages%ROWTYPE;
  v_bal public.leave_balances%ROWTYPE;
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_is_service boolean;
  v_has_stage boolean := false;
  v_org boolean := false;
  v_forced boolean := false;
  v_approving boolean;
  v_allowed boolean;
  v_owner_team uuid;
  v_actor_role public.app_role;
  v_status text;
  v_completed integer := NULL;
  v_next integer := NULL;
  v_next_role text := NULL;
  v_skipped integer[] := '{}';
  v_needs_review boolean := false;
  v_became_approved boolean := false;
  v_rows integer;
  v_year integer;
  v_weight numeric;
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF _action NOT IN (
    'approve', 'approve_complete', 'reject', 'withdraw', 'force_approve', 'force_reject', 'timeout',
    'request_cancellation', 'approve_cancellation', 'reject_cancellation'
  ) THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;

  -- Skip the browser-facing self-punch check for this transaction only (see 0077 section 2).
  PERFORM set_config('kiro.transition_request', 'on', true);

  -- An attendance correction has no cancellation. It was never a leave, so no balance was moved.
  IF _action IN ('request_cancellation', 'approve_cancellation', 'reject_cancellation') AND EXISTS (
    SELECT 1 FROM public.leave_requests WHERE id = _request_id AND request_kind = 'regularization'
  ) THEN
    RAISE EXCEPTION 'An attendance correction can''t be cancelled once it is decided.';
  END IF;

  IF _action IN ('request_cancellation', 'approve_cancellation', 'reject_cancellation') THEN
    RETURN public.transition_cancellation(_request_id, _action, _comment);
  END IF;

  v_is_service := COALESCE(
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') = 'service_role',
    false
  );
  v_approving := _action IN ('approve', 'approve_complete', 'force_approve');

  SELECT * INTO v_req FROM public.leave_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found.';
  END IF;
  v_status := v_req.status;

  IF _action = 'timeout' THEN
    IF NOT v_is_service THEN
      RAISE EXCEPTION 'Only the approval scheduler can time out a request.';
    END IF;
  ELSE
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Sign in to act on this request.';
    END IF;
    v_actor := public.current_employee_id();
    IF v_actor IS NULL THEN
      RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
    END IF;
  END IF;

  IF v_req.chain_id IS NOT NULL THEN
    SELECT * INTO v_stage FROM public.approval_chain_stages
    WHERE chain_id = v_req.chain_id AND stage_order = v_req.current_stage;
    v_has_stage := FOUND;
  END IF;

  IF _action = 'timeout' THEN
    -- Nothing to do unless the current stage is pending, has a timeout, is not the last stage, is
    -- overdue, and is not an HR stage with nobody else to act (F92).
    IF v_status <> 'pending' OR NOT v_has_stage OR v_stage.timeout_days IS NULL THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.approval_chain_stages s
      WHERE s.chain_id = v_req.chain_id AND s.stage_order > v_stage.stage_order
    ) THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    IF v_req.stage_entered_at + make_interval(days => v_stage.timeout_days) > now() THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    IF v_stage.approver_role = 'hr_admin' AND NOT public.stage_has_approver('hr_admin', v_req.employee_id) THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;
    -- 0133: the advance step below stops at the first later stage that has an active approver, or at
    -- a final HR stage (parked for review). With neither, it would approve the request: an
    -- auto-approval of the final stage. Move nothing; the sweep escalates the request to HR Admin.
    IF NOT EXISTS (
      SELECT 1 FROM public.approval_chain_stages s
      WHERE s.chain_id = v_req.chain_id
        AND s.stage_order > v_stage.stage_order
        AND (
          public.stage_has_approver(s.approver_role, v_req.employee_id)
          OR (s.approver_role = 'hr_admin' AND NOT EXISTS (
            SELECT 1 FROM public.approval_chain_stages s3
            WHERE s3.chain_id = v_req.chain_id AND s3.stage_order > s.stage_order
          ))
        )
    ) THEN
      RETURN public.transition_result(v_status, NULL, NULL, NULL, v_skipped, false, v_req.employee_id);
    END IF;

    v_completed := v_stage.stage_order;
    INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_role, comment)
    VALUES (v_req.id, v_stage.stage_order, 'auto_approved', v_stage.approver_role,
            'No decision within ' || v_stage.timeout_days || ' day(s).');

  ELSIF _action = 'withdraw' THEN
    IF v_req.employee_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Request not found.';
    END IF;
    IF v_status <> 'pending' THEN
      RAISE EXCEPTION 'Only a pending request can be withdrawn. An approved leave needs a cancellation request.';
    END IF;

    UPDATE public.leave_requests SET status = 'withdrawn'
    WHERE id = v_req.id AND status = 'pending';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Could not withdraw request: it may have already been updated.';
    END IF;

    INSERT INTO public.leave_request_events (request_id, action, actor_employee_id)
    VALUES (v_req.id, 'withdrawn', v_actor);
    v_status := 'withdrawn';

  ELSE
    -- Decisions: approve, approve_complete, reject, force_approve, force_reject.
    IF _action IN ('reject', 'force_reject') AND btrim(COALESCE(_comment, '')) = '' THEN
      RAISE EXCEPTION 'A reason is required to reject a request.';
    END IF;
    IF v_status <> 'pending' THEN
      RAISE EXCEPTION 'This request is already resolved.';
    END IF;
    -- The requester can never decide their own request (L5).
    IF v_req.employee_id = v_actor THEN
      RAISE EXCEPTION 'You cannot approve or reject your own request.';
    END IF;

    v_org := public.has_org_permission('request.approve');

    IF NOT v_has_stage THEN
      IF NOT v_org THEN
        IF _action IN ('force_approve', 'force_reject') THEN
          RAISE EXCEPTION 'Only HR Admins can force-resolve requests.';
        ELSIF v_req.chain_id IS NULL THEN
          RAISE EXCEPTION 'This request has no approval chain.';
        ELSE
          RAISE EXCEPTION 'This request''s approval step no longer exists.';
        END IF;
      END IF;
      v_forced := true;
      v_actor_role := 'hr_admin';
    ELSIF _action IN ('force_approve', 'force_reject') THEN
      RAISE EXCEPTION 'This request still has an approval step. Decide that step instead.';
    ELSE
      IF _action = 'approve_complete' AND NOT v_org THEN
        RAISE EXCEPTION 'Only HR Admins can approve every remaining step.';
      END IF;
      IF NOT v_org THEN
        -- Same scope as canActorActOnStage (approval-authority.ts): a manager of the team may act on
        -- manager and team lead stages; the team lead may act on team lead stages.
        SELECT e.team_id INTO v_owner_team FROM public.employees e WHERE e.id = v_req.employee_id;
        v_allowed := v_owner_team IS NOT NULL AND (
          (v_stage.approver_role IN ('manager', 'team_lead')
            AND public.has_role(v_uid, 'manager')
            AND EXISTS (
              SELECT 1 FROM public.manager_teams mt
              WHERE mt.team_id = v_owner_team AND mt.manager_employee_id = v_actor))
          OR (v_stage.approver_role = 'team_lead' AND public.is_team_lead_of(v_owner_team))
        );
        IF NOT v_allowed THEN
          RAISE EXCEPTION 'You can''t act on this step.';
        END IF;
      END IF;
      v_actor_role := CASE
        WHEN public.has_role(v_uid, 'hr_admin') THEN 'hr_admin'::public.app_role
        WHEN public.has_role(v_uid, 'manager') THEN 'manager'::public.app_role
        WHEN public.has_role(v_uid, 'team_lead') THEN 'team_lead'::public.app_role
        ELSE v_stage.approver_role
      END;
    END IF;

    -- REM-011 (DB-04): an approval or force-resolve writes attendance and moves the leave balance.
    -- Refuse it when payroll covering the date is finalized or published (D2, ADR-0013). Placed after
    -- the authority checks, so an unauthorised caller still gets the authority message first.
    IF _action IN ('approve', 'approve_complete', 'force_approve', 'force_reject')
      AND public.payroll_locked_for(v_req.employee_id, v_req.date) THEN
      RAISE EXCEPTION 'Payroll for % is finalized, so this request can''t be decided here. Record it as a payroll adjustment in the next payroll period (ADR-0013).', v_req.date
        USING ERRCODE = 'check_violation';
    END IF;

    IF v_forced THEN
      IF v_approving THEN
        UPDATE public.leave_requests SET status = 'approved'
        WHERE id = v_req.id AND status = 'pending';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
          RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
        END IF;
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
        VALUES (v_req.id, NULL, 'approved', v_actor, 'hr_admin',
                COALESCE(NULLIF(_comment, ''), 'Force-resolved by HR Admin'));
        v_status := 'approved';
        v_became_approved := true;
      ELSE
        UPDATE public.leave_requests SET status = 'rejected'
        WHERE id = v_req.id AND status = 'pending';
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows = 0 THEN
          RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
        END IF;
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
        VALUES (v_req.id, NULL, 'rejected', v_actor, 'hr_admin', _comment);
        v_status := 'rejected';
      END IF;

    ELSIF _action = 'reject' THEN
      UPDATE public.leave_requests SET status = 'rejected'
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, v_stage.stage_order, 'rejected', v_actor, v_actor_role, _comment);
      v_status := 'rejected';

    ELSIF _action = 'approve_complete' THEN
      v_completed := v_stage.stage_order;
      FOR v_cur IN
        SELECT * FROM public.approval_chain_stages
        WHERE chain_id = v_req.chain_id AND stage_order >= v_stage.stage_order
        ORDER BY stage_order
      LOOP
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
        VALUES (v_req.id, v_cur.stage_order, 'approved', v_actor, v_actor_role, _comment);
      END LOOP;
      UPDATE public.leave_requests SET status = 'approved'
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      v_status := 'approved';
      v_became_approved := true;

    ELSE
      -- approve: record the stage decision; the advance step below moves the request on.
      v_completed := v_stage.stage_order;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, v_stage.stage_order, 'approved', v_actor, v_actor_role, _comment);
    END IF;
  END IF;

  -- Advance after a stage approval or a timeout. Stages with nobody to act are skipped. An HR
  -- stage with nobody to act and no later stage stops the request for review (L5).
  IF (_action = 'approve' AND v_has_stage) OR _action = 'timeout' THEN
    FOR v_cur IN
      SELECT * FROM public.approval_chain_stages
      WHERE chain_id = v_req.chain_id AND stage_order > v_stage.stage_order
      ORDER BY stage_order
    LOOP
      IF public.stage_has_approver(v_cur.approver_role, v_req.employee_id) THEN
        v_next := v_cur.stage_order;
        v_next_role := v_cur.approver_role::text;
        EXIT;
      END IF;
      IF v_cur.approver_role = 'hr_admin' AND NOT EXISTS (
        SELECT 1 FROM public.approval_chain_stages s2
        WHERE s2.chain_id = v_req.chain_id AND s2.stage_order > v_cur.stage_order
      ) THEN
        v_next := v_cur.stage_order;
        v_next_role := 'hr_admin';
        v_needs_review := true;
        EXIT;
      END IF;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_role, comment)
      VALUES (v_req.id, v_cur.stage_order, 'skipped', v_cur.approver_role,
              'No active approver for this stage — skipped.');
      v_skipped := v_skipped || v_cur.stage_order;
    END LOOP;

    IF v_next IS NOT NULL THEN
      UPDATE public.leave_requests
      SET current_stage = v_next, stage_entered_at = now()
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      IF v_needs_review THEN
        INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_role, comment)
        VALUES (v_req.id, v_next, 'needs_review', 'hr_admin',
                'No eligible HR / Admin approver is available for this step.');
      END IF;
    ELSE
      UPDATE public.leave_requests SET status = 'approved'
      WHERE id = v_req.id AND status = 'pending' AND current_stage = v_req.current_stage;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or advanced by another user.';
      END IF;
      v_status := 'approved';
      v_became_approved := true;
    END IF;
  END IF;

  -- Attendance entry and leave balance follow the final status. A regularization writes the entry
  -- only; it never moves a leave balance.
  IF v_status = 'approved' THEN
    INSERT INTO public.attendance_entries (employee_id, date, slot, code_id, note, approval_state, leave_request_id)
    VALUES (v_req.employee_id, v_req.date, COALESCE(v_req.slot, 'full_day'), v_req.code_id, v_req.note, 'approved', v_req.id)
    ON CONFLICT (employee_id, date, slot) DO UPDATE SET
      code_id = EXCLUDED.code_id,
      note = EXCLUDED.note,
      approval_state = EXCLUDED.approval_state,
      leave_request_id = EXCLUDED.leave_request_id;

    IF v_became_approved AND v_req.request_kind <> 'regularization' THEN
      v_year := EXTRACT(YEAR FROM v_req.date)::integer;
      v_weight := public.leave_code_weight(v_req.code_id, v_req.slot);
      v_bal := public.lock_leave_balance(v_req.employee_id, v_req.code_id, v_year);
      UPDATE public.leave_balances
      SET used_days = used_days + v_weight, updated_at = now()
      WHERE id = v_bal.id;
    END IF;
  ELSIF v_status IN ('rejected', 'withdrawn') THEN
    DELETE FROM public.attendance_entries WHERE leave_request_id = v_req.id;
  ELSE
    UPDATE public.attendance_entries SET approval_state = 'applied' WHERE leave_request_id = v_req.id;
  END IF;

  UPDATE public.leave_requests
  SET visible_status = CASE WHEN v_status = 'pending' THEN 'applied' ELSE v_status END
  WHERE id = v_req.id;

  RETURN public.transition_result(
    v_status, v_completed, v_next, v_next_role, v_skipped, v_needs_review, v_req.employee_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transition_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_request(uuid, text, text) TO authenticated, service_role;

-- transition_reimbursement (0136) ------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_reimbursement(_claim_id uuid, _action text, _comment text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claim public.reimbursement_claims%ROWTYPE;
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_org boolean;
  v_forced boolean;
  v_approving boolean;
  v_new text;
  v_role public.app_role;
  v_rows integer;
BEGIN
  PERFORM public.require_aal2_for_privileged();
  IF _action NOT IN ('approve', 'reject', 'withdraw', 'force_approve', 'force_reject') THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to act on this claim.';
  END IF;
  v_actor := public.current_employee_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
  END IF;

  SELECT * INTO v_claim FROM public.reimbursement_claims WHERE id = _claim_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim not found.';
  END IF;

  IF _action = 'withdraw' THEN
    IF v_claim.employee_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Claim not found.';
    END IF;
    IF v_claim.status <> 'pending' THEN
      RAISE EXCEPTION 'Only a pending claim can be withdrawn.';
    END IF;
    UPDATE public.reimbursement_claims SET status = 'withdrawn'
    WHERE id = v_claim.id AND status = 'pending';
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
    END IF;
    INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, comment)
    VALUES (v_claim.id, 'withdrawn', v_actor, NULLIF(btrim(COALESCE(_comment, '')), ''));
    RETURN jsonb_build_object(
      'status', 'withdrawn', 'claim_id', v_claim.id, 'employee_id', v_claim.employee_id,
      'amount', v_claim.amount, 'forced', false);
  END IF;

  v_approving := _action IN ('approve', 'force_approve');
  v_forced := _action IN ('force_approve', 'force_reject');

  IF NOT v_approving AND btrim(COALESCE(_comment, '')) = '' THEN
    RAISE EXCEPTION 'A reason is required to reject a claim.';
  END IF;
  IF v_claim.status <> 'pending' THEN
    RAISE EXCEPTION 'This claim is already resolved.';
  END IF;
  -- The claimant can never decide their own claim.
  IF v_claim.employee_id = v_actor THEN
    RAISE EXCEPTION 'You cannot approve or reject your own claim.';
  END IF;

  v_org := public.has_org_permission('request.approve');
  IF v_forced THEN
    IF NOT v_org THEN
      RAISE EXCEPTION 'Only HR Admins can force-resolve claims.';
    END IF;
  ELSIF NOT v_org AND NOT public.can('request.approve', v_claim.employee_id) THEN
    RAISE EXCEPTION 'You can''t act on this claim.';
  END IF;

  v_role := CASE
    WHEN public.has_role(v_uid, 'hr_admin') THEN 'hr_admin'::public.app_role
    WHEN public.has_role(v_uid, 'manager') THEN 'manager'::public.app_role
    WHEN public.has_role(v_uid, 'team_lead') THEN 'team_lead'::public.app_role
    WHEN v_org THEN 'hr_admin'::public.app_role
    ELSE 'manager'::public.app_role
  END;

  IF v_approving AND v_claim.needs_second_approval THEN
    IF v_claim.first_approved_by IS NULL THEN
      UPDATE public.reimbursement_claims
      SET first_approved_by = v_actor, first_approved_at = now()
      WHERE id = v_claim.id AND status = 'pending' AND first_approved_by IS NULL;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
      END IF;
      INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, actor_role, comment)
      VALUES (v_claim.id, 'first_approved', v_actor, v_role,
              COALESCE(NULLIF(btrim(COALESCE(_comment, '')), ''),
                       CASE WHEN v_forced THEN 'First approval by HR Admin' ELSE NULL END));
      RETURN jsonb_build_object(
        'status', 'pending', 'awaiting_second_approval', true, 'claim_id', v_claim.id,
        'employee_id', v_claim.employee_id, 'amount', v_claim.amount, 'forced', v_forced);
    END IF;
    IF v_claim.first_approved_by = v_actor THEN
      RAISE EXCEPTION 'You gave the first approval. A different approver must give the second.';
    END IF;
  END IF;

  v_new := CASE WHEN v_approving THEN 'approved' ELSE 'rejected' END;
  UPDATE public.reimbursement_claims
  SET status = v_new, decided_by = v_actor, decided_at = now(),
      decision_comment = NULLIF(btrim(COALESCE(_comment, '')), ''), forced = v_forced
  WHERE id = v_claim.id AND status = 'pending';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'Concurrent modification: this claim was already decided or changed by another user.';
  END IF;

  INSERT INTO public.reimbursement_events (claim_id, action, actor_employee_id, actor_role, comment)
  VALUES (v_claim.id, v_new, v_actor, v_role,
          COALESCE(NULLIF(btrim(COALESCE(_comment, '')), ''),
                   CASE WHEN v_forced THEN 'Decided by HR Admin' ELSE NULL END));

  RETURN jsonb_build_object(
    'status', v_new, 'awaiting_second_approval', false, 'claim_id', v_claim.id,
    'employee_id', v_claim.employee_id, 'amount', v_claim.amount, 'forced', v_forced);
END;
$$;

REVOKE ALL ON FUNCTION public.transition_reimbursement(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_reimbursement(uuid, text, text) TO authenticated, service_role;
