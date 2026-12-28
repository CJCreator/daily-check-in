-- -----------------------------------------------------------------------------
-- 0154. Attendance overrides in one transaction.
--
-- An override withdrew leave requests, wrote attendance, moved leave balances and
-- wrote audit rows in separate calls, so a failure part-way left some of them done.
-- public.apply_attendance_overrides does all of it for up to 200 cells or none.
--
-- The server function checks who may edit which employee and date before calling.
-- This function re-reads the stored rows under lock and decides what changed.
--
-- p_cells: [{ "employee_id", "date", "code_id" | null, "metadata": {...} }], one
-- item per employee and date. code_id null clears the day.
--
-- Same rules as dayOverrideBalanceMoves (src/lib/approvals.functions.ts): an
-- unchanged day does nothing; a half-day row gives back at most 0.5; a day already
-- given back by withdrawing its approved request is not given back twice; a row
-- still 'applied' (a pending request) was never deducted, so gives back nothing. An approved
-- regularization (request_kind 'regularization') never moved a balance either, so gives none back.
-- Balance rows must exist (the caller creates them, so carry-forward rules apply).
--
-- The app uses its old path until this is applied, so either order is safe.
-- Rollback: DROP FUNCTION public.apply_attendance_overrides(uuid, uuid, public.app_role, text, text, jsonb);
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_attendance_overrides(
  p_actor_user_id uuid,
  p_actor_employee_id uuid,
  p_actor_role public.app_role,
  p_comment text,
  p_audit_action text,
  p_cells jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cell record;
  v_req record;
  v_row record;
  v_move record;
  v_rows integer;
  v_unchanged boolean;
  v_old_code uuid;
  v_new_needs_approval boolean;
  v_restored_requests uuid[];
  v_restored_codes uuid[];
  v_withdrawn integer;
  v_prior jsonb;
  v_changed jsonb := '[]'::jsonb;
  v_moves jsonb := '[]'::jsonb;
  v_balances jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p_cells) IS DISTINCT FROM 'array' OR jsonb_array_length(p_cells) = 0 THEN
    RAISE EXCEPTION 'No entries provided.';
  END IF;
  IF jsonb_array_length(p_cells) > 200 THEN
    RAISE EXCEPTION 'Too many entries in one change.';
  END IF;

  -- Fixed order, so two overlapping calls lock rows in the same sequence.
  FOR v_cell IN
    SELECT c.employee_id, c.date, c.code_id, COALESCE(c.metadata, '{}'::jsonb) AS metadata
    FROM jsonb_to_recordset(p_cells)
      AS c(employee_id uuid, date date, code_id uuid, metadata jsonb)
    ORDER BY c.employee_id, c.date
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.payroll_runs r
      WHERE r.status IN ('finalized', 'published')
        AND v_cell.date BETWEEN r.period_start AND r.period_end
    ) THEN
      RAISE EXCEPTION 'Cannot edit attendance for a finalized or published payroll period.';
    END IF;

    PERFORM 1 FROM public.leave_requests q
    WHERE q.employee_id = v_cell.employee_id AND q.date = v_cell.date
    ORDER BY q.id FOR UPDATE;
    PERFORM 1 FROM public.attendance_entries a
    WHERE a.employee_id = v_cell.employee_id AND a.date = v_cell.date
    ORDER BY a.id FOR UPDATE;

    SELECT count(*),
           (array_agg(a.code_id ORDER BY (a.slot = 'full_day') DESC, a.slot))[1],
           count(*) = 1 AND bool_and(a.slot = 'full_day' AND a.code_id = v_cell.code_id)
    INTO v_rows, v_old_code, v_unchanged
    FROM public.attendance_entries a
    WHERE a.employee_id = v_cell.employee_id AND a.date = v_cell.date;

    IF COALESCE(v_unchanged, false) OR (v_rows = 0 AND v_cell.code_id IS NULL) THEN
      CONTINUE;
    END IF;

    v_restored_requests := '{}';
    v_restored_codes := '{}';
    v_withdrawn := 0;

    -- Prior rows are read before the withdrawals below delete some of them.
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'code_id', a.code_id, 'slot', a.slot, 'leave_request_id', a.leave_request_id,
             'approval_state', a.approval_state)), '[]'::jsonb)
    INTO v_prior
    FROM public.attendance_entries a
    WHERE a.employee_id = v_cell.employee_id AND a.date = v_cell.date;

    FOR v_req IN
      SELECT q.id, q.status, q.code_id, q.slot, q.request_kind, ac.short_code
      FROM public.leave_requests q
      JOIN public.attendance_codes ac ON ac.id = q.code_id
      WHERE q.employee_id = v_cell.employee_id AND q.date = v_cell.date
        AND q.status IN ('pending', 'approved')
      ORDER BY q.id
    LOOP
      INSERT INTO public.leave_request_events
        (request_id, stage_order, action, actor_employee_id, actor_role, comment)
      VALUES (v_req.id, NULL, 'withdrawn', p_actor_employee_id, p_actor_role, p_comment);
      UPDATE public.leave_requests
      SET status = 'withdrawn', visible_status = 'withdrawn' WHERE id = v_req.id;
      DELETE FROM public.attendance_entries WHERE leave_request_id = v_req.id;
      v_withdrawn := v_withdrawn + 1;

      IF v_req.status = 'approved' THEN
        -- The row is skipped below. A regularization never moved a balance, so it gives none back.
        v_restored_requests := v_restored_requests || v_req.id;
        IF v_req.request_kind <> 'regularization' THEN
          v_restored_codes := v_restored_codes || v_req.code_id;
          IF v_req.short_code <> 'LWP' THEN
            v_moves := v_moves || jsonb_build_object(
              'employee_id', v_cell.employee_id, 'code_id', v_req.code_id,
              'year', EXTRACT(YEAR FROM v_cell.date)::integer,
              'days', -public.leave_code_weight(v_req.code_id, v_req.slot));
          END IF;
        END IF;
      END IF;
    END LOOP;

    FOR v_row IN
      SELECT p.*
      FROM jsonb_to_recordset(v_prior)
        AS p(code_id uuid, slot text, leave_request_id uuid, approval_state text)
      JOIN public.attendance_codes ac ON ac.id = p.code_id
      WHERE ac.requires_approval
    LOOP
      CONTINUE WHEN v_row.approval_state = 'applied';
      CONTINUE WHEN v_row.leave_request_id = ANY (v_restored_requests);
      CONTINUE WHEN v_row.leave_request_id IS NULL AND v_row.code_id = ANY (v_restored_codes);
      v_moves := v_moves || jsonb_build_object(
        'employee_id', v_cell.employee_id, 'code_id', v_row.code_id,
        'year', EXTRACT(YEAR FROM v_cell.date)::integer,
        'days', -public.leave_code_weight(v_row.code_id, v_row.slot));
    END LOOP;

    DELETE FROM public.attendance_entries a
    WHERE a.employee_id = v_cell.employee_id AND a.date = v_cell.date
      AND (v_cell.code_id IS NULL OR a.slot <> 'full_day');

    IF v_cell.code_id IS NOT NULL THEN
      SELECT ac.requires_approval INTO v_new_needs_approval
      FROM public.attendance_codes ac WHERE ac.id = v_cell.code_id AND NOT ac.archived;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'That attendance code is not available.';
      END IF;

      INSERT INTO public.attendance_entries
        (employee_id, date, slot, code_id, approval_state, leave_request_id, created_by)
      VALUES (v_cell.employee_id, v_cell.date, 'full_day', v_cell.code_id, 'approved', NULL, p_actor_employee_id)
      ON CONFLICT (employee_id, date, slot) DO UPDATE
      SET code_id = EXCLUDED.code_id, approval_state = 'approved',
          leave_request_id = NULL, created_by = EXCLUDED.created_by;

      IF v_new_needs_approval THEN
        v_moves := v_moves || jsonb_build_object(
          'employee_id', v_cell.employee_id, 'code_id', v_cell.code_id,
          'year', EXTRACT(YEAR FROM v_cell.date)::integer,
          'days', public.leave_code_weight(v_cell.code_id, 'full_day'));
      END IF;
    END IF;

    INSERT INTO public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES (p_actor_user_id, p_audit_action, 'attendance_entries',
            v_cell.employee_id || ':' || v_cell.date,
            v_cell.metadata || jsonb_build_object('oldCodeId', v_old_code));

    v_changed := v_changed || jsonb_build_object(
      'employee_id', v_cell.employee_id, 'date', v_cell.date,
      'withdrawn_requests', v_withdrawn);
  END LOOP;

  -- One net move per balance, in a fixed order.
  FOR v_move IN
    SELECT m.employee_id, m.code_id, m.year, SUM(m.days) AS days
    FROM jsonb_to_recordset(v_moves)
      AS m(employee_id uuid, code_id uuid, year integer, days numeric)
    GROUP BY 1, 2, 3
    HAVING SUM(m.days) <> 0
    ORDER BY 1, 2, 3
  LOOP
    UPDATE public.leave_balances
    SET used_days = GREATEST(0, used_days + v_move.days), updated_at = now()
    WHERE employee_id = v_move.employee_id AND code_id = v_move.code_id AND year = v_move.year;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'leave balance row missing for override (employee %, code %, year %)',
        v_move.employee_id, v_move.code_id, v_move.year USING ERRCODE = 'no_data_found';
    END IF;
    v_balances := v_balances || jsonb_build_object(
      'employee_id', v_move.employee_id, 'code_id', v_move.code_id, 'year', v_move.year);
  END LOOP;

  RETURN jsonb_build_object('changed', v_changed, 'balances', v_balances);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_attendance_overrides(uuid, uuid, public.app_role, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_attendance_overrides(uuid, uuid, public.app_role, text, text, jsonb) TO service_role;
