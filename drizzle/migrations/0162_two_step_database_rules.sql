-- 0162: a password-only HR or Admin session cannot read or change data directly.
--
-- What: two_step_satisfied() is the rule of require_aal2_for_privileged() (0141) as a yes/no.
-- Every table in public that has row-level security, and storage.objects, gets a restrictive
-- policy using it, so it narrows the existing policies and grants nothing. At the password-only
-- level an HR or Admin user still reads their own employee row, their own roles and the company
-- profile, which the sign-in, set-up and password screens need. request_regularization (0086)
-- is SECURITY DEFINER, so it gets the check inside; the body is otherwise unchanged.
-- Staff without the hr_admin or admin role, the service role and scheduled jobs are unaffected.
--
-- Why: one rule for every table and private file, so a new function cannot forget it.
--
-- A table created later must add the same policy.
--
-- Undo: for each table, DROP POLICY IF EXISTS "two-step sign-in required" ON <table>; re-run the
-- request_regularization block of 0086; DROP FUNCTION IF EXISTS public.two_step_satisfied();

CREATE OR REPLACE FUNCTION public.two_step_satisfied()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NULL
    OR coalesce(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2'
    OR NOT EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid() AND ur.role::text IN ('hr_admin', 'admin')
    );
$$;

REVOKE ALL ON FUNCTION public.two_step_satisfied() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.two_step_satisfied() TO authenticated, service_role;

DO $$
DECLARE
  t record;
  v_read text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p')
      AND c.relrowsecurity
      AND c.relname <> 'company_profile'
  LOOP
    v_read := '(SELECT public.two_step_satisfied())';
    IF t.relname IN ('employees', 'user_roles') THEN
      v_read := v_read || ' OR user_id = (SELECT auth.uid())';
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS "two-step sign-in required" ON public.%I', t.relname);
    EXECUTE format(
      'CREATE POLICY "two-step sign-in required" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (%s) WITH CHECK ((SELECT public.two_step_satisfied()))',
      t.relname, v_read);
  END LOOP;
END;
$$;

-- The logo is readable before two-step; adding, changing or deleting any file is not.
DROP POLICY IF EXISTS "two-step sign-in required" ON storage.objects;
CREATE POLICY "two-step sign-in required" ON storage.objects
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id = 'branding' OR (SELECT public.two_step_satisfied()));
DROP POLICY IF EXISTS "two-step sign-in required to add" ON storage.objects;
CREATE POLICY "two-step sign-in required to add" ON storage.objects
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.two_step_satisfied()));
DROP POLICY IF EXISTS "two-step sign-in required to change" ON storage.objects;
CREATE POLICY "two-step sign-in required to change" ON storage.objects
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.two_step_satisfied()))
  WITH CHECK ((SELECT public.two_step_satisfied()));
DROP POLICY IF EXISTS "two-step sign-in required to delete" ON storage.objects;
CREATE POLICY "two-step sign-in required to delete" ON storage.objects
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.two_step_satisfied()));

-- request_regularization (0086) -------------------------------------------------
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
  PERFORM public.require_aal2_for_privileged();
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

  -- Land on the first stage with an active approver, as the leave flow does. With none, the last stage.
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

REVOKE ALL ON FUNCTION public.regularization_date_allowed(uuid, date) FROM PUBLIC, anon, authenticated;
