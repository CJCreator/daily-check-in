-- 0174: Withdraw a wrong salary revision. void_salary_revision(...) removes the latest revision
-- and everything it created, in one transaction: the history row, its pending or draft-run arrears
-- lines and the employee's current salary. Draft runs that include the person are marked for
-- recalculation, and a critical audit row is written.
--
-- Why: a mistyped salary could only be replaced from the next day, so part of a month was paid
-- at the wrong amount.
--
-- Refused once the revision has been used: a finalized or published run calculated with it, one of
-- its arrears lines in such a run, or a finalised settlement covering its date.
--
-- Callers: voidSalaryRevision (employee.functions.ts). Only the service role may execute it.
--
-- Rollback: DROP FUNCTION public.void_salary_revision(uuid, uuid, uuid, text);

CREATE OR REPLACE FUNCTION public.void_salary_revision(
  _employee_id uuid,
  _revision_id uuid,
  _actor_user_id uuid,
  _reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.employee_salary_history%ROWTYPE;
  v_previous public.employee_salary_history%ROWTYPE;
  v_audit jsonb;
  v_line_ids uuid[] := '{}';
  v_restored numeric;
  v_removed_lines integer := 0;
  v_flagged integer := 0;
  v_draft_settlement boolean;
BEGIN
  IF _actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to withdraw a salary revision.';
  END IF;
  IF length(btrim(coalesce(_reason, ''))) < 5 OR length(_reason) > 500 THEN
    RAISE EXCEPTION 'Give a reason of 5 to 500 characters.';
  END IF;

  PERFORM 1 FROM public.employees WHERE id = _employee_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee not found.';
  END IF;

  SELECT * INTO v_row FROM public.employee_salary_history
   WHERE employee_id = _employee_id
   ORDER BY effective_from DESC, created_at DESC
   LIMIT 1;
  IF NOT FOUND OR v_row.id IS DISTINCT FROM _revision_id THEN
    RAISE EXCEPTION 'Only the latest salary revision can be withdrawn. Reload and try again.';
  END IF;

  SELECT * INTO v_previous FROM public.employee_salary_history
   WHERE employee_id = _employee_id AND id <> v_row.id
   ORDER BY effective_from DESC, created_at DESC
   LIMIT 1;

  -- Holds off a finalize of any run that pays this person until this is done.
  PERFORM 1 FROM public.payroll_runs r
   WHERE r.id IN (SELECT payroll_run_id FROM public.payslips WHERE employee_id = _employee_id)
   ORDER BY r.id
     FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.payslips p
      JOIN public.payroll_runs r ON r.id = p.payroll_run_id
     WHERE p.employee_id = _employee_id
       AND r.status IN ('finalized', 'published')
       AND (r.calculated_at IS NULL OR r.calculated_at >= v_row.created_at)
       AND (r.period_end >= v_row.effective_from OR p.base_salary = v_row.base_salary)
  ) THEN
    RAISE EXCEPTION 'This salary has already been used in a finalized or published payroll run, so it can''t be withdrawn. Record a new revision instead.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.fnf_settlements
     WHERE employee_id = _employee_id AND status = 'settled'
       AND last_working_day >= v_row.effective_from
  ) THEN
    RAISE EXCEPTION 'This salary has already been used in a final settlement, so it can''t be withdrawn.';
  END IF;

  SELECT metadata INTO v_audit FROM public.audit_logs
   WHERE action = 'record_salary_revision'
     AND entity_id = _employee_id::text
     AND metadata->>'effectiveFrom' = v_row.effective_from::text
     AND (metadata->>'newBaseSalary')::numeric = v_row.base_salary
   ORDER BY created_at DESC
   LIMIT 1;

  IF v_audit IS NULL THEN
    IF v_previous.id IS NULL THEN
      RAISE EXCEPTION 'This is the starting salary, so there is nothing to go back to. Record a new revision instead.';
    END IF;
    -- Without the audit row the arrears this revision raised can't be told apart, so refuse.
    IF EXISTS (
      SELECT 1 FROM public.payroll_one_time_lines
       WHERE employee_id = _employee_id
         AND source_run_id IS NOT NULL
         AND (reason LIKE 'Salary arrears %' OR reason LIKE 'Salary recovery %')
         AND created_at >= v_row.created_at - interval '5 minutes'
    ) THEN
      RAISE EXCEPTION 'The record of this revision is incomplete, so its arrears can''t be removed safely. Record a new revision instead.';
    END IF;
  ELSE
    SELECT coalesce(array_agg(value::uuid), '{}') INTO v_line_ids
      FROM jsonb_array_elements_text(coalesce(v_audit->'arrearsLineIds', '[]'::jsonb));
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payroll_one_time_lines l
      JOIN public.payroll_runs r ON r.id = l.payroll_run_id
     WHERE l.id = ANY (v_line_ids) AND r.status <> 'draft'
  ) THEN
    RAISE EXCEPTION 'The arrears from this revision have already been paid in a payroll run, so it can''t be withdrawn. Record a new revision instead.';
  END IF;

  DELETE FROM public.payroll_one_time_lines WHERE id = ANY (v_line_ids);
  GET DIAGNOSTICS v_removed_lines = ROW_COUNT;

  DELETE FROM public.employee_salary_history WHERE id = v_row.id;
  IF v_previous.id IS NOT NULL THEN
    UPDATE public.employee_salary_history SET effective_to = NULL WHERE id = v_previous.id;
    v_restored := v_previous.base_salary;
  ELSE
    v_restored := (v_audit->>'previousSalary')::numeric;
  END IF;
  UPDATE public.employees SET base_salary = v_restored WHERE id = _employee_id;

  UPDATE public.payroll_runs r SET needs_recalc = true
   WHERE r.status = 'draft'
     AND EXISTS (
       SELECT 1 FROM public.payslips p
        WHERE p.payroll_run_id = r.id AND p.employee_id = _employee_id
     );
  GET DIAGNOSTICS v_flagged = ROW_COUNT;

  v_draft_settlement := EXISTS (
    SELECT 1 FROM public.fnf_settlements
     WHERE employee_id = _employee_id AND status <> 'settled'
  );

  INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  VALUES (_actor_user_id, 'void_salary_revision', 'employee_salary_history', _employee_id::text,
          jsonb_build_object(
            'revisionId', v_row.id,
            'voidedSalary', v_row.base_salary,
            'effectiveFrom', v_row.effective_from,
            'restoredSalary', v_restored,
            'reason', btrim(_reason),
            'removedArrearsLines', v_removed_lines,
            'draftRunsFlagged', v_flagged
          ));

  RETURN jsonb_build_object(
    'restored_salary', v_restored,
    'removed_arrears_lines', v_removed_lines,
    'draft_runs_flagged', v_flagged,
    'draft_settlement', v_draft_settlement
  );
END;
$$;

REVOKE ALL ON FUNCTION public.void_salary_revision(uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_salary_revision(uuid, uuid, uuid, text)
  TO service_role;
