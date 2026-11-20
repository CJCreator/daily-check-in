ALTER TABLE public.payroll_runs
  ADD COLUMN IF NOT EXISTS prepared_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id uuid;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES ('admin', 'payroll.publish', 'org')
ON CONFLICT (role_key, permission_key) DO NOTHING;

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
      RAISE EXCEPTION 'This run has no recorded preparer. Finalize it again before publishing.';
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

DROP TRIGGER IF EXISTS trg_payroll_runs_finalized_guard ON public.payroll_runs;
CREATE TRIGGER trg_payroll_runs_finalized_guard
  BEFORE UPDATE OR DELETE ON public.payroll_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_run_transition();

CREATE OR REPLACE FUNCTION public.guard_payslip_finalized()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_old_status text;
  v_new_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
    IF v_old_status = 'finalized' THEN
      RAISE EXCEPTION 'Cannot delete payslips of a finalized payroll run.';
    END IF;
    RETURN OLD;
  END IF;

  SELECT status INTO v_new_status FROM public.payroll_runs WHERE id = NEW.payroll_run_id;

  IF TG_OP = 'INSERT' THEN
    IF v_new_status IN ('finalized', 'published') THEN
      RAISE EXCEPTION 'Cannot add payslips to a finalized payroll run.';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.payroll_run_id IS DISTINCT FROM NEW.payroll_run_id
     AND v_new_status IN ('finalized', 'published') THEN
    RAISE EXCEPTION 'Cannot add payslips to a finalized payroll run.';
  END IF;

  SELECT status INTO v_old_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
  IF v_old_status = 'finalized' THEN
    IF NEW.pdf_url IS NOT NULL
       AND (to_jsonb(NEW) - 'pdf_url') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pdf_url') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot modify payslips of a finalized payroll run.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payslips_finalized_guard ON public.payslips;
CREATE TRIGGER trg_payslips_finalized_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.payslips
  FOR EACH ROW EXECUTE FUNCTION public.guard_payslip_finalized();

CREATE OR REPLACE FUNCTION public.guard_payroll_override_finalized()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status INTO v_status FROM public.payroll_runs WHERE id = OLD.payroll_run_id;
  ELSE
    SELECT status INTO v_status FROM public.payroll_runs WHERE id = NEW.payroll_run_id;
  END IF;
  IF v_status IN ('finalized', 'published') THEN
    RAISE EXCEPTION 'Cannot change blocker overrides of a finalized payroll run.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_run_overrides_finalized_guard ON public.payroll_run_overrides;
CREATE TRIGGER trg_payroll_run_overrides_finalized_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.payroll_run_overrides
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_override_finalized();

CREATE OR REPLACE FUNCTION public.finalize_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.has_org_permission('payroll.run') THEN
    RAISE EXCEPTION 'Only HR / Admin can do this.';
  END IF;
  UPDATE public.payroll_runs
     SET status = 'finalized', finalized_at = now()
   WHERE id = _run_id AND status = 'draft';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a draft run can be finalized.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_payroll_run(_run_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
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

REVOKE ALL ON FUNCTION public.finalize_payroll_run(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.publish_payroll_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_payroll_run(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_payroll_run(uuid) TO authenticated;

ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS cancellation_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_requested_by uuid REFERENCES public.employees(id) ON DELETE SET NULL;

ALTER TABLE public.leave_requests DROP CONSTRAINT IF EXISTS leave_requests_status_check;
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn', 'cancelled')) NOT VALID;

ALTER TABLE public.leave_requests
  DROP CONSTRAINT IF EXISTS leave_requests_cancellation_status_check;
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_cancellation_status_check
  CHECK (cancellation_requested_at IS NULL OR status IN ('approved', 'cancelled')) NOT VALID;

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
    IF v_req.employee_id = v_actor THEN
      RAISE EXCEPTION 'You cannot approve or reject your own request.';
    END IF;
    IF _action = 'reject_cancellation' AND btrim(COALESCE(_comment, '')) = '' THEN
      RAISE EXCEPTION 'A reason is required to reject a request.';
    END IF;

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

ALTER TABLE public.fnf_settlements
  ADD COLUMN IF NOT EXISTS prepared_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id uuid;

CREATE OR REPLACE FUNCTION public.guard_fnf_settlement_second_person()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.prepared_by_user_id := NULL;
    NEW.confirmed_by_user_id := NULL;
    IF NEW.status = 'settled' AND v_uid IS NOT NULL THEN
      RAISE EXCEPTION 'A full and final settlement must be prepared first, then confirmed by a different user.';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'settled' THEN
    RAISE EXCEPTION 'Settled F&F separation records are permanently locked and cannot be modified or deleted.';
  END IF;

  IF NEW.status = 'settled' THEN
    IF v_uid IS NULL THEN
      IF OLD.prepared_by_user_id IS NULL
         OR NEW.confirmed_by_user_id IS NULL
         OR NEW.confirmed_by_user_id = OLD.prepared_by_user_id THEN
        RAISE EXCEPTION 'Confirming a full and final settlement needs a different signed-in HR or Admin user.';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT public.has_org_permission('fnf.settle') THEN
      RAISE EXCEPTION 'Only HR / Admin can settle full and final payments.';
    END IF;
    IF OLD.prepared_by_user_id IS NULL THEN
      RAISE EXCEPTION 'This settlement has no recorded preparer. Prepare it again before confirming.';
    END IF;
    IF v_uid = OLD.prepared_by_user_id THEN
      RAISE EXCEPTION 'The person who prepared this settlement cannot confirm it. A different HR or Admin user must confirm.';
    END IF;
    NEW.confirmed_by_user_id := v_uid;
    RETURN NEW;
  END IF;

  NEW.confirmed_by_user_id := NULL;

  IF NEW.prepared_by_user_id IS NOT NULL
     AND NEW.prepared_by_user_id IS DISTINCT FROM OLD.prepared_by_user_id THEN
    IF v_uid IS NOT NULL THEN
      IF NOT public.has_org_permission('fnf.settle') THEN
        RAISE EXCEPTION 'Only HR / Admin can prepare full and final settlements.';
      END IF;
      NEW.prepared_by_user_id := v_uid;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fnf_settlements_second_person ON public.fnf_settlements;
CREATE TRIGGER trg_fnf_settlements_second_person
  BEFORE INSERT OR UPDATE ON public.fnf_settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_fnf_settlement_second_person();

REVOKE EXECUTE ON FUNCTION public.guard_payroll_run_transition() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payslip_finalized() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_payroll_override_finalized() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_fnf_settlement_second_person() FROM PUBLIC, anon, authenticated;