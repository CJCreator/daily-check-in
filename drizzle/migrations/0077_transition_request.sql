-- 0077: one request engine (spec 5.1, WP 4.1).
--
-- Leave decisions, withdrawals and timeout sweeps move a request's status only through
-- public.transition_request. Each call runs in one transaction: it locks the request row, checks who
-- may act, moves the stage or resolves the request, writes the events, syncs the attendance entry
-- and moves the leave balance. An error anywhere rolls the whole call back (L12).
--
-- Rules:
--   * "Approved" means the last actionable stage was approved (L4). A stage decision leaves the
--     request pending and its attendance entry in the pending state.
--   * A stage with no active approver other than the requester is recorded as skipped. An HR stage
--     with nobody to act, and no later stage, is never approved by default: the request stays on
--     that stage with a needs_review event (L5).
--   * The requester can never decide their own request (L5).
--   * A final stage cannot carry a timeout (L6). A trigger enforces it.

-- 1. Final stage cannot time out (L6). Clear any existing violations first.
UPDATE public.approval_chain_stages s
SET timeout_days = NULL
WHERE s.timeout_days IS NOT NULL
  AND s.stage_order = (
    SELECT max(f.stage_order) FROM public.approval_chain_stages f WHERE f.chain_id = s.chain_id
  );

-- AFTER row trigger: it sees the table as the statement left it, so a multi-row save is judged on
-- its end state. Deleting stages can also make a timed stage the last one, so DELETE is covered.
CREATE OR REPLACE FUNCTION public.enforce_final_stage_no_timeout()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chain uuid;
  v_last_timeout integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_chain := OLD.chain_id;
  ELSE
    v_chain := NEW.chain_id;
  END IF;

  SELECT s.timeout_days INTO v_last_timeout
  FROM public.approval_chain_stages s
  WHERE s.chain_id = v_chain
  ORDER BY s.stage_order DESC
  LIMIT 1;

  IF v_last_timeout IS NOT NULL THEN
    RAISE EXCEPTION 'The final approval stage cannot have an auto-approve timeout.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER approval_chain_stages_final_no_timeout
  AFTER INSERT OR UPDATE OR DELETE ON public.approval_chain_stages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_final_stage_no_timeout();

-- 2. The self-punch trigger (0072) checks the browser caller. A stage approver writing someone
--    else's leave entry is not that caller, so transition_request sets a transaction-local flag that
--    skips this check. transition_request does its own authority check. The body is 0072 plus the
--    flag test.
CREATE OR REPLACE FUNCTION public.enforce_attendance_self_punch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_privileged boolean;
  v_requires_approval boolean;
  v_self_punchable boolean;
BEGIN
  IF current_setting('kiro.transition_request', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Privileged writers may enter any code: HR, the team's manager, or the employee's skip-level manager.
  SELECT public.has_role(auth.uid(), 'hr_admin')
      OR public.can_manage_team(e.team_id)
      OR public.can_override(NEW.employee_id)
    INTO v_privileged
  FROM public.employees e WHERE e.id = NEW.employee_id;

  IF COALESCE(v_privileged, false) THEN
    RETURN NEW;
  END IF;

  SELECT requires_approval, self_punchable
    INTO v_requires_approval, v_self_punchable
  FROM public.attendance_codes WHERE id = NEW.code_id;

  IF v_requires_approval IS NULL THEN
    RAISE EXCEPTION 'Unknown attendance code.';
  END IF;

  IF v_requires_approval OR NOT v_self_punchable THEN
    RAISE EXCEPTION 'This attendance code cannot be self-marked.';
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Helpers. None of them is callable by a browser role; transition_request calls them as the owner.

-- Who could act on a stage for this employee's request. Mirrors stageApproverUserIds (notify.server.ts):
-- HR stages use every HR user; other stages use the team's managers, plus the team lead for a team
-- lead stage. The requester is never counted, and the account must be an active employee.
CREATE OR REPLACE FUNCTION public.stage_has_approver(_role public.app_role, _owner_employee_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_user uuid;
  v_team uuid;
  v_found boolean;
BEGIN
  SELECT e.user_id, e.team_id INTO v_owner_user, v_team
  FROM public.employees e WHERE e.id = _owner_employee_id;

  IF _role = 'hr_admin' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.role = 'hr_admin'
        AND ur.user_id IS DISTINCT FROM v_owner_user
        AND public.has_role(ur.user_id, 'hr_admin')
    ) INTO v_found;
    RETURN v_found;
  END IF;

  IF v_team IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.user_id IS NOT NULL
      AND e.user_id IS DISTINCT FROM v_owner_user
      AND e.status = 'active'
      AND e.active
      AND (
        e.id IN (SELECT mt.manager_employee_id FROM public.manager_teams mt WHERE mt.team_id = v_team)
        OR (_role = 'team_lead' AND e.id IN (SELECT t.lead_employee_id FROM public.teams t WHERE t.id = v_team))
      )
  ) INTO v_found;
  RETURN v_found;
END;
$$;

-- Day weight of a leave code. Same values as weightOf() / CODE_WEIGHT in attendance.ts.
CREATE OR REPLACE FUNCTION public.leave_code_weight(_code_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT CASE c.short_code WHEN 'HCL' THEN 0.5 ELSE 1 END FROM public.attendance_codes c WHERE c.id = _code_id),
    1
  );
$$;

-- The balance row for (employee, code, year), locked for update. Creates it when missing, using the
-- same rule as getOrInitializeLeaveBalance (leave-balance.server.ts): carry forward the previous
-- year's closing balance for this code, capped by the code's max_carry_forward. The cap comes from
-- the team's leave rule, else the org rule, else salary_rules (only when exactly one org row exists),
-- else 3.
CREATE OR REPLACE FUNCTION public.lock_leave_balance(_employee_id uuid, _code_id uuid, _year integer)
RETURNS public.leave_balances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.leave_balances%ROWTYPE;
  v_prev public.leave_balances%ROWTYPE;
  v_team uuid;
  v_cap numeric;
  v_carried numeric := 0;
  v_prev_closing numeric;
BEGIN
  SELECT * INTO v_row FROM public.leave_balances
  WHERE employee_id = _employee_id AND code_id = _code_id AND year = _year
  FOR UPDATE;
  IF FOUND THEN
    RETURN v_row;
  END IF;

  SELECT * INTO v_prev FROM public.leave_balances
  WHERE employee_id = _employee_id AND code_id = _code_id AND year = _year - 1;
  IF FOUND THEN
    v_prev_closing := v_prev.carried_forward_days + v_prev.accrued_days - v_prev.used_days;
    IF v_prev_closing > 0 THEN
      SELECT e.team_id INTO v_team FROM public.employees e WHERE e.id = _employee_id;
      v_cap := NULL;
      IF v_team IS NOT NULL THEN
        SELECT lr.max_carry_forward INTO v_cap FROM public.leave_rules lr
        WHERE lr.code_id = _code_id AND lr.team_id = v_team LIMIT 1;
      END IF;
      IF v_cap IS NULL THEN
        SELECT lr.max_carry_forward INTO v_cap FROM public.leave_rules lr
        WHERE lr.code_id = _code_id AND lr.team_id IS NULL LIMIT 1;
      END IF;
      IF v_cap IS NULL THEN
        IF (SELECT count(*) FROM public.salary_rules sr WHERE sr.team_id IS NULL) = 1 THEN
          SELECT sr.max_cl_carry_forward INTO v_cap FROM public.salary_rules sr WHERE sr.team_id IS NULL;
        END IF;
        v_cap := COALESCE(v_cap, 3);
      END IF;
      v_carried := LEAST(v_prev_closing, v_cap);
    END IF;
  END IF;

  INSERT INTO public.leave_balances (employee_id, year, code_id, carried_forward_days, accrued_days, used_days)
  VALUES (_employee_id, _year, _code_id, v_carried, 0, 0)
  ON CONFLICT (employee_id, code_id, year) DO NOTHING;

  SELECT * INTO v_row FROM public.leave_balances
  WHERE employee_id = _employee_id AND code_id = _code_id AND year = _year
  FOR UPDATE;
  RETURN v_row;
END;
$$;

-- The JSON the caller gets back. visible_status follows the status: a pending request is "applied".
CREATE OR REPLACE FUNCTION public.transition_result(
  _status text,
  _completed integer,
  _next_order integer,
  _next_role text,
  _skipped integer[],
  _needs_review boolean,
  _owner uuid
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'status', _status,
    'visible_status', CASE WHEN _status = 'pending' THEN 'applied' ELSE _status END,
    'stage_order_completed', _completed,
    'next_stage_order', _next_order,
    'skipped_stage_orders', to_jsonb(COALESCE(_skipped, '{}'::integer[])),
    'needs_review', _needs_review,
    'owner_employee_id', _owner,
    'approver_role_of_next_stage', _next_role,
    'notify_admin', _needs_review
  );
$$;

REVOKE ALL ON FUNCTION public.stage_has_approver(public.app_role, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.leave_code_weight(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lock_leave_balance(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transition_result(text, integer, integer, text, integer[], boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_final_stage_no_timeout() FROM PUBLIC, anon, authenticated;

-- 4. The one entry point.
--
-- _action:
--   approve          approve the current stage (the request advances or, if nothing is left, is approved)
--   approve_complete approve every remaining stage in one go (HR / Admin only)
--   reject           reject at the current stage (a reason is required)
--   withdraw         the requester withdraws a pending or approved request
--   force_approve / force_reject
--                    resolve a request that has no current stage (HR / Admin only)
--   timeout          the scheduler moves an overdue, non-final stage on (service role only)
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
  IF _action NOT IN ('approve', 'approve_complete', 'reject', 'withdraw', 'force_approve', 'force_reject', 'timeout') THEN
    RAISE EXCEPTION 'Unknown action.';
  END IF;

  -- Skip the browser-facing self-punch check for this transaction only (see 0077 section 2).
  PERFORM set_config('kiro.transition_request', 'on', true);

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
    IF v_status NOT IN ('pending', 'approved') THEN
      RAISE EXCEPTION 'Only a request in progress or approved can be withdrawn.';
    END IF;

    UPDATE public.leave_requests SET status = 'withdrawn'
    WHERE id = v_req.id AND status IN ('pending', 'approved');
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'Could not withdraw request: it may have already been updated.';
    END IF;

    INSERT INTO public.leave_request_events (request_id, action, actor_employee_id)
    VALUES (v_req.id, 'withdrawn', v_actor);
    v_status := 'withdrawn';

    IF v_req.status = 'approved' THEN
      v_year := EXTRACT(YEAR FROM v_req.date)::integer;
      v_weight := public.leave_code_weight(v_req.code_id);
      v_bal := public.lock_leave_balance(v_req.employee_id, v_req.code_id, v_year);
      UPDATE public.leave_balances
      SET used_days = GREATEST(0, used_days - v_weight), updated_at = now()
      WHERE id = v_bal.id;
    END IF;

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
