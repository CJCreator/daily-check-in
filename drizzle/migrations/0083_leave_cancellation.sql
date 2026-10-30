-- 0083: leave cancellation (spec 5.1, L3; WP 4.2).
--
-- An approved leave cannot be withdrawn by the employee alone. The employee files a cancellation
-- request, and an approver decides it:
--   request_cancellation   the requester asks to cancel an approved request. The status stays
--                          'approved' and the leave stays in force until an approver decides.
--   approve_cancellation   an approver cancels it: status 'cancelled', the attendance entry is
--                          removed and the balance is restored.
--   reject_cancellation    an approver keeps the leave. A reason is required. The request is open
--                          for a new cancellation request later.
-- withdraw in transition_request now applies to pending requests only.
--
-- A cancellation is refused, when it is filed and again when it is approved, if payroll covering the
-- date is finalized or published for the employee (L3). The check is payroll_locked_for below, which
-- matches payrollLockState (attendance-correction.server.ts).
--
-- Each action runs in one transaction: it locks the request row, checks authority, compares and
-- sets the status, writes the event, syncs the attendance entry and moves the balance (as 0077).

-- 1. Cancellation state on the request. The audit trail is in leave_request_events.
ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS cancellation_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_requested_by uuid REFERENCES public.employees(id) ON DELETE SET NULL;

-- 2. The status vocabulary gains 'cancelled'. NOT VALID, as in 0065: existing rows are not re-checked.
ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_status_check;
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'cancelled')) NOT VALID;

-- A cancellation can only be open or decided on a request that is still approved (or cancelled).
ALTER TABLE public.leave_requests
  DROP CONSTRAINT IF EXISTS leave_requests_cancellation_status_check;
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_cancellation_status_check
  CHECK (cancellation_requested_at IS NULL OR status IN ('approved', 'cancelled')) NOT VALID;

-- 3. Helpers. None is callable by a browser role; transition_request calls them as the owner.

-- True when payroll covering the date is finalized or published for this employee. Same rule as
-- payrollLockState: a locked run whose period covers the date, with a payslip for the employee.
CREATE OR REPLACE FUNCTION public.payroll_locked_for(_employee_id uuid, _date date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.payslips p
    JOIN public.payroll_runs r ON r.id = p.payroll_run_id
    WHERE p.employee_id = _employee_id
      AND r.status IN ('finalized', 'published')
      AND _date BETWEEN r.period_start AND r.period_end
  );
$$;

-- Whether an actor could act on any stage of the request's chain, with the same scope as the
-- stage check in transition_request: a manager of the owner's team may act on manager and team lead
-- stages, and the team lead may act on team lead stages. Org request.approve is checked by the caller.
CREATE OR REPLACE FUNCTION public.can_act_on_chain(
  _chain_id uuid,
  _owner_employee_id uuid,
  _actor_employee_id uuid,
  _uid uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team uuid;
BEGIN
  IF _chain_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT e.team_id INTO v_team FROM public.employees e WHERE e.id = _owner_employee_id;
  IF v_team IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.approval_chain_stages s
    WHERE s.chain_id = _chain_id
      AND (
        (s.approver_role IN ('manager', 'team_lead')
          AND public.has_role(_uid, 'manager')
          AND EXISTS (
            SELECT 1 FROM public.manager_teams mt
            WHERE mt.team_id = v_team AND mt.manager_employee_id = _actor_employee_id))
        OR (s.approver_role = 'team_lead' AND public.is_team_lead_of(v_team))
      )
  );
END;
$$;

-- 4. Cancellation actions. transition_request dispatches to this function after it sets the
--    self-punch flag, so the attendance writes below pass the browser-facing check.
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
      RAISE EXCEPTION 'You can''t act on this step.';
    END IF;

    v_role := CASE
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
    v_weight := public.leave_code_weight(v_req.code_id);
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

REVOKE ALL ON FUNCTION public.payroll_locked_for(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_act_on_chain(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transition_cancellation(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 5. transition_request: the same engine as 0077, plus the cancellation actions. Changes:
--    * the three cancellation actions are dispatched to transition_cancellation;
--    * withdraw applies to a pending request only. An approved leave needs a cancellation request.
--    Everything else is unchanged from 0077.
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
  IF _action NOT IN (
    'approve', 'approve_complete', 'reject', 'withdraw', 'force_approve', 'force_reject', 'timeout',
    'request_cancellation', 'approve_cancellation', 'reject_cancellation'
  ) THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;

  -- Skip the browser-facing self-punch check for this transaction only (see 0077 section 2).
  PERFORM set_config('kiro.transition_request', 'on', true);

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

  -- Attendance entry and leave balance follow the final status.
  IF v_status = 'approved' THEN
    INSERT INTO public.attendance_entries (employee_id, date, code_id, note, approval_state, leave_request_id)
    VALUES (v_req.employee_id, v_req.date, v_req.code_id, v_req.note, 'approved', v_req.id)
    ON CONFLICT (employee_id, date) DO UPDATE SET
      code_id = EXCLUDED.code_id,
      note = EXCLUDED.note,
      approval_state = EXCLUDED.approval_state,
      leave_request_id = EXCLUDED.leave_request_id;

    IF v_became_approved THEN
      v_year := EXTRACT(YEAR FROM v_req.date)::integer;
      v_weight := public.leave_code_weight(v_req.code_id);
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
