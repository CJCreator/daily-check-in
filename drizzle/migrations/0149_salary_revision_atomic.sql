-- 0149: Salary revision in one transaction. record_salary_revision(...) writes everything a
-- Salary Revision writes, in one database transaction, so a failure part way leaves nothing
-- changed.
--
-- What it does, in order, under a row lock on the employee:
--   * refuses if the salary or the latest revision date changed since the caller planned it
--     (_expected_salary, _expected_latest), so a stale plan cannot overwrite a newer one;
--   * refuses an effective date on or before the latest revision;
--   * raises the arrears as pending adjustments (payroll_one_time_lines, kind 'adjustment');
--   * writes the starting row, closes the open history row, writes the new row;
--   * sets employees.base_salary;
--   * writes the critical audit row (action record_salary_revision, atomic = true).
-- Any error rolls back all of it.
--
-- Callers: recordSalaryRevisionCore (employee.functions.ts) and the bulk salary upload
-- (bulk-salaries.functions.ts). Only the service role may execute it. Browser roles cannot.
--
-- Rollback: DROP FUNCTION public.record_salary_revision(uuid, uuid, uuid, date, numeric, jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.record_salary_revision(
  _employee_id uuid,
  _actor_user_id uuid,
  _revised_by uuid,
  _expected_latest date,
  _expected_salary numeric,
  _plan jsonb,
  _audit jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current numeric;
  v_latest date;
  v_from date := (_plan->'newRow'->>'effective_from')::date;
  v_salary numeric := (_plan->'newRow'->>'base_salary')::numeric;
  v_line jsonb;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
BEGIN
  IF _actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to revise a salary.';
  END IF;
  IF v_from IS NULL OR v_salary IS NULL OR v_salary <= 0 THEN
    RAISE EXCEPTION 'Enter a salary above zero and an effective date.';
  END IF;

  -- One revision per employee at a time.
  SELECT base_salary INTO v_current
    FROM public.employees WHERE id = _employee_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee not found.';
  END IF;
  SELECT max(effective_from) INTO v_latest
    FROM public.employee_salary_history WHERE employee_id = _employee_id;
  IF v_latest IS DISTINCT FROM _expected_latest
     OR v_current IS DISTINCT FROM _expected_salary THEN
    RAISE EXCEPTION 'This salary was changed by someone else. Reload and try again.';
  END IF;
  IF v_latest IS NOT NULL AND v_from <= v_latest THEN
    RAISE EXCEPTION 'The effective date must be after the last salary revision.';
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(coalesce(_plan->'arrears', '[]'::jsonb)) LOOP
    INSERT INTO public.payroll_one_time_lines
      (employee_id, kind, direction, amount, reason, payroll_run_id, source_run_id, created_by)
    VALUES
      (_employee_id, 'adjustment', v_line->>'direction', (v_line->>'amount')::numeric,
       v_line->>'reason', NULL, (v_line->>'sourceRunId')::uuid, _actor_user_id)
    RETURNING id INTO v_id;
    v_ids := v_ids || to_jsonb(v_id);
  END LOOP;

  IF jsonb_typeof(_plan->'startingRow') = 'object' THEN
    INSERT INTO public.employee_salary_history
      (employee_id, effective_from, effective_to, base_salary, reason, revised_by)
    VALUES
      (_employee_id, (_plan->'startingRow'->>'effective_from')::date,
       (_plan->'startingRow'->>'effective_to')::date,
       (_plan->'startingRow'->>'base_salary')::numeric,
       _plan->'startingRow'->>'reason', _revised_by);
  END IF;

  IF _plan->>'closeOpenRowTo' IS NOT NULL THEN
    UPDATE public.employee_salary_history
       SET effective_to = (_plan->>'closeOpenRowTo')::date
     WHERE employee_id = _employee_id AND effective_to IS NULL;
  END IF;

  INSERT INTO public.employee_salary_history
    (employee_id, effective_from, effective_to, base_salary, reason, revised_by)
  VALUES
    (_employee_id, v_from, NULL, v_salary, _plan->'newRow'->>'reason', _revised_by);

  UPDATE public.employees SET base_salary = v_salary WHERE id = _employee_id;

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (_actor_user_id, 'record_salary_revision', 'employee_salary_history', _employee_id::text,
          coalesce(_audit, '{}'::jsonb) || jsonb_build_object('arrearsLineIds', v_ids, 'atomic', true));

  RETURN jsonb_build_object('arrears_line_ids', v_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.record_salary_revision(uuid, uuid, uuid, date, numeric, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_salary_revision(uuid, uuid, uuid, date, numeric, jsonb, jsonb)
  TO service_role;
