-- 0167: an Admin can decide the only HR person's own leave.
--
-- What: nobody could decide leave raised by the sole HR user. admin_may_decide_request() says yes
-- only for an Admin who is not the requester, when the requester is HR, no other active HR person
-- exists, and the request is waiting on the HR step (or has no step, or is a cancellation).
-- transition_request (from 0141) and transition_cancellation (from 0135) accept that answer and
-- write an audit_logs row in the same transaction.
-- Why: owner decision, issue 60.
-- Undo: re-run transition_request from 0141 and transition_cancellation from 0135, then
--   DROP FUNCTION IF EXISTS public.admin_may_decide_request(uuid, uuid);

CREATE OR REPLACE FUNCTION public.admin_may_decide_request(_request_id uuid, _actor_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.leave_requests q
    JOIN public.employees o ON o.id = q.employee_id
    WHERE q.id = _request_id
      AND q.request_kind = 'leave'
      AND o.user_id IS DISTINCT FROM _actor_user_id
      AND public.has_role(_actor_user_id, 'admin')
      AND public.has_role(o.user_id, 'hr_admin')
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.employees e ON e.user_id = ur.user_id
        WHERE ur.role = 'hr_admin'
          AND ur.user_id <> o.user_id
          AND e.active
          AND e.status = 'active'
          AND public.has_role(ur.user_id, 'hr_admin')
      )
      AND (
        q.status <> 'pending'
        OR NOT EXISTS (
          SELECT 1 FROM public.approval_chain_stages s
          WHERE s.chain_id = q.chain_id AND s.stage_order = q.current_stage
            AND s.approver_role <> 'hr_admin'
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.admin_may_decide_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_may_decide_request(uuid, uuid) TO service_role;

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
  v_standin boolean := false;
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
    v_standin := NOT v_org AND _action <> 'approve_complete'
      AND public.admin_may_decide_request(v_req.id, v_uid);

    IF NOT v_has_stage THEN
      IF NOT v_org AND NOT v_standin THEN
        IF _action IN ('force_approve', 'force_reject') THEN
          RAISE EXCEPTION 'Only HR Admins can force-resolve requests.';
        ELSIF v_req.chain_id IS NULL THEN
          RAISE EXCEPTION 'This request has no approval chain.';
        ELSE
          RAISE EXCEPTION 'This request''s approval step no longer exists.';
        END IF;
      END IF;
      v_forced := true;
      v_actor_role := CASE WHEN v_standin THEN 'admin' ELSE 'hr_admin' END::public.app_role;
    ELSIF _action IN ('force_approve', 'force_reject') THEN
      RAISE EXCEPTION 'This request still has an approval step. Decide that step instead.';
    ELSE
      IF _action = 'approve_complete' AND NOT v_org THEN
        RAISE EXCEPTION 'Only HR Admins can approve every remaining step.';
      END IF;
      IF NOT v_org AND NOT v_standin THEN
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
        WHEN v_standin THEN 'admin'::public.app_role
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
        VALUES (v_req.id, NULL, 'approved', v_actor, v_actor_role,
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
        VALUES (v_req.id, NULL, 'rejected', v_actor, v_actor_role, _comment);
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

  IF v_standin THEN
    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (v_uid, 'admin_decided_sole_hr_leave', 'leave_requests', v_req.id::text,
            jsonb_build_object('employeeId', v_req.employee_id, 'date', v_req.date,
                               'decision', _action, 'outcome', v_status));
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

CREATE OR REPLACE FUNCTION public.transition_cancellation(_request_id uuid, _action text, _comment text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.leave_requests%ROWTYPE;
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_org boolean := false;
  v_role public.app_role;
  v_bal public.leave_balances%ROWTYPE;
  v_rows integer;
  v_year integer;
  v_weight numeric;
  v_standin boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to act on this request.';
  END IF;
  v_actor := public.current_employee_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
  END IF;

  SELECT * INTO v_req FROM public.leave_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found.';
  END IF;

  IF _action = 'request_cancellation' THEN
    IF v_req.employee_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Request not found.';
    END IF;
    IF v_req.status <> 'approved' THEN
      RAISE EXCEPTION 'Only an approved leave can be cancelled. Withdraw a pending request instead.';
    END IF;
    IF v_req.cancellation_requested_at IS NOT NULL THEN
      RAISE EXCEPTION 'A cancellation has already been requested for this leave.';
    END IF;
    IF public.payroll_locked_for(v_req.employee_id, v_req.date) THEN
      RAISE EXCEPTION 'Payroll for % is finalized, so this leave can''t be cancelled.', v_req.date;
    END IF;

    UPDATE public.leave_requests
    SET cancellation_requested_at = now(), cancellation_requested_by = v_actor
    WHERE id = v_req.id AND status = 'approved' AND cancellation_requested_at IS NULL;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Concurrent modification: this request was already decided or changed by another user.';
    END IF;

    INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, comment)
    VALUES (v_req.id, NULL, 'cancellation_requested', v_actor, _comment);

    RETURN public.transition_result('approved', NULL, NULL, NULL, '{}'::integer[], false, v_req.employee_id)
      || jsonb_build_object('cancellation', 'requested');

  ELSIF _action IN ('approve_cancellation', 'reject_cancellation') THEN
    IF v_req.status <> 'approved' OR v_req.cancellation_requested_at IS NULL THEN
      RAISE EXCEPTION 'No cancellation is waiting for a decision on this request.';
    END IF;
    -- The requester can never decide their own request (L5).
    IF v_req.employee_id = v_actor THEN
      RAISE EXCEPTION 'You cannot approve or reject your own request.';
    END IF;
    IF _action = 'reject_cancellation' AND btrim(COALESCE(_comment, '')) = '' THEN
      RAISE EXCEPTION 'A reason is required to reject a request.';
    END IF;

    -- Same authority as the original request: org request.approve, or an approver of the chain.
    v_org := public.has_org_permission('request.approve');
    IF NOT v_org AND NOT public.can_act_on_chain(v_req.chain_id, v_req.employee_id, v_actor, v_uid) THEN
      v_standin := public.admin_may_decide_request(v_req.id, v_uid);
      IF NOT v_standin THEN
        RAISE EXCEPTION 'You can''t act on this step.';
      END IF;
      INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (v_uid, 'admin_decided_sole_hr_leave', 'leave_requests', v_req.id::text,
              jsonb_build_object('employeeId', v_req.employee_id, 'date', v_req.date,
                                 'decision', _action));
    END IF;

    v_role := CASE
      WHEN v_standin THEN 'admin'::public.app_role
      WHEN public.has_role(v_uid, 'hr_admin') THEN 'hr_admin'::public.app_role
      WHEN public.has_role(v_uid, 'manager') THEN 'manager'::public.app_role
      WHEN public.has_role(v_uid, 'team_lead') THEN 'team_lead'::public.app_role
      WHEN v_org THEN 'hr_admin'::public.app_role
      ELSE 'manager'::public.app_role
    END;

    IF _action = 'reject_cancellation' THEN
      -- Keep the leave. Clear the open request so the employee can ask again later.
      UPDATE public.leave_requests
      SET cancellation_requested_at = NULL, cancellation_requested_by = NULL
      WHERE id = v_req.id AND status = 'approved' AND cancellation_requested_at IS NOT NULL;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows = 0 THEN
        RAISE EXCEPTION 'Concurrent modification: this request was already decided or changed by another user.';
      END IF;

      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, NULL, 'cancellation_rejected', v_actor, v_role, _comment);

      RETURN public.transition_result('approved', NULL, NULL, NULL, '{}'::integer[], false, v_req.employee_id)
        || jsonb_build_object('cancellation', 'rejected');
    END IF;

    -- approve_cancellation. Payroll may have been finalized since the request was filed.
    IF public.payroll_locked_for(v_req.employee_id, v_req.date) THEN
      RAISE EXCEPTION 'Payroll for % is finalized, so this leave can''t be cancelled.', v_req.date;
    END IF;

    UPDATE public.leave_requests SET status = 'cancelled', visible_status = 'cancelled'
    WHERE id = v_req.id AND status = 'approved' AND cancellation_requested_at IS NOT NULL;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Concurrent modification: this request was already decided or changed by another user.';
    END IF;

    INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
    VALUES (v_req.id, NULL, 'cancellation_approved', v_actor, v_role, _comment);

    -- The leave no longer applies: remove its attendance entry and give the days back.
    DELETE FROM public.attendance_entries WHERE leave_request_id = v_req.id;

    v_year := EXTRACT(YEAR FROM v_req.date)::integer;
    v_weight := public.leave_code_weight(v_req.code_id, v_req.slot);
    v_bal := public.lock_leave_balance(v_req.employee_id, v_req.code_id, v_year);
    UPDATE public.leave_balances
    SET used_days = GREATEST(0, used_days - v_weight), updated_at = now()
    WHERE id = v_bal.id;

    RETURN public.transition_result('cancelled', NULL, NULL, NULL, '{}'::integer[], false, v_req.employee_id)
      || jsonb_build_object('cancellation', 'approved');
  END IF;

  RAISE EXCEPTION 'Unknown action.';
END;
$$;

REVOKE ALL ON FUNCTION public.transition_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_request(uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.transition_cancellation(uuid, text, text) FROM PUBLIC, anon, authenticated;
