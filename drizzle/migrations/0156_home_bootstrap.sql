-- 0156: one read for the "Me" part of Home.
--
-- Home sent about ten requests before it could show the day. This returns the same rows in one.
-- SECURITY INVOKER: it runs as the signed-in person, so row-level security and column grants apply
-- exactly as they do to the separate reads. It answers only for the caller's own employee record.
CREATE OR REPLACE FUNCTION public.home_bootstrap(
  _today date,
  _month_start date,
  _month_end date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH me AS (SELECT public.current_employee_id() AS id),
  sessions AS (
    SELECT s.*
      FROM public.work_sessions s, me
     WHERE s.employee_id = me.id
       AND s.date IN (_today, _today - 1)
  )
  SELECT jsonb_build_object(
    'employee_id', (SELECT id FROM me),
    'entries', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', e.id, 'employee_id', e.employee_id, 'date', e.date,
               'code_id', e.code_id, 'note', e.note, 'approval_state', e.approval_state,
               'leave_request_id', e.leave_request_id, 'created_by', e.created_by,
               'slot', e.slot) ORDER BY e.date, e.id), '[]'::jsonb)
        FROM public.attendance_entries e, me
       WHERE e.employee_id = me.id AND e.date BETWEEN _month_start AND _month_end),
    'requests', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', r.id, 'employee_id', r.employee_id, 'code_id', r.code_id,
               'date', r.date, 'note', r.note, 'chain_id', r.chain_id,
               'current_stage', r.current_stage, 'status', r.status,
               'visible_status', r.visible_status, 'stage_entered_at', r.stage_entered_at,
               'created_at', r.created_at, 'request_kind', r.request_kind,
               'cancellation_requested_at', r.cancellation_requested_at,
               'cancellation_requested_by', r.cancellation_requested_by,
               'leave_request_events', (
                 SELECT coalesce(jsonb_agg(jsonb_build_object(
                          'id', v.id, 'request_id', v.request_id,
                          'stage_order', v.stage_order, 'action', v.action,
                          'actor_employee_id', v.actor_employee_id,
                          'actor_role', v.actor_role, 'comment', v.comment,
                          'created_at', v.created_at)), '[]'::jsonb)
                   FROM public.leave_request_events v WHERE v.request_id = r.id))
               ORDER BY r.id), '[]'::jsonb)
        FROM public.leave_requests r, me WHERE r.employee_id = me.id),
    'balances', (
      SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.year DESC), '[]'::jsonb)
        FROM public.leave_balances b, me WHERE b.employee_id = me.id),
    'comp_off', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'id', c.id, 'employee_id', c.employee_id, 'code_id', c.code_id,
               'date', c.date, 'status', c.status, 'worked_minutes', c.worked_minutes,
               'expires_on', c.expires_on, 'created_at', c.created_at)
               ORDER BY c.date DESC), '[]'::jsonb)
        FROM public.comp_off_credits c, me WHERE c.employee_id = me.id),
    'sessions', (
      SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.check_in_at), '[]'::jsonb)
        FROM sessions s),
    'breaks', (
      SELECT coalesce(jsonb_agg(to_jsonb(k) ORDER BY k.started_at), '[]'::jsonb)
        FROM public.work_breaks k
       WHERE k.session_id IN (SELECT s.id FROM sessions s WHERE s.date = _today)),
    'shift_settings', (
      SELECT to_jsonb(w) FROM public.work_shift_settings w WHERE w.id = 1),
    'codes', (
      SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.sort_order), '[]'::jsonb)
        FROM public.attendance_codes a)
  );
$$;

REVOKE ALL ON FUNCTION public.home_bootstrap(date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.home_bootstrap(date, date, date) TO authenticated;
