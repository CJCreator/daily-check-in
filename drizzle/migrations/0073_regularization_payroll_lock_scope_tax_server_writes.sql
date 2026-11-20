ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS request_kind text NOT NULL DEFAULT 'leave';

ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_request_kind_check;
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_request_kind_check
  CHECK (request_kind IN ('leave', 'regularization'));

CREATE OR REPLACE FUNCTION public.regularization_date_allowed(_employee uuid, _date date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _date < (now() AT TIME ZONE 'Asia/Kolkata')::date
    AND _date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 30
    AND NOT public.payroll_locked_for(_employee, _date);
$$;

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

  PERFORM set_config('kiro.transition_request', 'on', true);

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
    IF _action IN ('reject', 'force_reject') AND btrim(COALESCE(_comment, '')) = '' THEN
      RAISE EXCEPTION 'A reason is required to reject a request.';
    END IF;
    IF v_status <> 'pending' THEN
      RAISE EXCEPTION 'This request is already resolved.';
    END IF;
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
      v_completed := v_stage.stage_order;
      INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, v_stage.stage_order, 'approved', v_actor, v_actor_role, _comment);
    END IF;
  END IF;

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

  IF v_status = 'approved' THEN
    INSERT INTO public.attendance_entries (employee_id, date, code_id, note, approval_state, leave_request_id)
    VALUES (v_req.employee_id, v_req.date, v_req.code_id, v_req.note, 'approved', v_req.id)
    ON CONFLICT (employee_id, date) DO UPDATE SET
      code_id = EXCLUDED.code_id,
      note = EXCLUDED.note,
      approval_state = EXCLUDED.approval_state,
      leave_request_id = EXCLUDED.leave_request_id;

    IF v_became_approved AND v_req.request_kind <> 'regularization' THEN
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

CREATE OR REPLACE FUNCTION public.request_regularization(
  _employee uuid,
  _date date,
  _code_id uuid,
  _reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor uuid;
  v_team uuid;
  v_code public.attendance_codes%ROWTYPE;
  v_reason text := btrim(COALESCE(_reason, ''));
  v_chain uuid;
  v_landing integer;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to request a correction.';
  END IF;
  v_actor := public.current_employee_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Your account isn''t linked to an employee record.';
  END IF;
  IF _employee IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'You can only request a correction for yourself.';
  END IF;
  IF v_reason = '' THEN
    RAISE EXCEPTION 'A reason is required for an attendance correction.';
  END IF;
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'The reason must be 500 characters or fewer.';
  END IF;

  SELECT * INTO v_code FROM public.attendance_codes WHERE id = _code_id;
  IF NOT FOUND OR v_code.archived THEN
    RAISE EXCEPTION 'That status code isn''t available.';
  END IF;
  IF v_code.payroll_treatment = 'leave_deduction' THEN
    RAISE EXCEPTION 'Leave codes are requested through the leave flow.';
  END IF;

  IF NOT public.regularization_date_allowed(_employee, _date) THEN
    IF public.payroll_locked_for(_employee, _date) THEN
      RAISE EXCEPTION 'Payroll for % is finalized, so this day can''t be corrected.', _date;
    END IF;
    RAISE EXCEPTION 'A correction can only be requested for a past day in the last 30 days.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance_entries
    WHERE employee_id = _employee AND date = _date AND approval_state = 'approved'
  ) THEN
    RAISE EXCEPTION 'Attendance for % is already marked.', _date;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.leave_requests
    WHERE employee_id = _employee AND date = _date AND status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'There is already a request for %.', _date;
  END IF;

  SELECT e.team_id INTO v_team FROM public.employees e WHERE e.id = _employee;
  SELECT c.id INTO v_chain FROM public.approval_chains c
  WHERE c.code_id = _code_id AND (c.team_id = v_team OR c.team_id IS NULL)
  ORDER BY (c.team_id IS NULL)
  LIMIT 1;

  SELECT s.stage_order INTO v_landing FROM public.approval_chain_stages s
  WHERE s.chain_id = v_chain AND public.stage_has_approver(s.approver_role, _employee)
  ORDER BY s.stage_order
  LIMIT 1;
  IF v_landing IS NULL THEN
    SELECT max(s.stage_order) INTO v_landing FROM public.approval_chain_stages s WHERE s.chain_id = v_chain;
  END IF;

  INSERT INTO public.leave_requests (
    employee_id, code_id, date, note, chain_id, current_stage, status, visible_status,
    stage_entered_at, request_kind
  )
  VALUES (
    _employee, _code_id, _date, v_reason, v_chain, COALESCE(v_landing, 1), 'pending', 'applied',
    now(), 'regularization'
  )
  RETURNING id INTO v_id;

  INSERT INTO public.leave_request_events (request_id, stage_order, action, actor_employee_id, comment)
  VALUES (v_id, NULL, 'submitted', v_actor, v_reason);

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_regularization(uuid, date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_regularization(uuid, date, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.payroll_locked_for(_employee_id uuid, _date date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.payroll_runs r
    WHERE r.status IN ('finalized', 'published')
      AND _date BETWEEN r.period_start AND r.period_end
  );
$$;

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
    IF v_uid = OLD.prepared_by_user_id THEN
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

COMMENT ON TABLE public.demo_requests IS 'DEPRECATED: public demo-request flow removed, table scheduled for removal';

DROP POLICY IF EXISTS "tax declarations readable by owner or admin" ON public.employee_tax_declarations;
DROP POLICY IF EXISTS "tax declarations readable by owner or hr" ON public.employee_tax_declarations;
CREATE POLICY "tax declarations readable by owner or hr" ON public.employee_tax_declarations
  FOR SELECT TO authenticated
  USING (
    public.has_org_permission('salary.view')
    OR employee_id = public.current_employee_id()
  );

DROP POLICY IF EXISTS "tax declarations editable by owner or admin" ON public.employee_tax_declarations;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.employee_tax_declarations FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payroll_ytd_accumulators FROM authenticated, anon;
REVOKE SELECT ON public.employee_tax_declarations FROM anon;
REVOKE SELECT ON public.payroll_ytd_accumulators FROM anon;

GRANT SELECT ON public.employee_tax_declarations TO authenticated;
GRANT SELECT ON public.payroll_ytd_accumulators TO authenticated;
GRANT ALL ON public.employee_tax_declarations TO service_role;
GRANT ALL ON public.payroll_ytd_accumulators TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employee_tax_declarations_fy_format'
  ) THEN
    ALTER TABLE public.employee_tax_declarations
      ADD CONSTRAINT employee_tax_declarations_fy_format
      CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$') NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payroll_ytd_accumulators_fy_format'
  ) THEN
    ALTER TABLE public.payroll_ytd_accumulators
      ADD CONSTRAINT payroll_ytd_accumulators_fy_format
      CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$') NOT VALID;
  END IF;
END $$;